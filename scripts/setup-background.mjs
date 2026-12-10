// One-off server set-up for everything that runs while Lara is closed:
// background bank sync and the midnight "you spent £X yesterday" notification.
// Safe to run again. Needs a Supabase access token:
//   SUPABASE_ACCESS_TOKEN=… node scripts/setup-background.mjs
// Afterwards publish the web app (npm run web:deploy) so it knows the public key.
import { execSync } from 'node:child_process'
import { randomBytes, webcrypto } from 'node:crypto'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

const root = join(import.meta.dirname, '..')
const token = process.env.SUPABASE_ACCESS_TOKEN
if (!token) throw new Error('Set SUPABASE_ACCESS_TOKEN first')

const readEnv = (file) => (existsSync(join(root, file)) ? readFileSync(join(root, file), 'utf8') : '')
const getVar = (file, name) => new RegExp(`^${name}=(.*)$`, 'm').exec(readEnv(file))?.[1].trim() || null
const addVar = (file, name, value) => {
  const rest = readEnv(file).replace(new RegExp(`^${name}=.*\\r?\\n?`, 'm'), '').trimEnd()
  writeFileSync(join(root, file), `${rest}\n${name}=${value}\n`)
}

const url = getVar('.env', 'VITE_SUPABASE_URL')
const ref = new URL(url).hostname.split('.')[0]

async function api(path, body) {
  const res = await fetch(`https://api.supabase.com/v1/projects/${ref}${path}`, {
    method: body ? 'POST' : 'GET',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: body ? JSON.stringify(body) : undefined,
  })
  const text = await res.text()
  if (!res.ok) throw new Error(`Supabase ${path}: ${res.status} ${text.slice(0, 300)}`)
  return text ? JSON.parse(text) : null
}
const sql = (query) => api('/database/query', { query })

// 1. Table for the devices
const [{ exists }] = await sql(`select to_regclass('public.push_subscriptions') is not null as exists`)
if (!exists) await sql(readFileSync(join(root, 'supabase/migrations/20261217090000_push_notifications.sql'), 'utf8'))
console.log(`1. devices table: ${exists ? 'already there' : 'created'}`)

// 2. Key pair that identifies Lara's server to Apple/Google. Keep it: changing it switches every phone off.
let publicKey = getVar('.env.sandbox', 'VAPID_PUBLIC_KEY')
let privateKey = getVar('.env.sandbox', 'VAPID_PRIVATE_KEY')
if (!publicKey || !privateKey) {
  const pair = await webcrypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify'])
  publicKey = Buffer.from(await webcrypto.subtle.exportKey('raw', pair.publicKey)).toString('base64url')
  privateKey = (await webcrypto.subtle.exportKey('jwk', pair.privateKey)).d
  addVar('.env.sandbox', 'VAPID_PUBLIC_KEY', publicKey)
  addVar('.env.sandbox', 'VAPID_PRIVATE_KEY', privateKey)
}
addVar('.env', 'VITE_VAPID_PUBLIC_KEY', publicKey)
const cronSecret = randomBytes(32).toString('base64url')
await api('/secrets', [
  { name: 'VAPID_PUBLIC_KEY', value: publicKey },
  { name: 'VAPID_PRIVATE_KEY', value: privateKey },
  { name: 'VAPID_SUBJECT', value: getVar('.env', 'VITE_APP_URL') ?? url },
  { name: 'CRON_SECRET', value: cronSecret },
])
console.log('2. server keys saved')

// 3. Server code
execSync('npm run functions:build', { cwd: root, stdio: 'inherit' })
execSync(`npx -y supabase functions deploy bank bank-callback background-sync daily-spend --project-ref ${ref} --use-api`, { cwd: root, stdio: 'inherit' })
console.log('3. functions deployed')

// 4. Timers. Both run every 30 minutes and decide for themselves who is due.
//    They are offset so a bank is never refreshed by both at once.
const job = (name, minutes, fn) => `
  select cron.schedule('${name}', '${minutes} * * * *', $job$
    select net.http_post(
      url := '${url}/functions/v1/${fn}',
      headers := jsonb_build_object(
        'Content-Type', 'application/json',
        'x-cron-secret', (select decrypted_secret from vault.decrypted_secrets where name = 'lara_cron_secret')
      ),
      body := '{}'::jsonb,
      timeout_milliseconds := 120000
    )
  $job$);`
await sql(`
  create extension if not exists pg_cron;
  create extension if not exists pg_net;
  do $do$
  declare existing uuid;
  begin
    select id into existing from vault.secrets where name = 'lara_cron_secret';
    if existing is null then perform vault.create_secret('${cronSecret}', 'lara_cron_secret');
    else perform vault.update_secret(existing, '${cronSecret}');
    end if;
  end $do$;
  ${job('lara-daily-spend', '0,30', 'daily-spend')}
  ${job('lara-background-sync', '15,45', 'background-sync')}
`)
console.log('4. timers:', JSON.stringify(await sql(`select jobname, schedule, active from cron.job`)))
