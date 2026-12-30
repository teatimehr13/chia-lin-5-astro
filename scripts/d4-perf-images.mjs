import {serve,out,save} from './d4-perf-build.mjs'
import {launch} from './d4-perf-browser.mjs'
import {resolve} from 'node:path'
import {createHash} from 'node:crypto'
import assert from 'node:assert/strict'
import sharp from 'sharp'
import {parse} from 'parse5'
import previous from '../../chia-lin-4d-astro/evidence/4d/perf/images.json' with {type:'json'}
const hash=b=>createHash('sha256').update(b).digest('hex')
const data={start:new Date(),complete:false,originals:[],banners:[],display:[],guard:[]}
const servers={}
const browser=await launch()
function find(node,name){
  return (node.tagName===name?[node]:[]).concat((node.childNodes??[]).flatMap(c=>find(c,name)))
}
const attrs=node=>Object.fromEntries(node.attrs.map(a=>[a.name,a.value]))
async function request(origin,path,status=200){
  const url=new URL(path,origin)
  assert.equal(url.origin,origin)
  const res=await fetch(url,{redirect:'error',signal:AbortSignal.timeout(20000)})
  assert.equal(res.status,status,path)
  if(status!==200)return {status,cache:res.headers.get('cache-control')}
  if(url.pathname==='/_image')assert.equal(res.headers.get('content-type').split(';')[0],'image/webp')
  return Buffer.from(await res.arrayBuffer())
}
try{
  for(const version of ['previous','current']){
    const server=servers[version]=await serve(version)
    data[version]=server.data
    const {origin}=server
    const home=parse((await request(origin,'/')).toString())
    const banners=find(home,'picture').filter(p=>attrs(p)['data-scene'])
    assert.equal(banners.length,5)
    for(const banner of banners){
      const scene=attrs(banner)['data-scene']
      for(const type of ['img','source']){
        const el=attrs(find(banner,type)[0])
        const original=el['data-original']
        const limit=type==='img'?300000:150000
        for(const candidate of el.srcset.split(', ')){
          const [path,size]=candidate.split(' ')
          const url=new URL(path,origin)
          assert.equal(url.searchParams.get('href'),original)
          const bytes=await request(origin,path)
          const {width,height,format}=await sharp(bytes).metadata()
          assert.equal(format,'webp')
          assert.equal(Number(url.searchParams.get('w')),parseInt(size))
          assert.ok(width<=parseInt(size))
          const row={version,scene,type,path,width,height,format,bytes:bytes.length,sha256:hash(bytes),limit}
          data.banners.push(row)
          if(version==='current')assert.ok(bytes.length<=limit,JSON.stringify(row))
        }
      }
    }
    for(const [width,height,dpr] of [[1920,960,1],[390,844,2]]){
      const ctx=await browser.newContext({viewport:{width,height},deviceScaleFactor:dpr,isMobile:width===390,reducedMotion:'reduce',locale:'zh-TW',serviceWorkers:'block'})
      try{
        await ctx.route('**/*',route=>route.request().method()==='GET'&&new URL(route.request().url()).origin===origin?route.continue():route.abort())
        const page=await ctx.newPage()
        await page.goto(origin+'/',{waitUntil:'load'})
        const photos=page.locator('.consultation picture')
        const index=(await photos.evaluateAll(list=>list.map(p=>p.dataset.scene))).indexOf('park')
        assert.ok(index>=0)
        await page.locator('.photo-controls button[aria-pressed]').nth(index).click()
        const park=photos.nth(index)
        await park.locator('img').evaluate(img=>img.decode())
        await page.waitForTimeout(950)
        const src=await park.locator('img').evaluate(img=>img.currentSrc)
        assert.equal(await park.getAttribute('aria-hidden'),'false')
        const selected=data.banners.find(row=>row.version===version&&row.scene==='park'&&origin+row.path===src)
        assert.ok(selected)
        data.display.push({width,dpr,...selected})
        await page.screenshot({path:resolve(out,version+'-park-'+width+'.png')})
      }finally{await ctx.close()}
    }
  }
  const queue=previous.originals.slice()
  async function verify(){
    while(queue.length){
      const {original,sha256,bytes}=queue.shift()
      const [before,after]=await Promise.all(Object.values(servers).map(server=>request(server.origin,original)))
      assert.equal(hash(before),sha256)
      assert.equal(hash(after),sha256)
      assert.equal(after.length,bytes)
      data.originals.push({original,status:200,sha256,bytes})
    }
  }
  await Promise.all([verify(),verify()])
  assert.equal(data.originals.length,224)
  const sample=data.display[2].path
  for(const path of [sample+'&w=9999',sample.replace('webp&fit','png&fit'),sample.replace('w=1680','w=1681')]){
    const error=await request(servers.current.origin,path,400)
    assert.match(error.cache,/no-store/)
    data.guard.push({path,...error})
  }
  console.log('Originals',data.originals.length,'banners',data.banners.length,'park bytes',data.display.map(s=>s.bytes))
  data.complete=true
}finally{
  data.finish=new Date()
  save('images',data)
  await browser.close()
  for(const server of Object.values(servers))await server.close()
}
