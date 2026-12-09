/**
 * End-to-end bank connection test against a REAL provider sandbox.
 *
 *   npm run bank:sandbox            (reads .env.sandbox)
 *
 * Runs the production sync engine with an in-memory store (no Supabase needed):
 *   1. builds a consent link and opens it in your browser
 *   2. you log in to the provider's TEST bank (TrueLayer Mock Bank: john / doe)
 *   3. the provider redirects to http://localhost:3000/callback
 *   4. tokens are exchanged and encrypted, accounts + transactions fetched,
 *      de-duplicated, categorised and summarised
 *   5. a second sync proves nothing is duplicated
 *
 * .env.sandbox (never commit it):
 *   TRUELAYER_CLIENT_ID=sandbox-…
 *   TRUELAYER_CLIENT_SECRET=…
 *   TRUELAYER_ENV=sandbox
 * Register http://localhost:3000/callback as an allowed redirect URI in the TrueLayer Console.
 */
import { createServer } from 'node:http'
import { readFileSync, existsSync } from 'node:fs'
import { exec } from 'node:child_process'
import { generateKeyBase64, importTokenKey } from '../server/crypto'
import { makeProvider } from '../server/bootstrap'
import { MemoryRepository } from '../server/memoryRepository'
import { completeConnection, connectBank, syncConnection, type SyncDeps } from '../server/sync'
import { callbackPage } from '../server/handlers'
import { formatMoney } from '../src/lib/money'
import type { BankId } from '../src/domain/types'

const envFile = '.env.sandbox'
const fileEnv: Record<string, string> = {}
if (existsSync(envFile)) {
  for (const line of readFileSync(envFile, 'utf8').split(/\r?\n/)) {
    const m = /^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/.exec(line)
    if (m) fileEnv[m[1]] = m[2].replace(/^["']|["']$/g, '')
  }
}
const env = (k: string) => process.env[k] ?? fileEnv[k]
const providerName = 'truelayer' as const
const bank = (process.argv[2] ?? 'monzo') as BankId
const PORT = 3000
const redirectUri = `http://localhost:${PORT}/callback`

async function main() {
  const provider = makeProvider(env)
  console.log(`\n▶ ${providerName} (${provider.environment}) — connecting "${bank}"`)
  if (provider.environment !== 'sandbox') console.log('⚠  This is a LIVE provider: you will be connecting a real bank account.')

  const repo = new MemoryRepository()
  const deps: SyncDeps = { repo, providerFor: () => provider, tokenKey: await importTokenKey(generateKeyBase64()) }
  const { url } = await connectBank(deps, { userId: 'local-user', bank, provider: providerName, redirectUri })

  const server = createServer(async (req, res) => {
    const u = new URL(req.url ?? '/', `http://localhost:${PORT}`)
    if (u.pathname !== '/callback') return void res.writeHead(404).end()
    const send = async (r: Response) => {
      res.writeHead(r.status, { 'Content-Type': 'text/html; charset=utf-8' })
      res.end(await r.text())
    }
    if (u.searchParams.get('error')) {
      await send(callbackPage('Cancelled', `The provider returned: ${u.searchParams.get('error')}`, false))
      console.log('✗ Consent was cancelled or failed:', u.searchParams.get('error'))
      server.close()
      return
    }
    try {
      const { connectionId, sync } = await completeConnection(deps, { code: u.searchParams.get('code') ?? '', state: u.searchParams.get('state') ?? '', redirectUri })
      await send(callbackPage('Sandbox connected', 'Check the terminal for the results. You can close this window.', true))
      report(repo, sync)
      const again = await syncConnection(deps, connectionId, 'manual')
      console.log(`\n▶ Second sync: ${again.status} — ${again.inserted} new, ${again.updated} updated (expect 0 new: de-duplication works)`)
      const secrets = repo.secrets.get(connectionId)!
      console.log(`▶ Tokens stored encrypted: ${secrets.encryptedAccessToken.slice(0, 18)}… (${secrets.encryptedAccessToken.length} chars)`)
    } catch (e) {
      await send(callbackPage('Failed', e instanceof Error ? e.message : 'Unknown error', false))
      console.error('✗', e instanceof Error ? `${e.name}: ${e.message}` : e)
    } finally {
      server.close()
    }
  })
  server.listen(PORT, () => {
    console.log(`\nOpen this link to approve access (opening your browser now):\n${url}\n`)
    if (provider.environment === 'sandbox') console.log('Choose "Mock Bank" and log in with  john / doe\n')
    exec(`start "" "${url}"`)
  })
}

function report(repo: MemoryRepository, sync: { status: string; inserted: number; updated: number; error: string | null }) {
  console.log(`\n✓ First sync: ${sync.status}${sync.error ? ` (${sync.error})` : ''} — ${sync.inserted} transactions imported`)
  for (const a of repo.accounts.values()) {
    const txs = [...repo.transactions.values()].filter((t) => t.accountId === a.id)
    const pending = txs.filter((t) => t.status === 'pending').length
    console.log(`  • ${a.name} (${a.currency}${a.mask ? ` ··${a.mask}` : ''}) balance ${formatMoney(a.balanceMinor, a.currency)} — ${txs.length} transactions, ${pending} pending`)
  }
  const byCat = new Map<string, number>()
  const review = [...repo.transactions.values()].filter((t) => t.needsReview).length
  for (const t of repo.transactions.values()) byCat.set(t.categoryId, (byCat.get(t.categoryId) ?? 0) + 1)
  console.log(`  categories: ${[...byCat.entries()].sort((a, b) => b[1] - a[1]).map(([c, n]) => `${c} ${n}`).join(', ')}`)
  console.log(`  flagged for review: ${review}`)
}

main().catch((e) => {
  console.error('✗', e instanceof Error ? e.message : e)
  process.exit(1)
})
