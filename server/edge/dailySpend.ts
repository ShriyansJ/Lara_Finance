// Supabase Edge Function entry: /functions/v1/daily-spend (called by the database's scheduled job)
import { buildHandlerConfig } from '../bootstrap'
import { createDailySpendHandler } from '../dailySpend'

declare const Deno: { env: { get(name: string): string | undefined }; serve(h: (req: Request) => Response | Promise<Response>): void }

let handler: ((req: Request) => Promise<Response>) | null = null

Deno.serve(async (req) => {
  try {
    if (!handler) {
      const cfg = await buildHandlerConfig((k) => Deno.env.get(k))
      handler = createDailySpendHandler({ cronSecret: cfg.cronSecret, daily: cfg.push ? { sync: cfg.sync, push: cfg.push.repo, send: cfg.push.send } : null })
    }
    return await handler(req)
  } catch {
    return new Response(JSON.stringify({ error: 'server_error' }), { status: 500, headers: { 'Content-Type': 'application/json' } })
  }
})
