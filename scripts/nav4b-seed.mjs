// Called explicitly during the local migration, never by a page request.
// The host has one content locale. The header chooses one native menu by name.
import assert from 'node:assert/strict'

const locale = 'zh-TW'
const sections = new Set(['about','service','products','area','news','contact'])

export async function seedMenus(api) {
  const menus = await api('/menus?locale=' + locale)
  const created = []
  for (const [lang,label] of [['zh','中文主選單'],['en','English main menu']]) {
    const name = 'header-' + lang
    const staging = label + ' · 初始化中'
    const current = menus.find(menu => menu.name === name)
    // A saved menu, even one deliberately emptied by an editor, is authoritative.
    if (current && current.label !== staging) continue
    const { item } = await api('/content/site_settings/global')
    assert.equal(item.status, 'published')
    const rows = (item.liveData ?? item.data).navigation
    assert.ok(Array.isArray(rows), 'Missing published navigation')
    const seen = new Set()
    const items = []
    for (const row of rows) {
      const text = row['label_' + lang]?.trim()
      if (!text || !sections.has(row.section) || seen.has(row.section)) continue
      seen.add(row.section)
      items.push({ type:'custom', label:text, customUrl:'#' + row.section, sortOrder:items.length })
    }
    if (!current) await api('/menus','POST',{name, label:staging, locale})
    const path = '/menus/' + name
    const existing = (await api(path)).items.sort((a,b) => a.sortOrder - b.sortOrder)
    for (const [i, row] of existing.entries()) {
      assert.ok(!row.parentId && items[i] && Object.entries(items[i]).every(([key,value]) => row[key] === value),
        'Menu changed during initialization. Review before continuing.')
    }
    for (const row of items.slice(existing.length)) await api(path + '/items','POST',row)
    await api(path,'PUT',{label})
    created.push(name)
  }
  return created
}
