// Run the existing local rehearsal with this new single-product scenario in place of its own journey.
import {registerHooks} from 'node:module'
import {adminJourney} from './p6a-interactions.mjs'
import {fixture} from './p6a-build.mjs'
const url=new URL('p6a-lab.mjs',import.meta.url).href
const hook=registerHooks({load(path,ctx,next){
  const r=next(path,ctx)
  if(path!==url)return r
  return {...r,source:String(r.source).replace('await journey({...context,first,upload})','report.customScenario=true')}
}})
const {rehearsal}=await import('./p6a-lab.mjs')
hook.deregister()
await rehearsal('p6a-7CEoue',{port:4877,more:async({api,request})=>{
  await adminJourney({api,request,record:console.log,upload:async()=>{
    const name='sample-colour.jpg'
    const bytes=await fixture(name)
    const body=new FormData()
    body.set('file',new Blob([bytes],{type:'image/jpeg'}),name)
    body.set('deduplicate','false')
    const {item}=await api('/media','POST',body,[200,201])
    return {item,bytes}
  }})
}})
