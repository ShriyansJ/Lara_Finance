import { useState } from 'react'
import { CheckCircle2, Loader2 } from 'lucide-react'
import { clearBackendConfig, getBackendConfig, saveBackendConfig, validateBackendConfig } from '@/data/backendConfig'
import { testBackend } from '@/data/liveSession'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'

/** Enter (and verify) the Supabase project URL + public anon key. */
export function CloudSetupForm({ onSaved }: { onSaved?: () => void }) {
  const existing = getBackendConfig()
  const [url, setUrl] = useState(existing?.url ?? '')
  const [key, setKey] = useState(existing?.source === 'settings' ? existing.anonKey : '')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [ok, setOk] = useState(false)

  if (existing?.source === 'env') {
    return <p className="text-sm text-muted-foreground">This build is configured for {new URL(existing.url).hostname} via environment variables.</p>
  }

  const save = async (e: React.FormEvent) => {
    e.preventDefault()
    setOk(false)
    const problem = validateBackendConfig(url, key)
    if (problem) return setError(problem)
    setBusy(true)
    setError('')
    try {
      const previous = getBackendConfig()
      saveBackendConfig(url, key)
      const failure = await testBackend()
      if (failure) {
        // Don't keep a project we couldn't verify.
        if (previous?.source === 'settings') saveBackendConfig(previous.url, previous.anonKey)
        else clearBackendConfig()
        setError(failure)
        return
      }
      setOk(true)
      onSaved?.()
    } finally {
      setBusy(false)
    }
  }

  return (
    <form onSubmit={save} className="grid gap-3" noValidate>
      <div className="grid gap-1.5">
        <Label htmlFor="sb-url">Project URL</Label>
        <Input id="sb-url" placeholder="https://abcdefghijkl.supabase.co" value={url} onChange={(e) => setUrl(e.target.value)} spellCheck={false} />
      </div>
      <div className="grid gap-1.5">
        <Label htmlFor="sb-key">Publishable (anon) key</Label>
        <Input id="sb-key" placeholder="sb_publishable_… or eyJhbGciOi…" value={key} onChange={(e) => setKey(e.target.value)} spellCheck={false} autoComplete="off" />
        <p className="text-xs text-muted-foreground">
          Found in Supabase → Project Settings → API Keys. This key is designed to be public; never paste the secret / service_role key here.
        </p>
      </div>
      {error && <p className="text-sm text-destructive">{error}</p>}
      {ok && (
        <p className="flex items-center gap-1.5 text-sm text-positive">
          <CheckCircle2 className="size-4" /> Connected — the database is set up correctly.
        </p>
      )}
      <Button type="submit" disabled={busy} className="justify-self-start">
        {busy && <Loader2 className="animate-spin" />} Save & test connection
      </Button>
    </form>
  )
}
