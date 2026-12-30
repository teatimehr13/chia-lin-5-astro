import type { APIRoute } from 'astro'
import { env } from 'cloudflare:workers'
import { configuration, simulate } from '../../inquiry/notify'
import { submit } from '../../inquiry/submit'
import { getCatalogue } from '../../site/catalogue'

export const prerender=false
export const ALL:APIRoute=({url,request})=>{
  const config=configuration(url,import.meta.env.DEV,env,!!import.meta.env.CHIA_PUBLIC)
  const {DB}=env as {DB:D1Database}
  return submit(request,config,DB,(lang,codes)=>getCatalogue(lang,undefined,codes,false),
    config?.mode==='live'?(url,init)=>fetch(url,init):simulate)
}
