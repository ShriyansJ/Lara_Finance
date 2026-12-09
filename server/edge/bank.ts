// Supabase Edge Function entry: /functions/v1/bank  (bundled by `npm run functions:build`)
import { buildHandlerConfig } from '../bootstrap'
import { createBankHandler } from '../handlers'

declare const Deno: { env: { get(name: string): string | undefined }; serve(h: (req: Request) => Response | Promise<Response>): void }

let handler: ((req: Request) => Promise<Response>) | null = null

Deno.serve(async (req) => {
  try {
    handler ??= createBankHandler(await buildHandlerConfig((k) => Deno.env.get(k)))
    return await handler(req)
  } catch {
    // Configuration problems: report without details (no secrets in responses or logs).
    return new Response(JSON.stringify({ error: 'not_configured', message: 'Bank connections are not configured on the server yet.' }), {
      status: 503,
      headers: { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*' },
    })
  }
})
