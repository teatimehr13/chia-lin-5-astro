// Included in the EmDash admin entry by menuAdmin. Keep this self-contained
// so the same adapter works in the pre-bundled lab and the private build.
export function navigationTools(request){
  const paired=name=>name==='header-zh'||name==='footer-zh'
  const primary=name=>name==='header-en'?'header-zh':name==='footer-en'?'footer-zh':name
  const revisions=new Map()
  async function send(name,path,init={}){
    if(!paired(name))return request(path,init)
    const headers=new Headers(init.headers)
    headers.set('X-Chia-Menu',revisions.get(name)||'read')
    headers.set('X-EmDash-Request','1')
    const response=await request(path,{...init,headers})
    const next=response.headers.get('X-Chia-Menu')
    if(response.ok&&next)revisions.set(name,next)
    return response
  }
  const sources=[
    ['pages','網站頁面'],['sections','首頁區塊'],['collection:product_categories','藥品分類'],
    ['collection:products','商品'],['collection:news_categories','消息分類'],['collection:news','最新消息'],['custom','自訂連結']
  ].map(([value,label])=>({value,label}))
  const targets={
    pages:[['首頁','Home','/'],['產品介紹','Products','#products'],['最新消息','News','#news'],
      ['聯絡我們','Contact','#contact'],['隱私權政策','Privacy Policy','/privacy-policy/']],
    sections:[['關於嘉林','About us','#about'],['服務項目','Services','#service'],['服務據點','Our network','/#area']]
  }
  function rows(source,needle,items){
    return targets[source].filter(entry=>entry.some(v=>v.toLocaleLowerCase().includes(needle)))
      .map(([label,labelEn,customUrl])=>({
        key:source+':'+customUrl,title:label,detail:labelEn,inMenu:items.some(i=>i.customUrl===customUrl),
        input:{type:'custom',customUrl,label,labelEn}
      }))
  }
  const supported=entry=>entry?.target?.type==='collection'&&
    sources.some(s=>s.value==='collection:'+entry.target.referenceCollection)
  function menuList(all){
    return all.filter(m=>primary(m.name)===m.name||!all.some(p=>p.name===primary(m.name)))
      .map(m=>paired(m.name)?{...m,label:m.name==='header-zh'?'主選單':'頁尾選單'}:m)
      .sort((a,b)=>Number(b.name==='header-zh')-Number(a.name==='header-zh'))
  }
  return {paired,primary,send,sources,rows,supported,menuList}
}
