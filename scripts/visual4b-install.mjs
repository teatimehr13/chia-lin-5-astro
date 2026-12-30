// Only patch disposable copies. No experiment route or overlay in the main site/build.
import { copyFileSync, readFileSync, realpathSync, writeFileSync } from 'node:fs'
import { basename, dirname, join, resolve } from 'node:path'
import assert from 'node:assert/strict'

export function installVisual(dir) {
  const local = realpathSync(resolve(import.meta.dirname, '../.local'))
  assert.equal(dirname(realpathSync(dir)), local)
  assert.match(basename(dir), /^full-[a-f0-9-]+$/)
  assert.match(readFileSync(join(dir, 'astro.config.mjs'), 'utf8'), /localhost:4616'/)
  // Astro emits /@id/<absolute-drive-path> for client-only React components
  // imported from outside a nested Vite root on Windows. Allow the upstream
  // component sources in this local server and normalize that one import.
  const config = join(dir, 'astro.config.mjs')
  const components = resolve(import.meta.dirname, '../node_modules/emdash/src/components').replaceAll('\\', '/')
  const island = components + '/InlinePortableTextEditor.tsx'
  // Prebundle all inline-editor imports in one Vite graph. Lazy discovery in
  // the nested Windows root otherwise creates two ProseMirror registries.
  const include = ['@emdash-cms/admin/internal/editorial-editor', '@emdash-cms/admin/internal/portable-text',
    ...['core','extension-code-block-lowlight','extension-placeholder','extension-typography','suggestion',
      'pm/state','pm/model','pm/transform','pm/commands','pm/schema-list','react','react/menus'].map(k=>'@tiptap/'+k)]
  const vite = `vite: { optimizeDeps: {include: ${JSON.stringify(include)}}, plugins: [{name:'local-inline-editor', apply:'serve', configureServer(server) {
    server.middlewares.use((req, _res, next) => {
      if(req.url?.split('?')[0] === ${JSON.stringify('/@id/'+island)}) req.url = req.url.replace('/@id/', '/@fs/')
      next()
    })
  }},`
  const before = readFileSync(config,'utf8')
  assert.ok(before.includes('vite: { plugins: [')&&before.includes('server: { fs: { allow: ['))
  writeFileSync(config,before.replace('vite: { plugins: [',vite)
    .replace('server: { fs: { allow: [','server: { fs: { allow: ['+JSON.stringify(components)+','))
  const source = join(dir, 'src')
  const amend = (name, changes) => {
    const target = join(source, 'site', name + '.astro')
    let body = readFileSync(target, 'utf8')
    for (const [find, replacement] of changes) {
      // Fail visibly on a template change instead of silently dropping bindings.
      assert.equal(body.split(find).length, 2, name + ' template changed: ' + find)
      body = body.replace(find, () => replacement)
    }
    writeFileSync(target, body)
  }
  copyFileSync(join(source, 'visual/Workspace.astro'), join(source, 'pages/visual-lab.astro'))
  amend('Home', [
    ['const { lang, home,', 'const { lang, home: liveHome,'],
    ['const en = lang', `import { visualHome } from '../visual/view.mjs'
const {home, edit} = await visualHome(Astro, lang, liveHome, info.address)
const en = lang`],
    ['<main>', '<main {...edit}>'],
    ['<div class="consultation">', '<div class="consultation" {...edit?.slides}>'],
    ['<h1>{first}', '<h1 {...edit?.["heading_"+lang]}>{edit ? home.heading : <>{first}'],
    ['{second}</span></h1>', '{second}</span></>}</h1>'],
    ['<p>{intro}<span>{continuation}</span></p>', '<p {...edit?.["summary_"+lang]}>{edit ? home.summary : <>{intro}<span>{continuation}</span></>}</p>'],
    ...[1,2].map(i => ['<p>{home.unchanged.about_'+i, '<p {...edit?.["about_'+i+'_"+lang]}>{!edit && home.unchanged.about_'+i]),
    ['{home.about_button_text}', '{edit ? <span {...edit["about_button_text_"+lang]}>{home.about_button_text}</span> : home.about_button_text}'],
    ...[['picking.webp','left'],['dispatch.jpg','right']].map(([file,side]) => ['data-file="'+file+'"', 'data-file="'+file+'" {...edit?.about_image_'+side+'}']),
    ['<h3><small lang="en"><b>{pad(i+1)}', '<h3 {...edit?.["services."+i+".title_"+lang]}><small lang="en"><b>{pad(i+1)}'],
    ['<div class="briefing-copy">', `{edit && <style is:inline>
      .briefing-copy [data-emdash-ref]{white-space:pre-line;pointer-events:auto}
      #hero .consultation[data-emdash-ref]{pointer-events:auto}
    </style>}<div class="briefing-copy">`]
  ])
  amend('News', [
    ['interface Props', `import { PortableText } from 'emdash/ui'
import { visualNews } from '../visual/view.mjs'
const lab = await visualNews(Astro, Astro.props.site)
interface Props`],
    ['<li><a class="nr-story"', '<li {...lab.article(item)?.edit}><a class="nr-story"'],
    ['<h2>{item.title}</h2><p>{item.summary}</p>', `<h2 {...lab.article(item)?.titleEdit}>{lab.article(item)?.title ?? item.title}</h2><p {...lab.article(item)?.summaryEdit}>{lab.article(item)?.summary ?? item.summary}</p>`],
    ['<h1>{story?.title||heading}</h1>', '<h1 {...lab.detail?.titleEdit}>{lab.detail?.title ?? (story?.title||heading)}</h1>'],
    ['<article class="nr-content">', '<article class="nr-content" {...lab.detail?.edit}>'],
    ['<div class="nr-reader" set:html={story?.content||(page===\'privacy\'?privacy.content:\'\')}></div>', `{lab.detail?.edit
        ? <div class="nr-reader" {...lab.detail.bodyEdit}>
            <style is:inline>.nr-reader:has(.emdash-inline-editor) .ve-loading{display:none}</style>
            <div class="ve-loading"><small role="status">正在載入富文字編輯器，請稍候。也可從後台編輯。</small><div set:html={lab.detail.html}></div></div>
            <PortableText value={lab.detail.body}/>
          </div>
        : <div class="nr-reader" set:html={lab.detail?.html ?? (story?.content||(page==='privacy'?privacy.content:''))}></div>}`],
    ['<main id="newsroom"', `{lab.list && <style is:inline>#emdash-tb-publish{display:none!important}</style>}
<main id="newsroom"`]
  ])
}
