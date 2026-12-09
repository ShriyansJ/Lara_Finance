// Supabase Edge Function entry: /functions/v1/bank-callback (public — the bank redirects here)
import { buildHandlerConfig } from '../bootstrap'
import { callbackPage, createCallbackHandler } from '../handlers'

declare const Deno: { env: { get(name: string): string | undefined }; serve(h: (req: Request) => Response | Promise<Response>): void }

let handler: ((req: Request) => Promise<Response>) | null = null

Deno.serve(async (req) => {
  try {
    handler ??= createCallbackHandler(await buildHandlerConfig((k) => Deno.env.get(k)))
    return await handler(req)
  } catch {
    return callbackPage('Not available', 'Bank connections are not configured on the server yet.', false)
  }
})
