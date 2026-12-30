// Upload, save draft, publish and check anonymous rendering only in a disposable clone.
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { createHash } from 'node:crypto'
import assert from 'node:assert/strict'
import sharp from 'sharp'
import { startFour } from './four-lab.mjs'
import { localBrowser, adminPage } from './browser.mjs'
import { roles, variant } from '../src/images/pictures.ts'
const root = 'evidence/5/media-'+Date.now()
await mkdir(root,{recursive:true})
const {server,origin,api,project} = await startFour('images',4712)
const report = {start:new Date(),run:project.id,origin,variants:[],published:[],checks:[],errors:[]}
let admin,anon
const hash = b => createHash('sha256').update(b).digest('hex')
const shot = (page,name)=>page.screenshot({path:root+'/upload-'+name+'.jpg',type:'jpeg',quality:91,animations:'disabled'})
const fetchLocal = async (path,status=200,headers={})=>{
  assert.equal(new URL(path,origin).origin,origin)
  const r = await fetch(origin+path,{headers,redirect:'manual'})
  assert.equal(r.status,status,path)
  assert.match(r.headers.get('cache-control')??'',/no-store/)
  return {bytes:Buffer.from(await r.arrayBuffer()),etag:r.headers.get('etag'),type:r.headers.get('content-type')}
}
async function hidden(original, phase) {
  const target = variant(original,480,roles.card.quality)
  for(const [path,headers] of [[original,{}],[target,{}],[original,{range:'bytes=0-1'}],
    [target,{'If-None-Match':'*'}],[original,{Cookie:'invalid=invalid'}]]) await fetchLocal(path,404,headers)
  report.checks.push({phase,unlisted:5})
}
async function publish(collection,slug,data,url,original) {
  const path = '/content/'+collection
  const entry = (await api(path+'?limit=50&locale=zh-TW')).items.find(i=>i.slug===slug)
  assert.ok(entry,slug)
  const record = path+'/'+entry.id
  const live = await api(record)
  assert.ok(!live.item.draftRevisionId,'Expected clean test fixture')
  await api(record,'PUT',{_rev:live._rev,data:data(live.item.data)})
  assert.ok(!(await fetchLocal(url)).bytes.includes(original),'draft exposed on '+url)
  if(!report.published.length)await hidden(original,'draft')
  const draft = await api(record)
  assert.ok(draft.item.draftRevisionId)
  await api(record+'/publish','POST',{_rev:draft._rev})
  assert.ok((await fetchLocal(url)).bytes.includes(original),'published photo missing on '+url)
  report.published.push({collection,url,draftHidden:true,published:true})
}
try {
  assert.equal(origin,'http://localhost:4712')
  const file = await readFile('public/mix/staff.jpg')
  const filename = 'photo-4b-upload.jpg'
  admin = await localBrowser(origin)
  await adminPage(admin.page)
  const library = admin.page
  library.setDefaultTimeout(45000)
  await library.goto('/_emdash/admin/media')
  await library.locator('img').first().waitFor({state:'attached'})
  await library.getByRole('button',{name:/上傳檔案|upload files/i}).first().click()
  await library.locator('input[type="file"]').last().setInputFiles({name:filename,mimeType:'image/jpeg',buffer:file})
  let src
  for(let i=0;i<40;i++){
    await library.waitForTimeout(500)
    src = (await api('/media?limit=20')).items.find(m=>m.filename===filename&&m.status==='ready')
    if(src)break
  }
  assert.ok(src,'File not found in media library')
  report.browserUpload = true
  const original = src.url
  assert.match(original,/^\/_emdash\/api\/media\/file\/[\w.-]+\.jpg$/)
  const image = {provider:'local',id:src.id,url:src.url,width:src.width,height:src.height,filename}
  report.original = {sha256:hash(file),bytes:file.length,width:image.width,height:image.height}
  await hidden(original,'upload')
  const protectedFile = await admin.context.request.get(original)
  assert.equal(protectedFile.status(),200)
  assert.equal(hash(await protectedFile.body()),hash(file))
  const thumb = await admin.context.request.get(variant(original,480,roles.card.quality))
  assert.equal(thumb.status(),200)
  report.authenticatedOriginalAndThumbnail = true
  const home=(await api('/content/homepages?locale=zh-TW')).items[0]
  const oldSlides=(await api('/content/homepages/'+home.id)).item.data.slides
  await publish('homepages','home',({slides})=>{
    slides[0].desktop=image
    return {slides}
  },'/',original)
  assert.equal(hash((await fetchLocal(original)).bytes),hash(file))
  for(const [role,{widths,quality}] of Object.entries(roles)) for(const w of widths) {
    const url = variant(original,w,quality)
    const {bytes,etag,type} = await fetchLocal(url)
    const {format,width,height} = await sharp(bytes).metadata()
    assert.equal(type,'image/webp')
    assert.equal(format,'webp')
    assert.equal(width,Math.min(w,src.width))
    assert.ok(etag)
    if (role==='card') await fetchLocal(url,304,{'if-none-match':etag})
    report.variants.push({role,w,format,width,height,bytes:bytes.length,etag})
  }
  const valid = variant(original,480,roles.card.quality)
  for(const [label,path] of [
    ['width',valid.replace('w=480','w=481')],['quality',valid.replace('q=85','q=86')],
    ['external',valid.replace('href=','href=https%3A%2F%2Fexample.invalid')],
    ['duplicate',valid+'&w=480'],['static',valid.replace(encodeURIComponent(original),'%2Fmix%2Fstaff.jpg')]
  ]) {
    await fetchLocal(path,400)
    report.checks.push({label,status:400})
  }
  await shot(library,'dialog')
  await library.goto('/_emdash/admin/media')
  await library.waitForFunction(()=>{
    const visible=[...document.images].filter(i=>i.offsetWidth&&i.getBoundingClientRect().top<innerHeight)
    return visible.length>=6 && visible.every(i=>i.complete&&i.naturalWidth)
  })
  await shot(library,'library')
  await admin.browser.close()
  admin = null
  const record='/content/homepages/'+home.id
  await api(record,'PUT',{_rev:(await api(record))._rev,data:{slides:oldSlides}})
  await fetchLocal(original)
  await api(record+'/publish','POST',{_rev:(await api(record))._rev})
  await hidden(original,'withdrawn')
  await publish('homepages','home',({slides})=>{
    slides[0].desktop=image
    return {slides}
  },'/',original)
  await publish('news','article-2512',()=>({cover_image:image}),'/news-sample-1/',original)
  anon = await localBrowser(origin)
  const {page} = anon
  page.on('pageerror',err=>report.errors.push(err.message.slice(0,160)))
  page.on('response',r=>{if(r.status()>=400)report.errors.push([r.status(),new URL(r.url()).pathname])})
  await page.emulateMedia({reducedMotion:'reduce'})
  for(const [name,url] of [['home','/'],['news','/news/'],['story','/news-sample-1/'],
    ['news-mobile','/news/'],['story-mobile','/news-sample-1/']]) {
    if (name.endsWith('-mobile')) await page.setViewportSize({width:390,height:844})
    await page.goto(url,{waitUntil:'load'})
    const img=page.locator('img[data-original="'+original+'"]').first()
    await img.scrollIntoViewIfNeeded()
    const current = await img.evaluate(async node=>{
      await node.decode()
      const timing=performance.getEntriesByName(node.currentSrc)[0]
      return {url:node.currentSrc.slice(location.origin.length),bytes:timing.encodedBodySize,
        width:node.offsetWidth,height:node.offsetHeight,ms:Math.round(timing.duration)}
    })
    assert.equal(new URL(current.url,origin).searchParams.get('href'),original)
    assert.ok(current.bytes>0 && current.bytes < file.length)
    assert.equal(await page.evaluate(path=>performance.getEntriesByName(location.origin+path).length,original),0)
    report.checks.push({name,...current})
    await shot(page,name)
  }
  assert.equal(hash((await fetchLocal(original)).bytes),hash(file))
  report.identicalOriginal = true
  report.etag304 = true
  assert.deepEqual(report.errors,[])
  report.finish = new Date()
  console.log(report.original,report.published,report.checks)
} finally {
  await writeFile(root+'/upload.json',JSON.stringify(report,null,2))
  await admin?.browser.close()
  await anon?.browser.close()
  await server.close()
}
