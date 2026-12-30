// Config-time descriptor only. The EmDash integration imports createPlugin via Vite.
export const identity = { id: 'chia-lin-approval', version: '0.1.0' }
export function approval() {
  return {
    ...identity,
    format: 'native',
    displayName: '嘉林商品發布審核（本機驗證）',
    entrypoint: '/src/approval/plugin.mjs'
  }
}
