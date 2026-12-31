import {socialLink,modes} from '../site/settings.mjs'
import { ContentSaveRejectedError, definePlugin } from 'emdash'
import { identity } from './index.mjs'

// EmDash 1.8 supplies the authenticated actor. Never read a role from content.
const isAdmin = actor => Boolean(actor?.id) && actor.role === 50
const inScope = collection => ['products', 'product_categories','news_categories','homepages','site_settings','site_pages','news'].includes(collection)
const requireReview = async ({ collection, actor }) => {
  // The scheduler has no human actor. An intervening draft may differ from
  // what was reviewed when scheduling, so it must not be promoted automatically.
  if (inScope(collection) && !isAdmin(actor)) {
    return { cancel: true, reason: '網站內容需由管理員覆核後手動發布或下架。' }
  }
}

export function createPlugin() {
  return definePlugin({
    ...identity,
    capabilities: ['hooks.content-policy:register', 'content:read', 'content:write'],
    hooks: {
      'content:beforePublish': requireReview,
      'content:beforeSchedule': async ({ collection }) => {
        if (inScope(collection)) return { cancel: true, reason: '本網站採人工覆核，請由管理員確認草稿後手動發布。' }
      },
      'content:beforeUnpublish': requireReview,
      'content:beforeDelete': {
        errorPolicy: 'abort',
        handler: async ({ collection, actor }) => !inScope(collection) || isAdmin(actor)
      },
      'content:beforeSave': {
        errorPolicy: 'abort',
        handler: async ({ collection, actor, editedBy, content }) => {
          // The catalogue and inquiry still read photo. Only a submitted
          // gallery changes it, including [] when the last image was removed.
          if (collection === 'products' && Array.isArray(content?.gallery)) {
            return { ...content, photo: content.gallery.find(row => row?.photo)?.photo ?? null }
          }
          if (collection==='site_settings') {
            if (content?.footer_menu && !modes.includes(content.footer_menu))
              throw new ContentSaveRejectedError('請選擇有效的頁尾選單。')
            if (content?.social != null && (!Array.isArray(content.social) ||
              content.social.some(item=>item?.url && !socialLink(item))))
              throw new ContentSaveRejectedError('請檢查社群平台與網址，網址須以 https:// 或 http:// 開頭。')
          }
          if (!['product_categories','news_categories','site_settings'].includes(collection)) return
          if (!isAdmin(actor) || editedBy?.some(id => id !== actor.id)) {
            throw new ContentSaveRejectedError('僅限管理員維護分類與網站設定。')
          }
        }
      }
    }
  })
}
