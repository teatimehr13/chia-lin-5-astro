// Compare the entry points actually consumed by this site's compiler and CMS.
import {createRequire} from 'node:module'
import {fileURLToPath,pathToFileURL} from 'node:url'
import {resolve} from 'node:path'
import fs from 'node:fs'
import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
const root=fileURLToPath(new URL('../',import.meta.url))
const dry=process.argv.includes('--trial')
const hash=v=>createHash('sha256').update(JSON.stringify(v)).digest('hex')
const strip=out=>JSON.parse(JSON.stringify(out,(k,v)=>k==='_key'?undefined:v))
async function inspect(dir) {
 const importer=createRequire(resolve(dir,'package.json'))
 const load=async(file)=>import(pathToFileURL(importer.resolve(file)).href)
 const {optimize}=await load('svgo')
 const {Parser}=await load('htmlparser2')
 const wp=await import(pathToFileURL(resolve(dir,'node_modules/@emdash-cms/gutenberg-to-portable-text/dist/index.mjs')).href)
 const xml='<svg width="144" height="144" xmlns="http://www.w3.org/2000/svg"><style>g>path.a{fill:#00ffaa}</style><g><path class="a" d="M0,0 H144 V144 Z"/></g></svg>'
 const svg=optimize(xml,{multipass:true}).data
 assert.ok(svg.includes('path')&&svg.includes('fill'))
 const html='<p>One &amp; two<br><strong>three</strong></p><img src="/media/a.webp" alt="sample">'
 const events=[]
 const parser=new Parser({onopentag:(tag,attrs)=>events.push([tag,attrs.src]),ontext:value=>events.push(value),onclosetag:t=>events.push('/'+t)})
 parser.write(html.slice(0,13));parser.end(html.slice(13))
 assert(events.some(e=>e[0]==='img'&&e[1]==='/media/a.webp'))
 const plain=strip(await wp.htmlToPortableText(html))
 const blocks=strip(await wp.gutenbergToPortableText('<!-- wp:paragraph --><p>Example <em>copy</em></p><!-- /wp:paragraph -->'))
 assert.ok(JSON.stringify(plain).includes('three')&&JSON.stringify(blocks).includes('Example'))
 const lock=JSON.parse(fs.readFileSync(resolve(dir,'package-lock.json')))
 return {versions:Object.fromEntries(Object.entries(lock.packages).filter(([k])=>/\/(parse5|svgo|css-what|css-select|domutils|htmlparser2|astro|emdash)$/.test(k)).map(([k,a])=>[k,a.version])),
 signatures:{svg:hash(svg),events:hash(events),importHtml:hash(plain),importBlocks:hash(blocks)}}
}
const before=await inspect(resolve(root,'../chia-lin-4d1-astro'))
const after=await inspect(dry?resolve(root,'.local/dependency-final'):root)
assert.deepEqual(after.signatures,before.signatures)
fs.writeFileSync(resolve(root,'evidence/4d/dependency-'+(dry?'trial':'final')+'.json'),JSON.stringify({utc:new Date(),before,after},null,2))
console.log(after)
