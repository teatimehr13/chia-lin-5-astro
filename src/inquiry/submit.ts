import {checkSelection, headers, readInput, validItems, type ReadCatalogue} from './preview.ts'
import {address, deliver, notice, receiptPrefix, verify, type Config, type Contact, type State, type Transport} from './notify.ts'

type Entry = {receipt:string; expires:number; lease:number; attempts:number; email:State; line:State}
const maxBytes=40*1024
const day=86400
// Retain receipts for a day, but keep ambiguous email retries inside a short window.
const retryCutoff=day-600

function contactFields(data:unknown):Contact|null {
  if (!data || typeof data!=='object' || Array.isArray(data) || Object.keys(data).length!==5) return null
  const fields={} as Contact
  const limits={company:160,name:100,phone:50,email:254,message:4000}
  for (const field of Object.keys(limits) as (keyof Contact)[]) {
    const raw=(data as Contact)[field]
    if (typeof raw!=='string' || raw.length>limits[field] ||
      /[\x00-\x08\x0b\x0c\x0e-\x1f\x7f\u202a-\u202e\u2066-\u2069]/.test(raw) ||
      (field!=='message' && /[\r\n\t\u2028\u2029]/.test(raw))) return null
    fields[field]=raw.trim().replace(/\r\n?/g,'\n')
    if (field!=='company' && !fields[field]) return null
  }
  fields.phone=fields.phone.normalize('NFKC')
  const number=fields.phone.replace(/\s*(?:分機|#|ext\.?|x)\s*\d+$/i,'').replace(/[\s().-]/g,'')
  return address(fields.email) && /^\+?\d{6,15}$/.test(number)?fields:null
}

async function signer(config:Config) {
  const utf8=new TextEncoder()
  const key=await crypto.subtle.importKey('raw',utf8.encode(config.key),{name:'HMAC',hash:'SHA-256'},false,['sign'])
  return async (scope:string,value:unknown)=>{
    const bytes=await crypto.subtle.sign('HMAC',key,utf8.encode(JSON.stringify([config.mode,scope,value])))
    return Array.from(new Uint8Array(bytes),n=>n.toString(16).padStart(2,'0')).join('')
  }
}

// A single write admits at most max attempts, even with concurrent requests.
async function admit(db:D1Database,bucket:string,now:number,max:number) {
  return !!await db.prepare(
    'INSERT INTO chia_inquiry_limit(bucket,expires,hits) VALUES(?,?,1) '+
    'ON CONFLICT(bucket) DO UPDATE SET hits=CASE WHEN expires<=? THEN 1 ELSE hits+1 END, '+
    'expires=CASE WHEN expires<=? THEN excluded.expires ELSE expires END '+
    'WHERE hits<? OR expires<=? RETURNING hits'
  ).bind(bucket,now+600,now,now,max,now).first()
}

// Also callable by scheduled maintenance when there is no traffic.
export function purgeInquiry(db:D1Database, now=Math.floor(Date.now()/1000)) {
  return db.batch(['chia_inquiry_limit','chia_inquiry'].map(table=>
    db.prepare('DELETE FROM '+table+' WHERE rowid IN (SELECT rowid FROM '+table+' WHERE expires<=? LIMIT 100)').bind(now)))
}

// The only scheduled task for this manual-publication site. It has no
// provider transport or authority to publish a scheduled CMS entry.
export async function expireReceipts(cron:string, env:{DB:D1Database; INQUIRY_MODE?:string}) {
  if (cron !== '17 * * * *' || env.INQUIRY_MODE !== 'live') return
  const result=await purgeInquiry(env.DB)
  if (result.length!==2 || !result.every(row=>row.success)) throw Error('RECEIPT_EXPIRY_FAILED')
}

// Store the public number and the private retry UUID together in the existing
// receipt field. One SQLite write allocates a number only for a new claim.
// The 24h retention period covers the entire Taipei day. Never wrap at 999.
const numberedReceipt = `? || printf('%03d', (
  SELECT coalesce(max(CAST(substr(receipt,13) AS INTEGER)),0)+1
  FROM chia_inquiry WHERE receipt GLOB ?
)) || ':' || ?`

async function splitReceipt(db:D1Database, fingerprint:string, row:Entry) {
  // A pre-upgrade receipt contains just the UUID. Number it on first replay,
  // keeping that UUID for both providers, even if two tabs resume together.
  if (!row.receipt.includes(':')) {
    const prefix=receiptPrefix(row.expires-day)
    const changed=await db.prepare('UPDATE chia_inquiry SET receipt='+numberedReceipt+
      ' WHERE fingerprint=? AND receipt=? RETURNING receipt')
      .bind(prefix,prefix+'*',row.receipt,fingerprint,row.receipt).first<{receipt:string}>()
    const current=changed??await db.prepare('SELECT receipt FROM chia_inquiry WHERE fingerprint=?')
      .bind(fingerprint).first<{receipt:string}>()
    if(!current?.receipt.endsWith(':'+row.receipt))throw Error('Receipt changed')
    row.receipt=current.receipt
  }
  const [reference,deliveryKey]=row.receipt.split(':')
  if(!/^CL-\d{8}-\d{3,}$/.test(reference)||!deliveryKey)throw Error('Invalid receipt')
  return {reference,deliveryKey}
}

async function claim(db:D1Database,fingerprint:string,now:number,line:boolean) {
  // An accepted email may still need a LINE retry. Never repeat that email.
  // Cleanup is bounded. Even with an expiry backlog, rotate this exact row in
  // the same statement that takes the lease. Late callbacks also match receipt.
  const prefix=receiptPrefix(now)
  const expired='expires<=excluded.expires-'+day
  return db.prepare(
    'INSERT INTO chia_inquiry (fingerprint,receipt,expires,lease,line) VALUES (?,'+numberedReceipt+',?,?,?) '+
    'ON CONFLICT(fingerprint) DO UPDATE SET lease=excluded.lease, '+
    ['receipt','expires','email','line','attempts'].map(name=>
      name+'=CASE WHEN '+expired+' THEN excluded.'+name+' ELSE '+(name==='attempts'?'attempts+1':name)+' END'
    ).join(',')+' WHERE '+expired+
    " OR (lease<=? AND (expires>? OR email='accepted') AND attempts<4 AND (email!='accepted' OR line NOT IN ('accepted','disabled'))) RETURNING *"
  ).bind(fingerprint,prefix,prefix+'*',crypto.randomUUID(),now+day,now+45,line?'pending':'disabled',now,now+retryCutoff).first<Entry>()
}

export async function submit(request:Request, config:Config|null, db:D1Database, read:ReadCatalogue,
  send:Transport, now=Math.floor(Date.now()/1000)) {
  const reply=(status:number,code:string,receipt?:string,delay?:number)=>Response.json(
    {success:status===200,code,receipt,mock:config?.mode==='mock'},
    {status,headers:delay?{...headers,'Retry-After':String(delay)}:headers})
  if (request.method!=='POST') return reply(405,'method')
  if (!config) return reply(503,'closed')
  const url=new URL(request.url)
  const site=request.headers.get('sec-fetch-site')
  const ip=config.mode==='mock'?'loopback':request.headers.get('cf-connecting-ip')
  if (url.search || url.origin!==config.origin || request.headers.get('origin')!==config.origin ||
    (site && site!=='same-origin') || !ip || !/^[a-f0-9.:]{2,45}$/i.test(ip) && config.mode==='live') return reply(403,'origin')
  if (request.headers.get('content-type')?.split(';')[0].trim().toLowerCase()!=='application/json' ||
    request.headers.has('content-encoding')) return reply(415,'type')
  if (Number(request.headers.get('content-length'))>maxBytes) return reply(413,'size')
  let body
  try { body=await readInput(request,maxBytes) } catch { return reply(400,'invalid') }
  if (body===undefined) return reply(413,'size')
  if (!body || typeof body!=='object' || Array.isArray(body)) return reply(400,'invalid')
  // Older open tabs can still submit the previous form. Never infer a checked box.
  if ('consent' in body && body.consent!==true) return reply(403,'verify')
  if (Object.keys(body).length!==('consent' in body?7:6)) return reply(400,'invalid')
  const {kind,lang,items,contact,website,token}=body as Record<string,unknown>
  if (website!=='' || typeof token!=='string' || !token || token.length>2048) return reply(403,'verify')
  const person=contactFields(contact)
  if (!person || (lang!=='zh' && lang!=='en') || !validItems(items) ||
    kind!==(items.length?'products':'contact')) return reply(400,'invalid')

  let receipt
  try {
    const hash=await signer(config)
    if (!await admit(db,await hash('ip',ip),now,12)) return reply(429,'limit',undefined,600)
    await purgeInquiry(db,now)
    if (!await verify(config,token,ip,send,request.headers.get('Cf-Access-Jwt-Assertion'))) return reply(403,'verify')
    if (!await admit(db,await hash('mail',person.email.toLowerCase()),now,5)) return reply(429,'limit',undefined,600)
    const rows=await checkSelection(lang,items,read,!!config.publicPhotos)
    if (typeof rows==='number') return reply(rows,rows===422?'stale':'unavailable')
    // Verified, canonical server snapshot. Token and browser-controlled key order do not split a retry.
    const fingerprint=await hash('request',[lang,person,rows.map(r=>[r.productId,r.code,r.selectionVersion,r.qty])])
    const entry=await claim(db,fingerprint,now,!!config.line)
    if (!entry) {
      const prior=await db.prepare('SELECT * FROM chia_inquiry WHERE fingerprint=?').bind(fingerprint).first<Entry>()
      if (!prior || prior.expires<=now) return reply(503,'unavailable')
      const {reference}=await splitReceipt(db,fingerprint,prior)
      if (prior.email==='accepted') return reply(200,'accepted',reference)
      if (prior.expires<=now+retryCutoff || prior.attempts>=4) return reply(409,'manual',reference)
      return reply(409,'processing',reference,45)
    }
    const {reference,deliveryKey}=await splitReceipt(db,fingerprint,entry)
    receipt=reference
    const message=notice(receipt,deliveryKey,lang,person,rows,false,config.publicPhotos ? config.origin : undefined)
    async function record(channel:'email'|'line',state:State) {
      // Compare-and-set guards a late response from an expired lease.
      const changed=await db.prepare('UPDATE chia_inquiry SET '+channel+'=? WHERE fingerprint=? AND attempts=? AND receipt=? RETURNING receipt')
        .bind(state,fingerprint,entry!.attempts,entry!.receipt).first()
      if (!changed) throw Error('lease expired')
    }
    if (entry.email!=='accepted') {
      let state=await deliver('email',config,message,send)
      if ((entry.email==='unknown' || (entry.email==='pending' && entry.attempts>1)) && state==='failed') state='unknown'
      await record('email',state)
      if (state!=='accepted') return reply(502,state,receipt,45)
    }
    if (!['accepted','disabled'].includes(entry.line)) {
      // Secondary alerts never turn an already accepted email into a failed submission.
      let state=await deliver('line',config,message,send)
      if (state==='unknown') {
        await new Promise(resolve=>setTimeout(resolve,500))
        state=await deliver('line',config,message,send)
        if (state==='failed') state='unknown'
      }
      // A later rejection cannot disprove an earlier accepted push if its
      // response or D1 acknowledgement was lost.
      if (state==='failed' && (entry.line==='unknown' || (entry.line==='pending' && entry.attempts>1)))
        state='unknown'
      await record('line',state).catch(()=>{})
    }
    return reply(200,'accepted',receipt)
  } catch {
    return reply(503,receipt?'unknown':'unavailable',receipt,45)
  }
}
