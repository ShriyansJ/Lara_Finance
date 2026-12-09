/**
 * Lists the UK banks your TrueLayer client can connect, and checks each bank
 * Lara supports (OPEN_BANKING_BANKS) specifically.
 *
 *   npm run bank:list
 *
 * Reads .env.sandbox (git-ignored):
 *   TRUELAYER_CLIENT_ID=<client id>      (sandbox ids start with "sandbox-")
 *   (the client secret is NOT needed for this check)
 *   TRUELAYER_ENV=sandbox                (or live)
 *
 * Read-only: it only calls TrueLayer's public providers list. Nothing is
 * connected or changed.
 */
import { existsSync, readFileSync } from 'node:fs'
import { listTrueLayerBanks, pickProvider } from '../server/providers/truelayer'
import { ProviderError } from '../server/providers/types'
import { OPEN_BANKING_BANKS } from '../src/domain/types'

const fileEnv: Record<string, string> = {}
if (existsSync('.env.sandbox')) {
  for (const line of readFileSync('.env.sandbox', 'utf8').split(/\r?\n/)) {
    const m = /^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/.exec(line)
    if (m) fileEnv[m[1]] = m[2].replace(/^["']|["']$/g, '')
  }
}
const env = (k: string) => process.env[k] ?? fileEnv[k]

async function main() {
  const clientId = env('TRUELAYER_CLIENT_ID')
  if (!clientId) {
    console.log('Add TRUELAYER_CLIENT_ID to .env.sandbox first (see docs/BANK-CONNECTIONS.md).')
    process.exit(1)
  }
  const tl = { environment: (env('TRUELAYER_ENV') === 'live' ? 'live' : 'sandbox') as 'live' | 'sandbox' }
  const banks = await listTrueLayerBanks(clientId, tl.environment)
  console.log(`\nTrueLayer (${tl.environment}) offers ${banks.length} UK providers for this client.\n`)
  for (const bank of OPEN_BANKING_BANKS) {
    const p = pickProvider(bank, banks)
    if (p) console.log(`  ✓ ${bank.padEnd(10)} available as "${p.display_name}" (${p.provider_id})`)
    else {
      const similar = banks.filter((b) => b.display_name.toLowerCase().includes(bank)).map((b) => b.display_name)
      console.log(`  ✗ ${bank.padEnd(10)} not available${similar.length ? ` (similar names: ${similar.join(', ')})` : ''} → use statement import`)
    }
  }
  if (tl.environment === 'sandbox') console.log('\nSandbox only connects to TrueLayer\'s Mock Bank (log in with john / doe). Real banks need TRUELAYER_ENV=live.')
  console.log('\nAll providers:', banks.map((b) => `${b.display_name} [${b.provider_id}]`).sort().join(', '))
}

main().catch((e) => {
  if (e instanceof ProviderError) {
    console.error(`✗ ${e.message}${e.status === 401 || e.status === 403 ? ' — check the client id and TRUELAYER_ENV (live/sandbox).' : ''}`)
  } else console.error('✗', e instanceof Error ? e.message : e)
  process.exit(1)
})
