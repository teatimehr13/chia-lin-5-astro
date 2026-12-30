import {startFour} from './four-lab.mjs'
import {seedMenus} from './nav4b-seed.mjs'
import {spawn} from 'node:child_process'
import {once} from 'node:events'
import {writeFileSync} from 'node:fs'
const {server,api}=await startFour('suite',4633,{version:'backup-4b/interactive'})
const results={start:new Date(),tests:[]}
try {
  results.menus=await seedMenus(api)
  await api('/auth/logout','POST',{})
  const tests=process.argv.slice(2)
  for(const name of tests.length?tests:['inquiry-browser']){
    if(name!=='inquiry-browser')throw Error('4D-1 is restricted to the isolated inquiry site')
    const start=new Date()
    const child=spawn(process.execPath,['scripts/'+name+'.mjs'],{stdio:['ignore','pipe','pipe'],windowsHide:true})
    let out=''
    for(const stream of [child.stdout,child.stderr])stream.on('data',b=>{out+=b})
    const [code]=await once(child,'exit')
    const end=new Date()
    results.tests.push({name,start,end,code})
    if(code) process.exitCode=1
    writeFileSync('evidence/4d/'+name+'.log.txt',out)
    console.log(name,code,out.slice(-300))
    writeFileSync('evidence/4d/suite-'+results.start.getTime()+'.json',JSON.stringify(results,null,2))
  }
}finally{await server.close()}
