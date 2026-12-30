import {test} from 'node:test'
import assert from 'node:assert/strict'
import {photoGuard} from '../src/images/guard.ts'
import {variant,roles} from '../src/images/pictures.ts'

const origin='http://localhost:4601'
const file='/_emdash/api/media/file/01B.C2-test.png'
const token='?_emdash_media=sha1%3A'+'a'.repeat(40)
const query=(href,w=400)=>'/_image?'+new URLSearchParams({href,w:String(w),f:'webp'})
const guard=path=>photoGuard(new URL(path,origin))

test('Editor and inline picker use local originals with optional sha1',()=>{
 for (const w of [80,240,400,1200]) for(const version of ['',token])
   assert.equal(guard(query(origin+file+version,w)),undefined)
 for(const {widths,quality} of Object.values(roles)) for(const width of widths)
   assert.equal(guard(variant(file,width,quality)),undefined)
})
test('Only known media paths and canonical transformations accepted',()=>{
 const base=origin+file
 for(const href of [origin+'.bad.invalid'+file,'http://localhost:4602'+file,origin+'/login',base+'?path=other',base+token+'a',base+'#x',origin+'/../'+file,origin+'/bad.jpg',base+'.svg'])
   assert.equal(guard(query(href)).status,400)
 for(const path of [query(base,401),query(base)+'&h=100',query(base)+'&w=1200',query(base)+'&href=x',query(base).replace('webp','svg')])
   assert.equal(guard(path).status,400)
})
