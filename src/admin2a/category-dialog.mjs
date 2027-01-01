import {createElement as h, useEffect, useLayoutEffect, useRef, useState} from 'react'
import {createRoot} from 'react-dom/client'
import {Button} from '@cloudflare/kumo/components/button'
import {Input} from '@cloudflare/kumo/components/input'
import {Picker} from './picker.mjs'
import {translationStatus} from '../locale/status.mjs'

// The medicine taxonomy is a one-way projection. Both category editors must
// write through the bilingual CMS collections and preserve their review tokens.
const conflict = '分類已更新或有人正在編輯。請保留未存文字，關閉後重新核對。'
const unknown = '無法確認操作結果。請勿重送，請重新整理後核對草稿及公開版本。'
async function request(path, method = 'GET', body, signal, version) {
  const headers = {'X-EmDash-Request':'1'}
  if (body) headers['Content-Type'] = 'application/json'
  if (body?._rev) headers['X-ChiaLin-Editor'] = 'reviewed'
  if (version != null) headers['X-ChiaLin-Category-Version'] = String(version)
  const response = await fetch('/_emdash/api' + path, {
    method, signal, cache:'no-store', redirect:'error', headers, body:body && JSON.stringify(body)
  })
  const result = await response.json()
  if (!response.ok || !result.success) {
    const code = result.error?.code
    const message = response.status >= 500 ? unknown :
      ['CONFLICT','ENTRY_LOCKED'].includes(code) ? conflict :
      [401,403].includes(response.status) ? '登入已逾時或沒有修改權限，請重新登入後確認。' :
      result.error?.message || '無法完成操作，請重新載入。'
    throw Object.assign(Error(message), {notice:message, retry: response.status===422 || code==='PARENT_REQUIRED'})
  }
  return result.data
}

export async function categoryAdmin(signal) {
  const actor = await request('/auth/me','GET',undefined,signal)
  if (typeof actor?.role !== 'number') throw Error('無法核對權限')
  return actor.role === 50
}

function valuesOf(item, medicine) {
  const {title_zh, title_en, parent} = item?.data ?? {}
  return {title_zh:title_zh ?? '', title_en:title_en ?? '', ...(medicine && {parent:parent ?? []})}
}
function valid(result,id,medicine) {
  const item = result?.item
  const {title_zh,title_en,parent} = valuesOf(item,medicine)
  return typeof result?._rev==='string' && result._rev.trim() && item?.id && (!id || item.id===id) &&
    item.data && item.locale==='zh-TW' && Number.isSafeInteger(item.version) &&
    typeof title_zh==='string' && typeof title_en==='string' &&
    (!medicine || (Array.isArray(parent) && parent.length<=1 && parent.every(x=>typeof x==='string')))
}

function CategoryForm({collection,id,remove,dialog,close,refresh}) {
  const medicine = collection==='product_categories'
  const title = medicine ? '藥品分類' : '消息分類'
  const path = '/content/'+collection
  const [record,setRecord] = useState(null)
  const [data,setData] = useState(valuesOf(null,medicine))
  const [state,setState] = useState('loading')
  const [error,setError] = useState('')
  const alive = useRef(true)
  const writing = useRef(false)
  const item = record?.item
  const dirty = JSON.stringify(valuesOf(item,medicine))!==JSON.stringify(data)
  const loading = state==='loading'
  const pending = state==='saving'
  const editable = state==='edit'
  const publish = !!item && !dirty && (item.status==='draft' || !!item.draftRevisionId)
  const live = item?.status==='published' ? item.liveData ?? item.data : undefined
  const [summary] = translationStatus(collection,data,live)
  const prompt = summary.notice || summary.review
  const focus = field=>dialog.querySelector('#field-'+field)?.focus()
  const allowExit = ()=>!writing.current && (!dirty || window.confirm('放棄尚未儲存的分類變更？'))
  const cancel = ()=>{if(allowExit())close()}

  // Open only after React has mounted the full, disabled form. Keep the
  // fields in place when a draft or translation notice appears below them.
  useLayoutEffect(()=>{
    if (!dialog.isConnected) return
    dialog.showModal()
    if (!remove) dialog.style.setProperty('--cl-form-half', dialog.offsetHeight / 2 + 'px')
  },[dialog,remove])

  useEffect(()=>{
    const controller = new AbortController()
    const {signal} = controller
    async function load(){
      try {
        const [admin,current] = await Promise.all([
          categoryAdmin(signal),
          id && request(path+'/'+id+'?locale=zh-TW','GET',undefined,signal)
        ])
        if(signal.aborted)return
        if(id && !valid(current,id,medicine))throw Error()
        setRecord(current)
        setData(valuesOf(current?.item,medicine))
        if(!admin)setState('readonly')
        else if(current?.item.scheduledAt){
          setError('此分類已有排程，請先由管理員核對排程後再編輯。')
          setState('view')
        }else setState('edit')
      }catch{
        if(signal.aborted)return
        setState('view')
        setError('無法載入分類或確認權限，請關閉後再試。')
      }
    }
    load()
    return ()=>{alive.current=false;controller.abort()}
  },[collection,id])

  useEffect(()=>{
    const exit = event=>{event.preventDefault();cancel()}
    const warn = event=>{if(dirty || writing.current){event.preventDefault();event.returnValue=''}}
    const unblock = window.__TSR_ROUTER__?.history?.block?.({
      blockerFn:()=>!allowExit(),enableBeforeUnload:false
    })
    dialog.addEventListener('cancel',exit)
    window.addEventListener('beforeunload',warn)
    return ()=>{
      dialog.removeEventListener('cancel',exit)
      window.removeEventListener('beforeunload',warn)
      unblock?.()
    }
  })
  useEffect(()=>{if(editable && !remove)focus('title_zh')},[loading])

  async function submit(event,explicit=false){
    event.preventDefault()
    if(!editable || writing.current || (!remove && !dirty && !publish))return
    // Never publish by pressing Enter in a text input.
    if((publish || remove) && !explicit)return
    const picker = dialog.querySelector('select')
    if(medicine && !remove && (!picker || picker.disabled || picker.selectedOptions[0]?.disabled ||
      picker.value!==(data.parent[0]||''))){
      setError('請確認上層分類後再試。')
      focus('parent')
      return
    }
    const values = {...data,title_zh:data.title_zh.trim(),title_en:data.title_en.trim()}
    if(!remove && !values.title_zh){
      setError('尚有必填欄位未填寫，請填寫後再儲存。')
      focus('title_zh')
      return
    }
    if(!remove && publish && prompt && !window.confirm(prompt+' 確定發佈？'))return
    writing.current=true
    setState('saving')
    setError('')
    try{
      const endpoint = item ? path+'/'+item.id : path
      if(remove){
        await request(endpoint,'DELETE',undefined,undefined,item.version)
        if(alive.current){refresh();close()}
        return
      }
      const saved = publish ? await request(endpoint+'/publish','POST',{_rev:record._rev})
        : item ? await request(endpoint,'PUT',{data:values,_rev:record._rev})
        : await request(endpoint,'POST',{locale:'zh-TW',data:values})
      if(!alive.current)return
      if(!valid(saved,item?.id,medicine) || saved.item.version!==(item?.version ?? 0)+1 ||
        JSON.stringify(valuesOf(saved.item,medicine))!==JSON.stringify(values) ||
        (!publish && (saved.item.liveRevisionId??null)!==(item?.liveRevisionId??null)) ||
        (publish && (saved.item.status!=='published' || saved.item.draftRevisionId)))throw Error()
      setRecord(saved)
      setData(valuesOf(saved.item,medicine))
      setState('edit')
      refresh()
      if(publish)close()
    }catch(e){
      if(!alive.current)return
      setError(e.notice || unknown)
      setState(e.retry?'edit':'view')
      if(!e.retry)refresh()
    }finally{writing.current=false}
  }

  const change = (key,value)=>{setData({...data,[key]:value});setError('')}
  const textField = (key,label)=>h('div',{'data-editorial-field':key},
    h('label',{htmlFor:'field-'+key},label,key==='title_en' && h('small',null,'（選填）')),
    h(Input,{id:'field-'+key,value:data[key],required:key==='title_zh',
      onChange:e=>change(key,e.target.value)}))
  return h('form',{onSubmit:submit,noValidate:true,'aria-busy':loading},
    h('header',null,
      h('h2',{id:'cl-category-title'},(state==='readonly'?'查看':remove?'刪除':id||item?'編輯':'新增')+title),
      h(Button,{type:'button',variant:'ghost',disabled:pending,onClick:cancel,'aria-label':'關閉'},'×')),
    remove && loading ? h('p',{role:'status'},'正在載入…') :
    remove ? item && state!=='readonly' && h('p',null,'確定將「'+data.title_zh+'」'+(item.draftRevisionId?'及其草稿':'')+'移至回收桶？') :
    h('fieldset',{disabled:!editable},
      textField('title_zh','中文名稱'),
      textField('title_en','英文名稱'),
      medicine && h('div',{'data-editorial-field':'parent'},
        h(Picker,{id:'field-parent',loading,categoryId:item?.id,value:data.parent,onChange:v=>change('parent',v)}))),
    state==='readonly' && h('p',{role:'status'},'僅供檢視。只有管理員可以修改分類。'),
    error ? h('p',{role:'alert'},error) :
      !remove && editable && h('div',null,
        (prompt || (data.title_zh.trim() && summary.needed.length>0)) && h('p',{role:'status'},
          prompt || h('strong',null,'英文名稱尚未填寫'),
          !prompt && h('br'),!prompt && '填寫後才會顯示英文版，中文版不受影響。',' ',
          h('button',{type:'button',onClick:()=>focus('title_en')},'前往填寫')),
        publish && h('p',{role:'status'},'目前為草稿，發佈後才會更新前台。')),
    h('footer',null,
      h(Button,{type:'button',variant:'secondary',disabled:pending,onClick:cancel},remove||dirty?'取消':'關閉'),
      loading && !remove ? h(Button,{type:'button',disabled:true},'載入中…') :
      (editable||pending) && h(Button,{
        type:publish||remove?'button':'submit',variant:remove?'destructive':'primary',disabled:pending||(!remove&&!dirty&&!publish),
        onClick:publish||remove?e=>submit(e,true):undefined
      },pending?'處理中…':remove?'移至回收桶':publish?'發佈':'儲存草稿')))
}

export function categoryDialog(collection,refresh) {
  let active
  function dispose(){
    if(!active)return
    const {dialog,root,trigger}=active
    active=null
    dialog.close()
    queueMicrotask(()=>root.unmount())
    dialog.remove()
    if(trigger.isConnected)trigger.focus({preventScroll:true})
  }
  return {dispose,open(id,trigger,remove=false){
    if(active)return
    const dialog=document.createElement('dialog')
    dialog.dataset.clCategoryDialog=''
    dialog.setAttribute('aria-labelledby','cl-category-title')
    document.body.append(dialog)
    const root=createRoot(dialog)
    active={dialog,root,trigger}
    root.render(h(CategoryForm,{collection,id,remove,dialog,close:dispose,refresh}))
  }}
}
