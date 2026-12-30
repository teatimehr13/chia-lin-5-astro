// In-memory module supplied only to the local Miniflare test harness.
// Keep per-invocation counters even if the app reuses an adapter. Never retain values/keys.
import {AsyncLocalStorage} from 'node:async_hooks'
import {withEnv, WorkerEntrypoint} from 'cloudflare:workers'
import Site from './entry.mjs'
const active=new AsyncLocalStorage(),original=new WeakMap()
function result(res){
  const d=active.getStore()?.d
  if(!d)return
  d.queries++
  if(!Number.isFinite(res?.meta?.rows_read)||!Number.isFinite(res?.meta?.rows_written))d.missing++
  else {d.read+=res.meta.rows_read;d.written+=res.meta.rows_written}
}
function watch(binding,label){
  if(!binding)return binding
  const wrapper=new Proxy(binding,{get(obj,prop){
    const method=Reflect.get(obj,prop,obj)
    if(typeof prop!=='string'||typeof method!=='function')return method
    if(label!=='DB')return (...args)=>{
      const s=active.getStore()?.calls,key=label+'.'+prop
      if(s)s[key]=(s[key]||0)+1
      return method.apply(obj,args)
    }
    if(['withSession','prepare','bind'].includes(prop))return (...a)=>watch(method.apply(obj,a),label)
    if(!['batch','run','all','first','raw','exec'].includes(prop))return method.bind(obj)
    return async(...args)=>{
      const d=active.getStore()?.d
      if(d)d.calls++
      if(prop==='batch'){
        if(d)d.batches++
        const rows=await method.call(obj,args[0].map(st=>original.get(st)??st))
        rows.forEach(result)
        return rows
      }
      if(prop==='first'){
        // D1.first returns no meta. Collect meta via the same statement executed once as all.
        if(d)d.firstViaAll++
        const res=await obj.all()
        result(res)
        const row=res.results[0]
        if(!row)return null
        if(args.length&&args[0]!==undefined&&!(args[0] in row))throw Error('Unknown column')
        return args[0]===undefined?row:row[args[0]]
      }
      const res=await method.apply(obj,args)
      result(res)
      return res
    }
  }})
  original.set(wrapper,binding)
  return wrapper
}
export default class extends WorkerEntrypoint {
  async fetch(req){
    const bindings={...this.env}
    for(const k of ['DB','MEDIA','SESSION','IMAGES'])bindings[k]=watch(this.env[k],k)
    const trace={calls:{},d:{queries:0,calls:0,batches:0,firstViaAll:0,read:0,written:0,missing:0}}
    const res=await active.run(trace,()=>withEnv(bindings,()=>new Site(this.ctx,bindings).fetch(req)))
    const out=new Response(res.body,res)
    out.headers.set('x-lab-d1',JSON.stringify(trace.d))
    out.headers.set('x-lab-storage',JSON.stringify(trace.calls))
    return out
  }
}
