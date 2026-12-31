import { bindings, defineConfig, triggers } from "cf/config"

// Keep this self-contained. Disposable test projects copy only this config.
export function cloudProfile(raw: string, site?: string, indexing?: string, delivery?: string) {
  const fail = (): never => { throw Error("Invalid Cloudflare build profile") }
  let p: Record<string, string>
  try { p = JSON.parse(raw) } catch { throw Error("Expected JSON profile") }
  if (!p || Object.keys(p).sort().join() !== "account,db,email,ingress,kv,origin,phase,plan,site,transport" ||
      Object.values(p).some(v => typeof v !== "string")) fail()
  if (!/^https:\/\/(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,24}$/.test(p.origin) ||
      p.origin !== site || !/^chia-lin-(?:trial|prod)-[a-z0-9]{3,12}$/.test(p.site) ||
      !/^(free|paid)$/.test(p.plan) || !/^(bootstrap|private|recovery|release)$/.test(p.phase) ||
      !/^(none|protected|approved)$/.test(p.ingress) || !/^(off|smtp)$/.test(p.email) ||
      !/^(off|email|email-line)$/.test(p.transport) ||
      !/^[0-9a-f]{32}$/.test(p.account) || !/^[0-9a-f]{32}$/.test(p.kv) || p.kv === p.account ||
      !/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(p.db)) fail()
  const release = p.phase === "release"
  if (release ? indexing !== p.origin || !p.site.startsWith("chia-lin-prod-") || p.ingress !== "approved"
    : !!indexing || p.ingress === "approved") fail()
  const routed = p.ingress !== "none"
  if (routed && /\.(invalid|local|test|localhost|example|workers\.dev|pages\.dev)$/.test(p.origin)) fail()
  const setup = p.phase === "bootstrap"
  const recovery = p.phase === "recovery"
  const smtp = p.email === "smtp"
  const notify = p.transport !== "off"
  const line = p.transport === "email-line"
  // Private workers.dev ingress is controlled separately by the Access deployment guard.
  const trial = p.site === "chia-lin-trial-p6a" && p.phase === "private" && line &&
    p.plan === "free" && p.ingress === "none" && !smtp &&
    p.origin === "https://chia-lin-trial-p6a.henry-web-studio.workers.dev"
  if ((notify && (setup || recovery)) || (smtp && !recovery) ||
      (notify || smtp ? (!routed && !trial) || delivery !== site : !!delivery)) fail()
  return {
    accountId: p.account,
    name: p.site,
    ...(p.plan === "paid" ? {limits: {cpuMs: 200}} : {}),
    ...(routed ? {triggers: [
      triggers.fetch({pattern: new URL(p.origin).hostname + "/*"}),
      ...(notify ? [triggers.scheduled({schedule: "17 * * * *"})] : [])
    ]} : {}),
    observability: { enabled: false, redactQueryString: true },
    logpush: false,
    resources: {
      DB: bindings.d1({ id: p.db, name: p.site + "-db" }),
      MEDIA: bindings.r2({ name: p.site + "-media" }),
      SESSION: bindings.kv({ id: p.kv }),
      ...(setup ? {CHIA_SETUP_SECRET: bindings.secret(), CHIA_SETUP_UNTIL: bindings.secret()} : {}),
      ...(recovery ? {CHIA_REENABLE_USER: bindings.secret(), CHIA_REENABLE_UNTIL: bindings.secret()} : {}),
      ...(smtp ? {
        EMAIL_SMTP_HOST: bindings.secret(), EMAIL_SMTP_PORT: bindings.secret(),
        EMAIL_SMTP_SECURE: bindings.secret(), EMAIL_SMTP_USER: bindings.secret(),
        EMAIL_SMTP_PASS: bindings.secret(), EMAIL_SMTP_FROM: bindings.secret()
      } : {}),
      ...(notify ? {
        INQUIRY_MODE: bindings.text(trial ? "access" : "live"), INQUIRY_ORIGIN: bindings.text(p.origin),
        TURNSTILE_SITE_KEY: bindings.secret(), TURNSTILE_SECRET: bindings.secret(),
        INQUIRY_HASH_KEY: bindings.secret(),
        ...(trial ? { INQUIRY_DELIVERY: bindings.secret() } : {
          BREVO_API_KEY: bindings.secret(), INQUIRY_FROM: bindings.secret(), INQUIRY_TO: bindings.secret(),
          ...(line ? {LINE_CHANNEL_ACCESS_TOKEN: bindings.secret(), LINE_TO: bindings.secret()}
            : {INQUIRY_LINE: bindings.text("off")})
        })
      } : {})
    }
  }
}

const profile = process.env.CHIA_CLOUD_PROFILE
const cloud = profile === undefined ? undefined : cloudProfile(profile, process.env.CHIA_SITE_URL,
  process.env.CHIA_PUBLIC_ORIGIN, process.env.CHIA_DELIVERY_ORIGIN)
if (cloud && (process.env.CHIA_STUDIO || process.env.CHIA_TEST_INQUIRY || process.env.LAB_NATIVE ||
    process.env.LAB_STATE || process.argv.includes("dev"))) throw Error("Cloud builds cannot run a lab")
const {accountId, resources, ...options} = cloud ?? {
  name: "chia-lin-local-site-1229", accountId: undefined,
  resources: {
    ...((process.env.CHIA_STUDIO === "1" || process.env.CHIA_TEST_INQUIRY === "1") &&
      !process.env.CHIA_SITE_URL ? { INQUIRY_MODE: bindings.text("mock") } : {}),
    DB: bindings.d1({ name: "chia-lin-local-site-db-1229" }),
    MEDIA: bindings.r2({ name: "chia-lin-local-site-media-1229" })
  }
}
export default defineConfig({
  ...(accountId ? {accountId} : {}),
  worker: {
    ...options,
    workersDev: false,
    previewUrls: false,
    compatibilityDate: "2026-12-22",
    compatibilityFlags: ["nodejs_compat"],
    entrypoint: "./src/worker.ts",
    env: {
      ...resources
    }
  }
})
