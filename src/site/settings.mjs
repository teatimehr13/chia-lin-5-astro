export const platforms = ['Facebook','LINE','Instagram','YouTube','LinkedIn','Threads','X']
export const modes = ['off','header','dedicated']
export const englishName = 'Chia Lin Pharmaceuticals'
export const footerText = (en,front) => en
  ? 'Portfolio preview. This is not the official website. ' + (front ? 'The scenes are AI-generated illustrations. ' : '') + 'Product information comes from this site’s catalog.'
  : '作品集展示，非官方網站。'+(front?'情境圖為 AI 示意，':'')+'產品資料來自本站型錄。'

export function socialLink(item) {
  if (!platforms.includes(item?.platform) || typeof item.url!=='string') return false
  try {
    const url = new URL(item.url)
    return ['https:','http:'].includes(url.protocol) && !url.username && !url.password
  } catch { return false }
}
