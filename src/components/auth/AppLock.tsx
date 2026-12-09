import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import { KeyRound, Loader2, LogOut, ScanFace } from 'lucide-react'
import { useFinance } from '@/store/financeStore'
import { flushSaves, signIn, signOut } from '@/data/liveSession'
import { consumeFreshSignIn, getLockConfig, unlockMethodName, verifyWithDevice, type AppLockConfig } from '@/lib/appLock'
import { faceZoomStyle, photoPosition, useLaraPhoto } from '@/lib/laraPhotos'
import { useAppName } from '@/lib/appName'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'

/**
 * Covers the app with a Face ID lock screen when the lock is turned on for
 * this account on this device: when Lara opens, and when it comes back after
 * being in the background for longer than the chosen delay.
 */
export function AppLock({ children }: { children: ReactNode }) {
  const owner = useFinance((s) => s.userEmail)
  // Locked on open, unless you've just signed in with your password.
  const [locked, setLocked] = useState(() => !!getLockConfig(owner) && !consumeFreshSignIn())
  const hiddenAt = useRef<number | null>(null)

  useEffect(() => {
    const onVisibility = () => {
      if (document.visibilityState === 'hidden') {
        hiddenAt.current = Date.now()
        return
      }
      const config = getLockConfig(owner)
      const away = hiddenAt.current === null ? 0 : (Date.now() - hiddenAt.current) / 1000
      hiddenAt.current = null
      if (config && away >= config.lockAfter) setLocked(true)
    }
    document.addEventListener('visibilitychange', onVisibility)
    return () => document.removeEventListener('visibilitychange', onVisibility)
  }, [owner])

  const config = getLockConfig(owner)
  if (!locked || !config) return <>{children}</>
  return <LockScreen config={config} owner={owner} onUnlock={() => setLocked(false)} />
}

function LockScreen({ config, owner, onUnlock }: { config: AppLockConfig; owner: string | null; onUnlock: () => void }) {
  const method = unlockMethodName()
  const photo = useLaraPhoto()
  const appName = useAppName()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [usePassword, setUsePassword] = useState(false)
  const [password, setPassword] = useState('')
  const tried = useRef(false)

  const unlock = useCallback(
    async (automatic = false) => {
      setBusy(true)
      setError('')
      try {
        await verifyWithDevice(config)
        onUnlock()
      } catch (e) {
        const err = e as { message?: string; cancelled?: boolean }
        // An automatic prompt can be refused until you tap: just show the button.
        if (!automatic && !err.cancelled) setError(err.message ?? `${method} didn't work`)
        if (!automatic && err.cancelled) setError(`${method} was cancelled. Tap to try again, or use your password.`)
      } finally {
        setBusy(false)
      }
    },
    [config, method, onUnlock],
  )

  // Ask for Face ID straight away when the lock screen appears (if the device allows it without a tap).
  useEffect(() => {
    if (tried.current || document.visibilityState !== 'visible') return
    tried.current = true
    void unlock(true)
  }, [unlock])

  const unlockWithPassword = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!owner || !password) return
    setBusy(true)
    setError('')
    try {
      await signIn(owner, password)
      setPassword('')
      onUnlock()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'That password is not right')
    } finally {
      setBusy(false)
    }
  }

  return (
    // Always the dark Lara look, whatever the app theme is.
    <div className="dark relative flex min-h-dvh flex-col overflow-hidden bg-background text-foreground">
      <div aria-hidden className="pointer-events-none absolute inset-0">
        <img src={photo.src} alt="" style={{ objectPosition: photoPosition(photo) }} className="absolute -inset-10 size-[calc(100%+5rem)] scale-110 object-cover opacity-40 blur-[34px] saturate-[1.3]" />
        <div className="absolute inset-0 bg-[linear-gradient(180deg,rgb(12_10_10/0.25),rgb(12_10_10/0.7)_55%,var(--background))]" />
      </div>

      <div className="relative mx-auto flex w-full max-w-[360px] flex-1 flex-col items-center px-6 pt-[calc(15dvh+var(--app-top))] pb-[calc(28px+env(safe-area-inset-bottom))] text-center md:flex-none md:my-auto md:py-10">
        <div className="lara-ring size-[132px] rounded-full p-1" data-busy={busy}>
          {/* Zoomed in on her face rather than the whole photo */}
          <div className="size-full overflow-hidden rounded-full border-[3px] border-background">
            <img src={photo.src} alt="" style={faceZoomStyle(photo, 1.55)} className="size-full object-cover" draggable={false} />
          </div>
        </div>
        <p className="mt-6 text-[25px] font-bold tracking-tight">Welcome back</p>
        <p className="mt-1.5 text-sm text-[#cfc2c4]">{appName} is locked to keep your money private.</p>
        {owner && <p className="mt-1 text-xs text-muted-foreground">{owner}</p>}

        {!usePassword && (
          <button
            type="button"
            onClick={() => void unlock()}
            disabled={busy}
            aria-hidden
            tabIndex={-1}
            className="mt-8 grid size-16 place-items-center rounded-[20px] border border-white/10 bg-white/6 text-[#ff8fa1] transition-colors hover:bg-white/10"
          >
            <ScanFace className="size-8" strokeWidth={1.6} />
          </button>
        )}

        <div className="min-h-8 flex-1 md:hidden" />

        <div className="mt-8 flex w-full flex-col items-center gap-3">
          {usePassword && owner ? (
            <form onSubmit={unlockWithPassword} className="grid w-full gap-2.5 text-left" noValidate>
              <Label htmlFor="lock-password" className="sr-only">
                Account password
              </Label>
              <Input
                id="lock-password"
                type="password"
                autoComplete="current-password"
                autoFocus
                placeholder="Account password"
                className="h-11 rounded-[13px] bg-card"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
              />
              <Button type="submit" disabled={busy || !password} className="btn-cherry h-12 rounded-[14px] text-[15px] font-semibold">
                {busy && <Loader2 className="animate-spin" />} Unlock
              </Button>
              <button type="button" onClick={() => (setUsePassword(false), setError(''))} className="mt-1 inline-flex items-center justify-center gap-1.5 text-[13.5px] font-semibold text-[#ff8fa1]">
                <ScanFace className="size-4" /> Use {method} instead
              </button>
            </form>
          ) : (
            <>
              <Button onClick={() => void unlock()} disabled={busy} className="btn-cherry h-12 w-full rounded-[14px] text-[15px] font-semibold">
                {busy ? <Loader2 className="animate-spin" /> : <ScanFace />} Unlock with {method}
              </Button>
              {owner && (
                <button type="button" onClick={() => (setUsePassword(true), setError(''))} className="inline-flex items-center gap-1.5 text-[13.5px] font-semibold text-[#ff8fa1]">
                  <KeyRound className="size-4" /> Use password instead
                </button>
              )}
            </>
          )}

          {error && (
            <p role="alert" className="text-sm text-destructive">
              {error}
            </p>
          )}

          {owner && (
            <button
              onClick={async () => {
                await flushSaves()
                await signOut()
              }}
              className="inline-flex items-center gap-1.5 text-xs text-muted-foreground hover:text-foreground"
            >
              <LogOut className="size-3.5" /> Sign out
            </button>
          )}
        </div>
      </div>
    </div>
  )
}
