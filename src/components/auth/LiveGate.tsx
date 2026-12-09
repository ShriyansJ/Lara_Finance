import { useEffect, useState, type ReactNode } from 'react'
import { AlertTriangle, HardDrive, Loader2, Lock, RefreshCw, Settings } from 'lucide-react'
import { toast } from 'sonner'
import { useFinance } from '@/store/financeStore'
import { hasSignedInBefore, reload, signIn, signUp, switchToLiveMode, switchToLocalMode } from '@/data/liveSession'
import { accountRequired, getBackendConfig } from '@/data/backendConfig'
import { photoPosition, useLaraPhoto } from '@/lib/laraPhotos'
import { useAppName, wordmarkSize } from '@/lib/appName'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { CloudSetupForm } from './CloudSetupForm'
import { AppLock } from './AppLock'
import { markFreshSignIn } from '@/lib/appLock'

/**
 * Shows sign-in / create-account / loading / error screens until your data is
 * ready. When a cloud project is configured (the normal case), an account is
 * required: nothing in the app is reachable until you are signed in. Only a
 * build with no cloud project at all runs in "this computer only" mode.
 */
export function LiveGate({ children }: { children: ReactNode }) {
  const mode = useFinance((s) => s.mode)
  const status = useFinance((s) => s.liveStatus)
  const error = useFinance((s) => s.liveError)
  const required = accountRequired()

  // Anyone still in "this computer only" mode is moved to the cloud sign-in.
  // Anything they had added on this device is set aside and moved into their
  // account after they sign up / sign in (see switchToLiveMode).
  useEffect(() => {
    if (required && mode === 'local') void switchToLiveMode()
  }, [required, mode])

  if (mode === 'live' ? status === 'ready' : !required) return <AppLock>{children}</AppLock>

  return (
    // Always the dark Lara look, whatever the app theme is.
    <div className="dark flex min-h-dvh flex-col bg-background text-foreground md:grid md:grid-cols-2">
      <LaraHero />
      <div className="relative z-10 flex flex-1 flex-col items-center px-5 pt-3 pb-[calc(24px+env(safe-area-inset-bottom))] md:justify-center md:px-10 md:py-10">
        <div className="w-full max-w-[400px]">
          {mode !== 'live' || status === 'loading' || status === 'off' ? (
            <div className="flex flex-col items-center gap-3 p-8 text-center">
              <Loader2 className="size-6 animate-spin text-primary" />
              <p className="text-sm text-muted-foreground">Loading your data securely…</p>
            </div>
          ) : status === 'error' ? (
            <ErrorPanel message={error} />
          ) : (
            <SignInPanel />
          )}
        </div>
      </div>
    </div>
  )
}

/** Big Lara photo with the wordmark: on top on phones, the left half on wider screens. */
function LaraHero() {
  const photo = useLaraPhoto()
  const name = useAppName()
  return (
    // On iPhones the photo starts below the clock / Dynamic Island so her face isn't hidden behind it.
    <div className="relative h-[calc(min(46dvh,380px)+var(--app-top))] shrink-0 overflow-hidden md:sticky md:top-0 md:h-dvh">
      <img
        src={photo.src}
        alt=""
        style={{ objectPosition: photoPosition(photo) }}
        className="absolute inset-x-0 top-(--app-top) bottom-0 h-[calc(100%-var(--app-top))] w-full object-cover md:top-0 md:h-full"
        draggable={false}
      />
      <div aria-hidden className="lara-hero-fade absolute inset-0" />
      <div aria-hidden className="lara-hero-glow absolute -inset-x-10 -bottom-32 h-56 md:hidden" />
      <div className="absolute inset-x-6 bottom-3 md:inset-x-10 md:bottom-10">
        <h1 className={cn('lara-wordmark leading-none font-extrabold tracking-[-0.04em] break-words', wordmarkSize(name))}>{name}</h1>
        <p className="mt-1.5 text-[13.5px] text-[#e9dcdd] md:text-base">Your money, kept beautifully.</p>
      </div>
    </div>
  )
}

function ErrorPanel({ message }: { message: string | null }) {
  const [showSetup, setShowSetup] = useState(!getBackendConfig())
  return (
    <div className="surface flex flex-col gap-4 p-6">
      <div className="flex gap-3">
        <AlertTriangle className="mt-0.5 size-5 shrink-0 text-warning" />
        <div>
          <p className="font-medium">Couldn't load your data</p>
          <p className="mt-1 text-sm text-muted-foreground">{message ?? 'Something went wrong.'}</p>
        </div>
      </div>
      {showSetup ? (
        <CloudSetupForm onSaved={() => window.location.reload()} />
      ) : (
        <div className="flex flex-wrap gap-2">
          <Button onClick={() => void reload()}>
            <RefreshCw /> Try again
          </Button>
          <Button variant="outline" onClick={() => setShowSetup(true)}>
            <Settings /> Change project
          </Button>
        </div>
      )}
      {!accountRequired() && (
        <button onClick={() => void switchToLocalMode()} className="inline-flex items-center gap-1.5 self-start text-xs text-muted-foreground hover:text-foreground">
          <HardDrive className="size-3.5" /> Use this computer only instead
        </button>
      )}
    </div>
  )
}

function SignInPanel() {
  // First time on this device → start on "Create account".
  const [tab, setTab] = useState<'signin' | 'signup'>(() => (hasSignedInBefore() ? 'signin' : 'signup'))
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [confirm, setConfirm] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')

  const submit = async (e: React.FormEvent) => {
    e.preventDefault()
    setError('')
    setNotice('')
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) return setError('Enter a valid email address')
    if (tab === 'signup') {
      if (password.length < 10) return setError('Use at least 10 characters for your password')
      if (password !== confirm) return setError("The passwords don't match")
    } else if (!password) return setError('Enter your password')
    setBusy(true)
    try {
      markFreshSignIn()
      if (tab === 'signin') {
        await signIn(email, password)
      } else {
        const ready = await signUp(email, password)
        if (ready) toast.success('Account created')
        else {
          setNotice('Account created. Check your inbox and click the confirmation link, then come back here and sign in.')
          setPassword('')
          setTab('signin')
          setConfirm('')
        }
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Something went wrong')
    } finally {
      setBusy(false)
    }
  }

  const field = 'h-11 rounded-[13px] bg-card'
  return (
    <div className="flex flex-col gap-3">
      <Tabs value={tab} onValueChange={(v) => (setTab(v as typeof tab), setError(''))}>
        <TabsList className="h-11 w-full rounded-[14px]">
          <TabsTrigger value="signin" className="flex-1">
            Sign in
          </TabsTrigger>
          <TabsTrigger value="signup" className="flex-1">
            Create account
          </TabsTrigger>
        </TabsList>
      </Tabs>
      <form onSubmit={submit} className="grid gap-2.5" noValidate>
        <Label htmlFor="email" className="sr-only">
          Email
        </Label>
        <Input id="email" type="email" autoComplete="email" placeholder="Email" className={field} value={email} onChange={(e) => setEmail(e.target.value)} />
        <Label htmlFor="password" className="sr-only">
          Password
        </Label>
        <Input
          id="password"
          type="password"
          autoComplete={tab === 'signin' ? 'current-password' : 'new-password'}
          placeholder="Password"
          className={field}
          value={password}
          onChange={(e) => setPassword(e.target.value)}
        />
        {tab === 'signup' && (
          <>
            <Label htmlFor="confirm" className="sr-only">
              Confirm password
            </Label>
            <Input id="confirm" type="password" autoComplete="new-password" placeholder="Confirm password" className={field} value={confirm} onChange={(e) => setConfirm(e.target.value)} />
            <p className="px-1 text-xs text-muted-foreground">At least 10 characters. Use a password you don't use anywhere else.</p>
          </>
        )}
        {error && <p className="text-sm text-destructive">{error}</p>}
        {notice && <p className="rounded-lg bg-primary/8 p-3 text-sm text-foreground">{notice}</p>}
        <Button type="submit" disabled={busy} className="btn-cherry mt-1 h-12 rounded-[14px] text-[15px] font-semibold">
          {busy && <Loader2 className="animate-spin" />}
          {tab === 'signin' ? 'Sign in' : 'Create account'}
        </Button>
      </form>
      <p className="mt-1 inline-flex items-center justify-center gap-1.5 text-center text-[11.5px] text-muted-foreground">
        <Lock className="size-3 shrink-0" /> Read-only bank access · never asks for your bank password
      </p>
      {!accountRequired() && (
        <button onClick={() => void switchToLocalMode()} className="inline-flex items-center justify-center gap-1.5 text-xs text-muted-foreground hover:text-foreground">
          <HardDrive className="size-3.5" /> Use this computer only (no cloud)
        </button>
      )}
    </div>
  )
}
