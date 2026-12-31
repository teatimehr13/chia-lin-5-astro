import { defineConfig } from 'astro/config'
import cloudflare from '@astrojs/cloudflare'
import react from '@astrojs/react'
import emdash from 'emdash/astro'
import { d1, r2 } from '@emdash-cms/cloudflare'

import { productEditor, medicineOptions } from './src/admin2a/index.mjs'
import { approval } from './src/approval/index.mjs'

// Prerendering starts a temporary local workerd too. A normal local build must
// not acquire a write lock in the actively edited development database.
const state = process.env.LAB_STATE || (process.argv.includes('build') ? 'prerender' : 'interactive')
if (!/^[a-z0-9-]{1,64}$/.test(state)) throw new Error('Invalid isolated state path')
const target = process.env.CHIA_SITE_URL
const site = target || 'http://localhost:4799'
if (target && (new URL(target).origin !== target || !target.startsWith('https://') || process.argv.includes('dev'))) throw Error('Expected a canonical HTTPS build origin')
const indexing = process.env.CHIA_PUBLIC_ORIGIN
if (indexing && indexing !== target) throw Error('Indexing needs explicit approval for this exact HTTPS origin')
export default defineConfig({
  output: 'server',
  session: { ttl: 8 * 60 * 60, cookie: process.argv.includes('dev') ? 'chia-dev-' + state :
    { name: '__Host-chia-5', secure: true, httpOnly: true, sameSite: 'lax', path: '/' } },
  site,
  adapter: cloudflare({ imageService: 'cloudflare-binding', inspectorPort: false, remoteBindings: false,
    persistState: { path: '.local/db/' + state } }),
  i18n: { defaultLocale: 'zh-TW', locales: ['zh-TW'], routing: { prefixDefaultLocale: false } },
  // Disposable test roots have independent Astro configs and databases.
  // Ignore them so creating a new lab does not restart this development server.
  vite: { plugins: [...(process.env.LAB_NATIVE === '1' ? [] : [medicineOptions()])], server: { watch: { ignored: ['**/.local/**', '**/evidence/**'] },
    ...(state === 'interactive' || process.env.CHIA_STUDIO === '1' ? {fs:{deny:['.env','.env.*','*.{crt,pem,key,p12,pfx,cer,der}',
      '.npmrc','.yarnrc.yml','**/.git/**','**/.local/**','**/.dev.vars*','**/.cloudflare/**','**/.wrangler/**',
      '**/ops/**','**/fixtures/**','**/evidence/**','**/.npm-cache/**','**/scripts/**','**/PHASE-*.md','**/README.md']}} : {})
  }, define: {
    'import.meta.env.CHIA_DEV_LAB': JSON.stringify(/^(full|regress)-[0-9a-f]{8}-[0-9a-f]{3}$/.test(state)),
    'import.meta.env.CHIA_LOCAL_PROBE': JSON.stringify(!target && /^full-[0-9a-f]{8}-[0-9a-f]{3}$/.test(state) && process.env.CHIA_STUDIO !== '1'),
    'import.meta.env.CHIA_LOCK_SETUP': JSON.stringify(JSON.parse(process.env.CHIA_CLOUD_PROFILE || '{}').phase !== 'bootstrap'),
    'import.meta.env.CHIA_PUBLIC': JSON.stringify(!!indexing)
  } },
  devToolbar: { enabled: false },
  integrations: [
    react(),
    emdash({
      siteUrl: site,
      database: d1({ binding: 'DB', session: 'auto', coalesce: true }),
      storage: r2({ binding: 'MEDIA' }),
      admin: { locales: ['zh-TW', 'en'] },
      toolbar: false,
      imagePlaceholders: false,
      notFoundLog: false,
      mcp: false,
      plugins: process.env.LAB_NATIVE === '1' ? [] : [approval(), productEditor()],
    })
  ]
})
