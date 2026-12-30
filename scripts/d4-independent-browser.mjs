import {run,hash,outcome} from './d4-independent.mjs'
import {localBrowser} from './browser.mjs'
import {randomUUID} from 'node:crypto'
import assert from 'node:assert/strict'

await run('browser',async({log,serve,view,stem,read,origin})=>{
  // Local virtual authenticator, temporary profile and dev-only mail sink.
  await serve(async({request,api,anonymous})=>{
    const {browser,context,page}=await localBrowser(origin)
    try{
      await page.goto('/robots.txt')
      const cdp=await context.newCDPSession(page)
      await cdp.send('WebAuthn.enable')
      await cdp.send('WebAuthn.addVirtualAuthenticator',{options:{protocol:'ctap2',transport:'internal',
        hasResidentKey:true,hasUserVerification:true,isUserVerified:true,automaticPresenceSimulation:true}})
      const editor=async(path,method='GET',data)=>{
        const r=await context.request.fetch(origin+'/_emdash/api'+path,{method,data,maxRedirects:0,headers:{origin,'X-EmDash-Request':'1'}})
        const body=await r.json()
        return {status:r.status(),code:body.error?.code,data:body.data}
      }
      const email='lab-'+randomUUID()+'@example.invalid', name='獨立測試'
      const invitation=await api('/auth/invite','POST',{role:40,email})
      const mail=(await api('/dev/emails')).items.find(m=>m.message.to===email)?.message
      const href=new URL(invitation.inviteUrl||mail?.text.match(/https?:\/\/(?:localhost|127\.0\.0\.1):\d+\/[^\s<>"]*token=[a-zA-Z0-9._-]+/)?.[0])
      assert.ok(['localhost','127.0.0.1'].includes(href.hostname))
      const token=href.searchParams.get('token')
      assert.ok(token)
      const setup=await editor('/auth/invite/register-options','POST',{token,name})
      const credential=await page.evaluate(async opts=>(await navigator.credentials.create({
        publicKey:PublicKeyCredential.parseCreationOptionsFromJSON(opts)})).toJSON(),setup.data.options)
      assert.equal((await editor('/auth/invite/complete','POST',{token,name,credential})).status,200)
      const roles=log('roles',{chrome:browser.version(),admin:(await api('/auth/me')).role,editor:(await editor('/auth/me')).data.role,anonymous:(await anonymous('/auth/me')).status})
      assert.deepEqual([roles.admin,roles.editor,roles.anonymous],[50,40,401])
      const root='/content/products/'
      const p=await api(root+'product-70'),path=root+p.item.id
      const baseline=await view('roles before')
      const category=await api('/content/product_categories/errr')
      const target=await api(root+'product-81')
      const data={title_zh:'Independent-zh',title_en:'Independent-en',categories:[category.item.translationGroup],related:[target.item.translationGroup]}
      const saved=await editor(path,'PUT',{_rev:p._rev,data})
      assert.equal(saved.status,200)
      const draft=await api(path)
      assert.equal(draft._rev,saved.data._rev)
      assert.equal(draft.item.liveRevisionId,p.item.liveRevisionId)
      assert.ok(draft.item.draftRevisionId)
      assert.deepEqual(draft.item.data.related,data.related)
      assert.deepEqual(await view('editor draft'),baseline)
      const rev={_rev:draft._rev}
      const material=hash([draft._rev,draft.item.data,draft.item.liveRevisionId,draft.item.draftRevisionId])
      const deny=async(actor,name,route,method,body,expected)=>{
        const send={admin:request,editor,anonymous}[actor]
        const response=outcome(await send(route,method,body))
        const current=await api(path)
        const same=material===hash([current._rev,current.item.data,current.item.liveRevisionId,current.item.draftRevisionId])
        log('reject '+actor+' '+name,{...response,unchanged:same})
        assert.ok(expected.includes(response.status))
        assert.ok(same)
      }
      for(const actor of ['anonymous','editor']){
        for(const action of ['publish','discard-draft','unpublish']){
          await deny(actor,action,path+'/'+action,'POST',rev,actor==='editor'?[403,422]:[401])
        }
      }
      await deny('admin','stale publish',path+'/publish','POST',{_rev:p._rev},[409])
      await deny('admin','restore over draft','/revisions/'+p.item.liveRevisionId+'/restore','POST',rev,[403])
      await deny('admin','published slug',path,'PUT',{...rev,slug:'alternate-test-slug',data},[409])
      await deny('admin','draft target trash',root+target.item.id,'DELETE',undefined,[409])
      await deny('admin','draft target permanent',root+target.item.id+'/permanent','DELETE',undefined,[409])
      await deny('admin','draft category withdraw','/content/product_categories/'+category.item.id+'/unpublish','POST',{_rev:category._rev},[409])
      await deny('editor','override category','/content/product_categories/'+category.item.id,'PUT',{_rev:category._rev,data:{title_zh:'denied'}},[403,422])
      assert.equal((await api('/content/product_categories/errr'))._rev,category._rev)
      const deleted=await editor('/auth/logout','POST',{})
      assert.equal(deleted.status,200)
      await deny('editor','after logout',path,'PUT',{...rev,data},[401])
      // The loser must not be able to erase or publish any other version.
      const attempts=await Promise.all(['publish','discard-draft'].map(async action=>({action,...outcome(await request(path+'/'+action,'POST',rev))})))
      log('concurrent publish vs discard',attempts)
      assert.deepEqual(attempts.map(s=>s.status).sort(),[200,409])
      const published=attempts[0].status===200,now=await api(path)
      assert.equal(now.item.liveRevisionId,published?draft.item.draftRevisionId:p.item.liveRevisionId)
      assert.equal(now.item.draftRevisionId,null)
      const current=await view('race result')
      if(!published)assert.deepEqual(current,baseline)
      else for(const state of Object.values(current)){
        assert.ok(state.marked&&state.next&&!state.old)
        assert.deepEqual(state.groups,['errr'])
        assert.deepEqual(state.related,['81'])
      }
    }finally{await browser.close()}
    const visitor=await localBrowser(origin)
    try{
      const {page}=visitor
      const code='D4-Independent'
      const data={code,title_zh:'驗收同名樣品',title_en:'Acceptance sample',english_enabled:true,specification_zh:'1',specification_en:'1'}
      const create=async suffix=>'/content/products/'+(await api('/content/products','POST',{slug:'independent-'+suffix,locale:'zh-TW',data})).item.id
      const action=async(path,name)=>outcome(await request(path+'/'+name,'POST',{_rev:(await api(path))._rev}))
      const first=await create('original'),second=await create('replacement')
      assert.equal((await action(first,'publish')).status,200)
      const duplicate=await action(second,'publish')
      assert.equal(duplicate.code,'PRODUCT_CODE_TAKEN')
      const lookup=async lang=>{
        const rows=await (await read('/api/catalogue.json?lang='+lang+'&code='+code)).json()
        assert.equal(rows.length,1)
        const {productId,selectionVersion,wpId}=rows[0]
        return {code,productId,selectionVersion,wpId,qty:7}
      }
      const preview=async (lang,item)=>(await read('/api/inquiry/',{method:'POST',headers:{origin,'content-type':'application/json'},body:JSON.stringify({lang,items:[item],nonce:'local',website:'',consent:true})})).status
      const original=await lookup('zh'),en=await lookup('en')
      assert.equal(original.productId,en.productId)
      const loaded=async()=>{
        await page.locator('#request [type=submit]:enabled').waitFor()
        const u=new URL(page.url())
        return {quantity:await page.locator('#iq-rows [data-qty]').evaluateAll(rows=>rows.map(r=>r.value)),
          warning:await page.locator('#iq-unavailable').isVisible(),scrubbed:!u.hash&&!u.search}
      }
      await page.goto('/contact/#clq='+[code,7,original.productId,original.selectionVersion].join(':'))
      const before=await loaded()
      assert.deepEqual(before,{quantity:['7'],warning:false,scrubbed:true})
      await page.locator('#mast a.lang:visible').first().click()
      await page.waitForURL(url=>url.pathname==='/en/contact-us/')
      assert.deepEqual(await loaded(),before)
      const valid=[await preview('zh',original),await preview('en',en)]
      assert.deepEqual(valid,[200,200])
      assert.equal((await action(first,'unpublish')).status,200)
      assert.equal((await action(second,'publish')).status,200)
      const next=await lookup('en')
      const stale=[await preview('zh',original),await preview('en',en),await preview('en',{...en,wpId:next.wpId})]
      await page.reload()
      const reloaded=await loaded()
      const sample=log('same code, same contents, new identity',{before,duplicate,valid,stale,reloaded,
        differentId:next.productId!==en.productId,equalFingerprint:next.selectionVersion===en.selectionVersion,fresh:await preview('en',next)})
      assert.ok(sample.differentId&&sample.equalFingerprint)
      assert.deepEqual(stale,[422,422,422])
      assert.equal(sample.fresh,200)
      assert.deepEqual(reloaded,{quantity:[],warning:true,scrubbed:true})
      await page.locator('#iq-items').screenshot({path:stem+'.png',animations:'disabled'})
    }finally{await visitor.browser.close()}
  })
})
