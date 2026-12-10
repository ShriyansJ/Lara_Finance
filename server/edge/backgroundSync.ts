// Supabase Edge Function entry: /functions/v1/background-sync (called by the database's scheduled job)
import { buildHandlerConfig } from '../bootstrap'
import { createBackgroundSyncHandler } from '../handlers'

declare const Deno: { env: { get(name: string): string | undefined }; serve(h: (req: Request) => Response | Promise<Response>): void }

let handler: ((req: Request) => Promise<Response>) | null = null

Deno.serve(async (req) => {
  try {
    handler ??= createBackgroundSyncHandler(await buildHandlerConfig((k) => Deno.env.get(k)))
    return await handler(req)
  } catch {
    return new Response(JSON.stringify({ error: 'server_error' }), { status: 500, headers: { 'Content-Type': 'application/json' } })
  }
})
