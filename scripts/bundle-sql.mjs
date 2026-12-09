// Combines every migration into supabase/setup.sql — one file you can paste
// into the Supabase SQL Editor. Run with: npm run db:bundle
import { readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

const dir = join(import.meta.dirname, '..', 'supabase', 'migrations')
const files = readdirSync(dir).filter((f) => f.endsWith('.sql')).sort()
const header = `-- Lara database setup — GENERATED FILE, do not edit by hand.
-- Paste this whole file into Supabase → SQL Editor → New query, then click Run.
-- Source: supabase/migrations/ (${files.length} migration${files.length === 1 ? '' : 's'})
-- Safe to run once on a NEW project. Re-running on an existing database will fail on "already exists".\n\n`
const body = files.map((f) => `-- >>> ${f}\n${readFileSync(join(dir, f), 'utf8').trim()}\n`).join('\n')
writeFileSync(join(dir, '..', 'setup.sql'), header + body)
console.log(`Wrote supabase/setup.sql from ${files.length} migration(s)`)
