// A local-only entry point supplied in memory by p6a-independent-boot.
// Native first/raw/batch methods are left intact. Never persist SQL, bind values or cookies.
import {WorkerEntrypoint,withEnv} from 'cloudflare:workers'
import {AsyncLocalStorage} from 'node:async_hooks'
import Original from './entry.mjs'

const current=new AsyncLocalStorage(), statements=new WeakMap()
function rejected(error) {
  const message=String(error?.message)
  if(/no such table/i.test(message))return 'table absent'
  if(/no such column/i.test(message))return 'column absent'
  if(/duplicate column/i.test(message))return 'duplicate column'
  if(/already exists/i.test(message))return 'already exists'
  if(/constraint/i.test(message))return 'constraint'
  if(/syntax error/i.test(message))return 'syntax'
  if(/too many/i.test(message))return 'limit'
  return 'other'
}
function count(db){
  const proxy=new Proxy(db,{get(obj,name){
    const fn=Reflect.get(obj,name,obj)
    if(typeof fn!=='function')return fn
    if(['prepare','bind','withSession'].includes(name))return (...args)=>count(fn.apply(obj,args))
    if(!['batch','exec','run','all','raw','first'].includes(name))return fn.bind(obj)
    return async(...args)=>{
      const d=current.getStore()
      if(name==='batch')args[0]=args[0].map(entry=>statements.get(entry)??entry)
      if(!d)return fn.apply(obj,args)
      const ordinal=++d.attempts
      d.methods[name]=(d.methods[name]||0)+1
      if(name==='batch')d.batches.push(args[0].length)
      if(d.injectLimit&&ordinal>d.injectLimit){
        d.stopped++
        throw new Error('Local test ceiling')
      }
      try{
        const out=await fn.apply(obj,args)
        d.returned++
        for(const record of name==='batch'?out:[out]){
          d.results++
          if(record?.meta&&Number.isFinite(record.meta.rows_read)&&Number.isFinite(record.meta.rows_written)){
            d.read+=record.meta.rows_read
            d.written+=record.meta.rows_written
          }else d.noMeta++
        }
        return out
      }catch(error){
        d.errors.push([ordinal,name,rejected(error)])
        throw error
      }
    }
  }})
  statements.set(proxy,db)
  return proxy
}

export default class extends WorkerEntrypoint {
  async fetch(req){
    const d={attempts:0,methods:{},batches:[],returned:0,results:0,errors:[],injectLimit:+this.env.LOCAL_D1_LIMIT,stopped:0,read:0,written:0,noMeta:0}
    const bindings={...this.env,DB:count(this.env.DB)}
    delete bindings.LOCAL_D1_LIMIT
    const res=await current.run(d,()=>withEnv(bindings,()=>new Original(this.ctx,bindings).fetch(req)))
    const wrapped=new Response(res.body,res)
    wrapped.headers.set('x-local-summary',JSON.stringify(d))
    return wrapped
  }
}
