import { definePlugin } from 'emdash'
import { identity, productEditor } from './index.mjs'

export function createPlugin() {
  return definePlugin({ ...identity, admin: { entry: productEditor().adminEntry } })
}
