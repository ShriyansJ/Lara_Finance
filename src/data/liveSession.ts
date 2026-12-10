/**
 * Live (cloud) mode: authentication, loading and automatic saving.
 *
 * How saving works: whenever the store changes in live mode we compute a
 * ChangeSet (see changeSet.ts) and apply it to Supabase in a serial queue.
 * If a save fails we tell you and reload from the server, so what you see
 * never silently drifts from what is stored.
 */
import { toast } from 'sonner'
import { FunctionsHttpError, type Session } from '@supabase/supabase-js'
import { DEFAULT_CATEGORIES } from '@/domain/categories'
import { DEFAULT_SETTINGS, isApplyingTracking, liveBank, useFinance, type FinanceStore } from '@/store/financeStore'
import { bankApi } from './bankApi'
import { openExternal } from '@/lib/openExternal'
import { disableLock } from '@/lib/appLock'
import { disableDailySpend, refreshDailySpend } from '@/lib/dailySpend'
import { connectionsDueForAutoSync } from '@/lib/autoSync'
import { clearOfflineSnapshot, isNetworkError, loadOfflineSnapshot, saveOfflineSnapshot, type OfflineSnapshot } from '@/lib/offlineCache'
import type { ConnectableBank } from '@/domain/types'
import { computeChanges, reuseUnchanged, type SyncableState } from './changeSet'
import { applyChanges, deleteAllFinancialData, isEmptyChangeSet, loadSnapshot } from './supabaseRepository'
import { friendlyError, getSupabase, requireSupabase } from './supabaseClient'
import { getBackendConfig } from './backendConfig'

let userId: string | null = null
/** While true, store updates come from the server and must not be written back. */
let applyingRemote = false
let queue: Promise<void> = Promise.resolve()
let started = false
let authSubscription: { unsubscribe: () => void } | null = null
/** True while the user is approving a bank connection in their browser. */
let pendingConsent = false
/** True while an automatic background bank refresh is running. */
let autoSyncing = false
let readOnlyToastAt = 0
/** The first load after opening (signing in is announced twice: by the saved login and by an event). */
let opening: { user: string; done: Promise<void> } | null = null
/** Loads are numbered so a slow, older answer never replaces a newer one. */
let loadStarted = 0
let loadShown = 0
/** Counts edits, so a load that was already under way doesn't undo one. */
let edits = 0

function syncableNow(): SyncableState {
  const s = useFinance.getState()
  return {
    connections: s.connections,
    accounts: s.accounts,
    categories: s.categories,
    rules: s.rules,
    importBatches: s.importBatches,
    transactions: s.transactions,
    budgets: s.budgets,
    subscriptionOverrides: s.subscriptionOverrides,
    settings: s.settings,
  }
}

/** Keep a copy of what's on screen for when there's no signal (only real, fully-loaded cloud data). */
function cacheForOffline() {
  const s = useFinance.getState()
  if (s.mode !== 'live' || s.liveStatus !== 'ready' || s.offlineSince || s.catchingUp || !userId) return
  void saveOfflineSnapshot({ userId, email: s.userEmail, savedAt: new Date().toISOString(), data: syncableNow() })
}

/** Show the copy saved on this device, read-only, because the cloud can't be reached. */
function showOffline(snap: OfflineSnapshot) {
  userId = snap.userId
  setRemote({ ...snap.data, userEmail: snap.email, liveStatus: 'ready', liveError: null, offlineSince: snap.savedAt, catchingUp: false })
}

/**
 * Opening Lara: show this device's saved copy straight away, instead of a spinner,
 * while the latest data loads. Only for the person whose login is saved here, and
 * still behind the Face ID lock. A login that turns out to be no longer valid ends
 * on the sign-in screen as usual.
 */
async function showSavedCopy(forUser: string | null) {
  if (!forUser || readJson(PENDING_KEY)) return
  const saved = await loadOfflineSnapshot()
  const s = useFinance.getState()
  if (!saved || saved.userId !== forUser || s.mode !== 'live' || s.liveStatus === 'ready' || s.liveStatus === 'signed_out' || loadShown) return
  userId = forUser
  setRemote({ ...saved.data, userEmail: saved.email, liveStatus: 'ready', liveError: null, offlineSince: null, catchingUp: true })
}

/** Who is signed in according to the login saved on this device (not checked with the server yet). */
function savedLoginUser(): string | null {
  const id = readJson<{ user?: { id?: unknown } }>(AUTH_STORAGE_KEY)?.user?.id
  return typeof id === 'string' ? id : null
}

/**
 * Can we reach the cloud at all right now? A plain request with a short timeout —
 * not through the Supabase client, whose requests wait while it retries refreshing
 * the login (which can take ~30s with no signal).
 */
async function cloudReachable(timeoutMs = 3000): Promise<boolean> {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return false
  const config = getBackendConfig()
  if (!config) return false
  const ctrl = new AbortController()
  const timer = setTimeout(() => ctrl.abort(), timeoutMs)
  try {
    await fetch(`${config.url}/auth/v1/health`, { headers: { apikey: config.anonKey }, signal: ctrl.signal, cache: 'no-store' })
    return true
  } catch {
    return false
  } finally {
    clearTimeout(timer)
  }
}

/** How long to wait for the cloud before showing the copy saved on this device. */
const OFFLINE_AFTER_MS = 2500
const sleep = (ms: number) => new Promise<'timeout'>((r) => setTimeout(() => r('timeout'), ms))

/** If loading is slow because there's no signal, show the saved copy instead of a spinner. */
async function showOfflineIfUnreachable(forUser: string | null) {
  const upToDate = () => useFinance.getState().liveStatus === 'ready' && !useFinance.getState().catchingUp
  if (upToDate()) return
  const saved = await loadOfflineSnapshot()
  if (!saved || (forUser && saved.userId !== forUser)) return
  if (await cloudReachable()) return
  if (!upToDate()) showOffline(saved)
}

/** Start connecting a bank: get a consent link from the server and open it in the browser. */
export async function startBankConnection(bank: ConnectableBank) {
  const { url } = await bankApi.connect(bank)
  pendingConsent = true
  await openExternal(url)
}

function setRemote(patch: Partial<FinanceStore>) {
  applyingRemote = true
  try {
    useFinance.setState(patch)
  } finally {
    applyingRemote = false
  }
}

function enqueue(task: () => Promise<void>) {
  useFinance.setState((s) => ({ saving: s.saving + 1 }))
  queue = queue
    .then(task)
    .catch(async (err) => {
      toast.error("Couldn't save your last change", { description: `${friendlyError(err)} Reloading your data from the cloud.` })
      await reload({ waitForSaves: false })
    })
    .finally(() => useFinance.setState((s) => ({ saving: Math.max(0, s.saving - 1) })))
}

/** Watch the store and persist every change made in live mode. */
function startChangeWatcher() {
  useFinance.subscribe((next, prev) => {
    if (applyingRemote || next.mode !== 'live' || next.liveStatus !== 'ready' || prev.liveStatus !== 'ready' || !userId) return
    const uid = userId

    // A saved copy is read-only: undo the edit rather than lose it silently later,
    // or overwrite something newer in the cloud.
    if (next.offlineSince || next.catchingUp) {
      if (isApplyingTracking()) return // recalculated balances: fine to show, never saved from here
      const changes = computeChanges(prev, next)
      if (isEmptyChangeSet(changes)) return
      setRemote({
        accounts: prev.accounts,
        categories: prev.categories,
        rules: prev.rules,
        importBatches: prev.importBatches,
        transactions: prev.transactions,
        budgets: prev.budgets,
        subscriptionOverrides: prev.subscriptionOverrides,
        settings: prev.settings,
        connections: prev.connections,
      })
      if (Date.now() - readOnlyToastAt > 4000) {
        readOnlyToastAt = Date.now()
        if (next.offlineSince) toast("You're offline", { description: "Changes can't be saved until you're back online." })
        else toast('One moment', { description: 'Still getting your latest data. Try that again in a second.' })
      }
      return
    }

    // "Delete all my data" is done with one server-side call instead of thousands of row deletes.
    if (prev.transactions.length > 0 && next.transactions.length === 0 && next.accounts.length === 0 && prev.accounts.length > 0) {
      const db = requireSupabase()
      edits++
      enqueue(async () => {
        await deleteAllFinancialData(db)
      })
      return
    }

    const changes = computeChanges(prev, next)
    if (isEmptyChangeSet(changes)) return
    const db = requireSupabase()
    edits++
    enqueue(() => applyChanges(db, uid, changes))
  })
}

async function onSession(session: Session | null) {
  if (useFinance.getState().mode !== 'live') return
  if (!session) {
    // No signal (e.g. the login couldn't be refreshed offline): show the copy saved on this device.
    // A real sign-out deletes that copy first, so this never shows data after signing out.
    const saved = await loadOfflineSnapshot()
    if (saved && !(await cloudReachable())) {
      showOffline(saved)
      return
    }
    userId = null
    setRemote({
      liveStatus: 'signed_out',
      userEmail: null,
      connections: [],
      accounts: [],
      importBatches: [],
      transactions: [],
      rules: [],
      budgets: [],
      subscriptionOverrides: [],
      categories: DEFAULT_CATEGORIES,
      offlineSince: null,
      catchingUp: false,
    })
    loadShown = 0
    return
  }
  const user = session.user.id
  const s = useFinance.getState()
  if (userId === user && s.liveStatus === 'ready' && !s.offlineSince && !s.catchingUp) return
  if (opening?.user === user) return opening.done
  const done = openAccount(session)
  opening = { user, done }
  try {
    await done
  } finally {
    if (opening?.done === done) opening = null
  }
}

async function openAccount(session: Session) {
  // Someone else's copy can't be on screen (it belongs to the saved login), but never mix two accounts.
  if (userId && userId !== session.user.id) setRemote({ liveStatus: 'loading', catchingUp: false, offlineSince: null })
  userId = session.user.id
  try {
    localStorage.setItem(SIGNED_IN_BEFORE_KEY, '1')
  } catch {
    /* storage unavailable: only affects which tab the sign-in screen opens on */
  }
  useFinance.setState({ userEmail: session.user.email ?? null })
  await reload()
  void maybeAutoSync()
  void refreshDailySpend()
}

// ---------------------------------------------------------------------------
// Moving data from "this computer" into the cloud
// ---------------------------------------------------------------------------

const AUTH_STORAGE_KEY = 'ledgerlight.auth' // where supabaseClient.ts keeps the login
const PENDING_KEY = 'ledgerlight.pending-upload'
const SIGNED_IN_BEFORE_KEY = 'lara.signed-in-before'

/** Has anyone signed in to Lara on this device before? (Decides whether the sign-in screen opens on "Sign in" or "Create account".) */
export function hasSignedInBefore() {
  try {
    return localStorage.getItem(SIGNED_IN_BEFORE_KEY) === '1'
  } catch {
    return false
  }
}
const BACKUP_KEY = 'ledgerlight.local-backup'

type LocalSnapshot = Omit<SyncableState, 'connections'>

function readJson<T>(key: string): T | null {
  try {
    const raw = localStorage.getItem(key)
    return raw ? (JSON.parse(raw) as T) : null
  } catch {
    return null
  }
}

/** Is there a copy of data from this computer that wasn't merged into the cloud? */
export function hasLocalBackup() {
  return !!readJson<LocalSnapshot>(BACKUP_KEY)
}

export function discardLocalBackup() {
  localStorage.removeItem(BACKUP_KEY)
}

async function uploadSnapshot(local: LocalSnapshot, cloud: SyncableState) {
  const db = requireSupabase()
  if (!userId) throw new Error('Not signed in')
  // Everything from this computer counts as "new" compared with the cloud.
  const changes = computeChanges(cloud, {
    ...cloud,
    accounts: [...cloud.accounts, ...local.accounts.filter((a) => !cloud.accounts.some((c) => c.id === a.id))],
    importBatches: [...cloud.importBatches, ...local.importBatches.filter((b) => !cloud.importBatches.some((c) => c.id === b.id))],
    transactions: [...cloud.transactions, ...local.transactions.filter((t) => !cloud.transactions.some((c) => c.id === t.id))],
    categories: [...cloud.categories.filter((c) => !local.categories.some((l) => l.id === c.id)), ...local.categories],
    rules: [...cloud.rules.filter((r) => !local.rules.some((l) => l.merchantKey === r.merchantKey)), ...local.rules],
    budgets: [...cloud.budgets, ...local.budgets.filter((b) => !cloud.budgets.some((c) => c.categoryId === b.categoryId && c.period === b.period))],
    subscriptionOverrides: [
      ...cloud.subscriptionOverrides.filter((o) => !local.subscriptionOverrides.some((l) => l.merchantKey === o.merchantKey)),
      ...local.subscriptionOverrides,
    ],
  })
  await applyChanges(db, userId, changes)
  return local.transactions.length
}

/** After signing in: move what was on this computer into an empty cloud account. */
async function handlePendingUpload(cloud: SyncableState): Promise<boolean> {
  const pending = readJson<LocalSnapshot>(PENDING_KEY)
  if (!pending) return false
  localStorage.removeItem(PENDING_KEY)
  const cloudIsEmpty = cloud.accounts.length === 0 && cloud.transactions.length === 0
  if (!cloudIsEmpty) {
    // Never merge silently into an account that already has data — keep a copy instead.
    localStorage.setItem(BACKUP_KEY, JSON.stringify(pending))
    toast.warning('Your cloud account already has data', {
      description: 'The data from this computer was kept as a separate copy. Settings → Account & cloud lets you add it or delete it.',
      duration: 12_000,
    })
    return false
  }
  try {
    const n = await uploadSnapshot(pending, cloud)
    toast.success('Your data is now in the cloud', { description: `${n} transactions from this computer were moved to your account.` })
    return true
  } catch (err) {
    localStorage.setItem(BACKUP_KEY, JSON.stringify(pending))
    toast.error("Couldn't move your data to the cloud", { description: `${friendlyError(err)} A copy was kept on this computer.` })
    return false
  }
}

/** Settings action: add the kept copy from this computer to the cloud account anyway. */
export async function uploadLocalBackup() {
  const backup = readJson<LocalSnapshot>(BACKUP_KEY)
  if (!backup) return 0
  const s = useFinance.getState()
  const n = await uploadSnapshot(backup, s)
  localStorage.removeItem(BACKUP_KEY)
  await reload()
  return n
}

/** Everything from the cloud, taken at a moment when none of your edits were still on their way there. */
async function loadLatest(db: NonNullable<ReturnType<typeof getSupabase>>, waitForSaves: boolean) {
  for (let tries = 0; ; tries++) {
    if (waitForSaves) await queue
    const before = edits
    const snap = await loadSnapshot(db)
    // You changed something while this was loading: it may be missing here, so load again.
    if (before === edits || tries === 3) return snap
  }
}

/** Fetch everything for the signed-in user. Only what actually changed is replaced on screen. */
export async function reload({ waitForSaves = true } = {}) {
  const db = getSupabase()
  if (!db || !userId) return
  // Only the first load shows the loading screen. Refreshing data you can already see happens
  // in the background (swapping the app out would also re-trigger the Face ID lock).
  const initial = useFinance.getState().liveStatus !== 'ready'
  if (initial) useFinance.setState({ liveStatus: 'loading', liveError: null })
  const forUser = userId
  const number = ++loadStarted
  const slow = initial || useFinance.getState().catchingUp ? setTimeout(() => void showOfflineIfUnreachable(forUser), OFFLINE_AFTER_MS) : null
  if (initial) void showSavedCopy(forUser)
  try {
    const snap = await loadLatest(db, waitForSaves)
    if (userId !== forUser || number < loadShown) return // signed out, or a newer load got here first
    loadShown = number
    setRemote({
      ...reuseUnchanged(syncableNow(), {
        ...snap,
        categories: snap.categories.length ? snap.categories : DEFAULT_CATEGORIES,
        settings: snap.settings ?? useFinance.getState().settings ?? DEFAULT_SETTINGS,
      }),
      liveStatus: 'ready',
      liveError: null,
      offlineSince: null,
      catchingUp: false,
    })
    if (!useFinance.getState().bankServer) void refreshBankServerStatus()
    if (await handlePendingUpload(useFinance.getState())) {
      const fresh = await loadSnapshot(db)
      setRemote({ ...fresh, settings: fresh.settings ?? useFinance.getState().settings, liveStatus: 'ready' })
    }
    cacheForOffline()
  } catch (err) {
    if (userId !== forUser) return
    if (isNetworkError(err)) {
      const s = useFinance.getState()
      // Already showing data: keep it on screen and say it's offline.
      if (s.liveStatus === 'ready') {
        if (!s.offlineSince) {
          const saved = await loadOfflineSnapshot()
          setRemote({ offlineSince: saved?.userId === userId ? saved.savedAt : new Date().toISOString(), catchingUp: false })
        }
        return
      }
      const saved = await loadOfflineSnapshot()
      if (saved && saved.userId === userId) return showOffline(saved)
      setRemote({ liveStatus: 'error', liveError: "You're offline and there's no saved copy of your data on this device yet. Connect to the internet and try again." })
      return
    }
    setRemote({ liveStatus: 'error', liveError: friendlyError(err), catchingUp: false })
  } finally {
    if (slow) clearTimeout(slow)
  }
}

/** Try the cloud again after being offline. Returns true if we're back online. */
export async function retryOnline(): Promise<boolean> {
  if (!useFinance.getState().offlineSince) return true
  if (!(await cloudReachable())) return false
  await startLiveSession()
  return !useFinance.getState().offlineSince
}

/**
 * Refresh connected banks in the background when Lara is opened (or brought back)
 * and they haven't been refreshed for an hour. Quiet unless something new arrives.
 */
export async function maybeAutoSync(now = Date.now()) {
  const s = useFinance.getState()
  if (autoSyncing || s.mode !== 'live' || s.liveStatus !== 'ready' || s.offlineSince || s.catchingUp) return
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return
  if (Object.values(s.syncing).some(Boolean)) return
  const stale = connectionsDueForAutoSync(s.connections, now)
  if (!stale.length) return
  autoSyncing = true
  try {
    let added = 0
    for (const c of stale) {
      const r = await useFinance.getState().syncConnection(c.id, { refresh: false })
      added += r.inserted
    }
    await reload()
    if (added > 0) toast.success(`${added} new transaction${added === 1 ? '' : 's'}`, { description: 'Your banks were updated automatically.' })
  } finally {
    autoSyncing = false
  }
}

/** Bank actions in live mode go to the server, then we reload what it saved. */
function registerBankActions() {
  liveBank.sync = async (connectionId) => {
    await queue // make sure local edits are saved first
    try {
      const r = await bankApi.sync(connectionId)
      return {
        ok: r.status === 'success',
        inserted: r.inserted,
        updated: r.updated,
        unchanged: 0,
        message: r.status === 'success' ? (r.inserted + r.updated === 0 ? 'Up to date — no new transactions' : `${r.inserted} new, ${r.updated} updated`) : (r.error ?? 'Sync failed'),
      }
    } catch (e) {
      return { ok: false, inserted: 0, updated: 0, unchanged: 0, message: e instanceof Error ? e.message : 'Sync failed' }
    }
  }
  liveBank.refresh = () => reload()
  liveBank.reconnect = async (connectionId) => {
    const conn = useFinance.getState().connections.find((c) => c.id === connectionId)
    if (!conn || conn.bank === 'manual') return { ok: false, inserted: 0, updated: 0, unchanged: 0, message: 'Connection not found' }
    try {
      const { url } = await bankApi.connect(conn.bank, connectionId)
      await openExternal(url)
      return { ok: true, inserted: 0, updated: 0, unchanged: 0, message: 'Approve access in your browser, then come back here.' }
    } catch (e) {
      return { ok: false, inserted: 0, updated: 0, unchanged: 0, message: e instanceof Error ? e.message : 'Could not start reconnection' }
    }
  }
  liveBank.disconnect = async (connectionId) => {
    await queue
    await bankApi.disconnect(connectionId)
    await reload()
  }
}

/** Ask the server which bank provider is configured (null if bank connections aren't set up). */
export async function refreshBankServerStatus() {
  try {
    useFinance.setState({ bankServer: await bankApi.status() })
  } catch {
    useFinance.setState({ bankServer: null })
  }
}

/** Call once at app start. Safe to call again after switching modes. */
export async function startLiveSession() {
  if (!started) {
    started = true
    startChangeWatcher()
    registerBankActions()
    // Coming back from the bank's consent page in the browser → pick up the new connection.
    if (typeof window !== 'undefined') {
      // Back online → leave the offline copy and load fresh data.
      window.addEventListener('online', () => {
        if (useFinance.getState().offlineSince) void retryOnline()
      })
      document.addEventListener('visibilitychange', () => {
        const s = useFinance.getState()
        if (s.mode !== 'live') return
        if (document.visibilityState === 'hidden') return cacheForOffline()
        if (s.offlineSince) void retryOnline()
        else void maybeAutoSync()
      })
      window.addEventListener('focus', () => {
        const s = useFinance.getState()
        if (s.mode === 'live' && s.liveStatus === 'ready' && pendingConsent) {
          pendingConsent = false
          void reload()
        }
      })
    }
  }
  if (useFinance.getState().mode !== 'live') return
  const db = getSupabase()
  if (!db) {
    setRemote({ liveStatus: 'error', liveError: 'Cloud storage is not configured on this device. Add your Supabase project in Settings, or use this computer only.' })
    return
  }
  // Checking the login needs the network (it's renewed every hour), so don't wait for it to show something.
  void showSavedCopy(savedLoginUser())
  authSubscription?.unsubscribe()
  authSubscription = db.auth.onAuthStateChange((_event, session) => {
    // Defer: Supabase recommends not awaiting other calls inside this callback.
    setTimeout(() => void onSession(session), 0)
  }).data.subscription
  // With no signal, getSession can take a long time (it retries refreshing the login):
  // after a moment, show the copy saved on this device while it keeps trying.
  const pending = db.auth.getSession()
  if ((await Promise.race([pending, sleep(OFFLINE_AFTER_MS)])) === 'timeout') await showOfflineIfUnreachable(null)
  const { data } = await pending
  await onSession(data.session)
}

/**
 * Switch to cloud storage. Anything you've added on this computer is set aside
 * and moved into your cloud account after you sign in (if that account is empty).
 */
export async function switchToLiveMode() {
  const s = useFinance.getState()
  const hasLocalData = s.accounts.length > 0 || s.transactions.length > 0 || s.budgets.length > 0 || s.rules.length > 0
  if (s.mode === 'local' && hasLocalData && !s.sampleData) {
    const snapshot: LocalSnapshot = {
      accounts: s.accounts,
      importBatches: s.importBatches,
      transactions: s.transactions,
      categories: s.categories,
      rules: s.rules,
      budgets: s.budgets,
      subscriptionOverrides: s.subscriptionOverrides,
      settings: s.settings,
    }
    localStorage.setItem(PENDING_KEY, JSON.stringify(snapshot))
  }
  setRemote({
    mode: 'live',
    sampleData: false,
    liveStatus: 'signed_out',
    connections: [],
    accounts: [],
    importBatches: [],
    transactions: [],
    rules: [],
    budgets: [],
    subscriptionOverrides: [],
    categories: DEFAULT_CATEGORIES,
  })
  await startLiveSession()
}

/** Stop using the cloud on this computer: sign out and start with an empty local workspace. Cloud data is untouched. */
export async function switchToLocalMode() {
  await clearOfflineSnapshot()
  const db = getSupabase()
  userId = null
  authSubscription?.unsubscribe()
  authSubscription = null
  if (db) await db.auth.signOut({ scope: 'local' }).catch(() => undefined)
  applyingRemote = true
  try {
    useFinance.getState().resetToEmpty('local')
  } finally {
    applyingRemote = false
  }
}

export async function signIn(email: string, password: string) {
  const db = requireSupabase()
  const { error } = await db.auth.signInWithPassword({ email: email.trim(), password })
  if (error) throw new Error(friendlyError(error))
}

/** Returns true if the account is ready, false if email confirmation is required. */
export async function signUp(email: string, password: string): Promise<boolean> {
  const db = requireSupabase()
  const { data, error } = await db.auth.signUp({ email: email.trim(), password, options: { emailRedirectTo: confirmationRedirect() } })
  if (error) throw new Error(friendlyError(error))
  return !!data.session
}

/**
 * Where the "confirm your email" link sends people: the web app if we're on it,
 * otherwise (desktop app) the public web address from VITE_APP_URL, if set.
 */
function confirmationRedirect(): string | undefined {
  if (typeof window !== 'undefined' && window.location.protocol === 'https:' && !('__TAURI_INTERNALS__' in window)) return window.location.origin + '/'
  const url = import.meta.env.VITE_APP_URL as string | undefined
  return url && /^https:\/\//.test(url) ? url : undefined
}

export async function signOut() {
  // While still signed in: this device must not keep getting the account's messages.
  await Promise.race([disableDailySpend().catch(() => undefined), sleep(4000)])
  await clearOfflineSnapshot()
  const db = getSupabase()
  if (db) {
    const { error } = await db.auth.signOut().catch((e: unknown) => ({ error: e }))
    // Offline the server can't be told; still forget the login on this device.
    if (error) await db.auth.signOut({ scope: 'local' }).catch(() => undefined)
  }
  // The offline copy may be showing without a live login: leave it explicitly.
  if (useFinance.getState().offlineSince) await onSession(null)
}

/**
 * Permanently delete the signed-in account. The server re-checks the password,
 * revokes every bank connection, then deletes the login and all of its data.
 * Throws with a readable message (e.g. wrong password); nothing is deleted then.
 */
export async function deleteAccount(password: string) {
  const db = requireSupabase()
  await flushSaves()
  const email = useFinance.getState().userEmail
  const { error } = await db.functions.invoke('bank', { body: { action: 'delete_account', password, confirm: 'DELETE' } })
  if (error) {
    if (error instanceof FunctionsHttpError) {
      const payload = await error.context.json().catch(() => null)
      if (payload?.error === 'not_configured' || error.context.status === 404) throw new Error("Deleting accounts isn't available on the server yet.")
      throw new Error(payload?.message ?? "Couldn't delete your account. Please try again.")
    }
    throw new Error(friendlyError(error))
  }
  // The account is gone: forget it on this device too.
  disableLock(email)
  await disableDailySpend().catch(() => undefined)
  await clearOfflineSnapshot()
  for (const key of [PENDING_KEY, BACKUP_KEY]) {
    try {
      localStorage.removeItem(key)
    } catch {
      /* storage unavailable */
    }
  }
  await db.auth.signOut({ scope: 'local' }).catch(() => undefined)
}

/** Wait for pending saves (used before sign-out / mode switch). */
export function flushSaves() {
  return queue
}

/** Quick connectivity + schema check used by the setup screen. */
export async function testBackend(): Promise<string | null> {
  try {
    const db = requireSupabase()
    // A signed-out request must be rejected by our security rules — if the table is
    // missing we get a different error, which tells us the SQL hasn't been run.
    const { error } = await db.from('transactions').select('id').limit(1)
    if (!error) return null
    if (/permission denied/i.test(error.message)) return null
    return friendlyError(error)
  } catch (err) {
    return friendlyError(err)
  }
}
