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
