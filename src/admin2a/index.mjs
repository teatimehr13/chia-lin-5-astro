import {menuAdmin} from '../navigation/admin-build.mjs'
import {newsAdmin} from '../topics/news-admin.mjs'

// Configuration-time descriptor. Browser code is loaded only by the admin.
export const identity = { id: 'chia-lin-product-editor', version: '0.1.0' }

export function productEditor() {
  return {
    ...identity,
    format: 'native',
    displayName: '嘉林商品分區與儲存衝突提醒',
    entrypoint: '/src/admin2a/plugin.mjs',
    adminEntry: '/src/admin2a/editor.mjs'
  }
}

// EmDash 1.8 caps the native picker before the hierarchy checks can run.
// Keep its selection, keyboard handling and versioned saver intact. Scope the
// adjustment to the medicine taxonomy and leave other pickers at 100.
export function medicineOptions() {
  return [medicinePicker(),menuAdmin(),newsAdmin()]
}
function medicinePicker() {
  return {
    name:'chia-medicine-options',
    enforce:'pre',
    transform(code,id) {
      if (!id.includes('/@emdash-cms/admin/dist/') && !id.includes('/.vite/deps/')) return
      const start=code.indexOf('function TaxonomyTermPicker(')
      if (start<0) return
      const cap='.slice(0, MAX_VISIBLE_TERM_OPTIONS)'
      const at=code.indexOf(cap,start)
      if (at<0 || at-start>4000) this.error('Check native EmDash medicine term limit after upgrade')
      return code.slice(0,at)+'.slice(0, label === "藥品分類" ? termOptions.length : MAX_VISIBLE_TERM_OPTIONS)'+code.slice(at+cap.length)
    }
  }
}
