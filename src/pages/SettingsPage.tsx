import { useEffect, useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { format, formatDistanceToNowStrict } from 'date-fns'
import {
  Bot,
  Loader2,
  ScanFace,
  Check,
  Cloud,
  FileUp,
  LogOut,
  Undo2,
  CircleCheck,
  CircleDashed,
  Database,
  Download,
  HardDrive,
  FlaskConical,
  CloudUpload,
  Landmark,
  Monitor,
  Moon,
  Info,
  Plus,
  RefreshCw,
  Shield,
  SlidersHorizontal,
  Sun,
  Tags,
  Trash2,
  UserX,
  RotateCcw,
} from 'lucide-react'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { toast } from 'sonner'
import { useFinance } from '@/store/financeStore'
import { CATEGORY_COLOR_CHOICES, CATEGORY_ICON_CHOICES } from '@/domain/categories'
import type { Category, ThemePreference } from '@/domain/types'
import { transactionsToCsv, downloadFile } from '@/lib/csv'
import { PageContainer, PageHeader } from '@/components/common/Page'
import { CategoryIcon, ICONS } from '@/components/common/CategoryIcon'
import { BankLogo, BANKS } from '@/components/common/BankLogo'
import { ConnectionStatusBadge } from '@/components/common/AccountCard'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Switch } from '@/components/ui/switch'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from '@/components/ui/alert-dialog'
import { cn } from '@/lib/utils'
import { LaraPhotoMenu } from '@/components/common/LaraPhotoMenu'
import { DEFAULT_APP_NAME, MAX_APP_NAME, cleanAppName, setAppName, useAppName } from '@/lib/appName'
import { useUI } from '@/store/uiStore'
import { accountRequired, getBackendConfig } from '@/data/backendConfig'
import {
  disableLock,
  enableLock,
  getLockConfig,
  LOCK_AFTER_OPTIONS,
  lockSupport,
  setLockAfter,
  unlockMethodName,
  type LockAfter,
  type LockSupport,
} from '@/lib/appLock'
import {
  deleteAccount,
  discardLocalBackup,
  flushSaves,
  hasLocalBackup,
  reload,
  signOut,
  switchToLiveMode,
  switchToLocalMode,
  uploadLocalBackup,
} from '@/data/liveSession'
import { disableDailySpend, enableDailySpend, isDailySpendOn, notificationSupport } from '@/lib/dailySpend'
import { CloudSetupForm } from '@/components/auth/CloudSetupForm'

const TABS = [
  { id: 'general', label: 'General', icon: SlidersHorizontal },
  { id: 'cloud', label: 'Account & cloud', icon: Cloud },
  { id: 'banks', label: 'Banks', icon: Landmark },
  { id: 'sync', label: 'Synchronisation', icon: RefreshCw },
  { id: 'categories', label: 'Categories', icon: Tags },
  { id: 'ai', label: 'AI assistant', icon: Bot },
  { id: 'data', label: 'Data & privacy', icon: Database },
  { id: 'security', label: 'Security', icon: Shield },
] as const
type TabId = (typeof TABS)[number]['id']

export function SettingsPage() {
  const [params, setParams] = useSearchParams()
  const tab = (TABS.find((t) => t.id === params.get('tab'))?.id ?? 'general') as TabId

  return (
    <PageContainer>
      <PageHeader title="Settings" description="Configure the app without touching any code" />
      <div className="grid grid-cols-1 gap-5 md:grid-cols-[200px_minmax(0,1fr)]">
        <nav className="flex gap-1 overflow-x-auto md:flex-col" aria-label="Settings sections">
          {TABS.map((t) => (
            <button
              key={t.id}
              onClick={() => setParams({ tab: t.id }, { replace: true })}
              className={cn(
                'flex shrink-0 items-center gap-2.5 rounded-lg px-3 py-2 text-left text-sm transition-colors',
                tab === t.id ? 'bg-accent font-medium text-foreground' : 'text-muted-foreground hover:bg-accent/60 hover:text-foreground',
              )}
            >
              <t.icon className="size-4" /> {t.label}
            </button>
          ))}
        </nav>
        <div className="flex min-w-0 flex-col gap-4">
          {tab === 'general' && <GeneralSettings />}
          {tab === 'cloud' && <CloudSettings />}
          {tab === 'banks' && <BankSettings />}
          {tab === 'sync' && <SyncSettings />}
          {tab === 'categories' && <CategorySettings />}
          {tab === 'ai' && <AISettings />}
          {tab === 'data' && <DataSettings />}
          {tab === 'security' && <SecuritySettings />}
        </div>
      </div>
    </PageContainer>
  )
}

function Section({ title, description, children }: { title: string; description?: React.ReactNode; children: React.ReactNode }) {
  return (
    <section className="surface">
      <div className="border-b px-5 py-4">
        <h2 className="text-[15px] font-semibold tracking-tight">{title}</h2>
        {description && <p className="mt-0.5 text-sm text-muted-foreground">{description}</p>}
      </div>
      <div className="divide-y">{children}</div>
    </section>
  )
}

/** Rename the app (this device). Saves when you leave the box or press Enter/Done. */
function AppNameField({ name }: { name: string }) {
  const [draft, setDraft] = useState(name)
  const commit = () => {
    const clean = cleanAppName(draft)
    setDraft(clean)
    if (clean === name) return
    setAppName(clean)
    toast.success(clean === DEFAULT_APP_NAME ? `Back to “${DEFAULT_APP_NAME}”` : `Renamed to “${clean}”`)
  }
  return (
    <div className="flex w-[210px] items-center gap-1.5">
      <Input
        value={draft}
        maxLength={MAX_APP_NAME}
        onChange={(e) => setDraft(e.target.value)}
        onBlur={commit}
        onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()}
        placeholder={DEFAULT_APP_NAME}
        aria-label="App name"
        enterKeyHint="done"
        autoComplete="off"
        autoCapitalize="words"
        spellCheck={false}
        className="h-11 rounded-xl font-semibold"
      />
      {name !== DEFAULT_APP_NAME && (
        <Button
          variant="ghost"
          size="icon"
          className="size-11 shrink-0"
          aria-label={`Change the name back to ${DEFAULT_APP_NAME}`}
          title={`Back to ${DEFAULT_APP_NAME}`}
          onClick={() => {
            setAppName(DEFAULT_APP_NAME)
            toast.success(`Back to “${DEFAULT_APP_NAME}”`)
          }}
        >
          <RotateCcw className="size-4" />
        </Button>
      )}
    </div>
  )
}

function SettingRow({ label, hint, children }: { label: string; hint?: React.ReactNode; children: React.ReactNode }) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-4 px-5 py-4">
      <div className="min-w-0 max-w-xl">
        <p className="text-sm font-medium">{label}</p>
        {hint && <p className="mt-0.5 text-xs text-muted-foreground">{hint}</p>}
      </div>
      <div className="shrink-0">{children}</div>
    </div>
  )
}

function GeneralSettings() {
  const appName = useAppName()
  const settings = useFinance((s) => s.settings)
  const update = useFinance((s) => s.updateSettings)
  const themes: { id: ThemePreference; label: string; icon: typeof Sun }[] = [
    { id: 'dark', label: 'Dark', icon: Moon },
    { id: 'light', label: 'Light', icon: Sun },
    { id: 'system', label: 'System', icon: Monitor },
  ]
  return (
    <>
      <Section title="Appearance" description={`Choose how ${appName} looks`}>
        <div className="grid grid-cols-3 gap-3 p-5">
          {themes.map((t) => (
            <button
              key={t.id}
              onClick={() => update({ theme: t.id })}
              className={cn(
                'flex flex-col items-center gap-2 rounded-xl border p-4 text-sm transition-colors',
                settings.theme === t.id ? 'border-primary bg-primary/8 text-foreground' : 'text-muted-foreground hover:bg-accent/60',
              )}
            >
              <t.icon className="size-5" />
              {t.label}
            </button>
          ))}
        </div>
        <SettingRow label="App name" hint="Shown in the top bar, on the sign-in and Face ID screens and in the window title on this device.">
          <AppNameField key={appName} name={appName} />
        </SettingRow>
        <SettingRow label="Lara photo" hint="Used for the logo, sign-in and Face ID screens on this device. Your home-screen icon stays as installed.">
          <LaraPhotoMenu />
        </SettingRow>
      </Section>
      <NotificationSection />
      <Section title="Regional" description="Currency and calendar preferences">
        <SettingRow label="Main currency" hint="Totals and charts are shown in this currency. Foreign-currency accounts (e.g. Revolut EUR) are converted.">
          <Select value={settings.baseCurrency} onValueChange={(v) => update({ baseCurrency: v })}>
            <SelectTrigger className="w-[150px]">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="GBP">£ GBP</SelectItem>
            </SelectContent>
          </Select>
        </SettingRow>
        <SettingRow label="Week starts on" hint="Used for weekly budgets and weekly charts">
          <Select value={String(settings.weekStartsOn)} onValueChange={(v) => update({ weekStartsOn: Number(v) as 0 | 1 })}>
            <SelectTrigger className="w-[150px]">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="1">Monday</SelectItem>
              <SelectItem value="0">Sunday</SelectItem>
            </SelectContent>
          </Select>
        </SettingRow>
      </Section>
      <Section title="Budgets & review">
        <SettingRow label="Budget warning" hint="Show a warning when a budget reaches this percentage">
          <Select value={String(settings.budgetWarningPercent)} onValueChange={(v) => update({ budgetWarningPercent: Number(v) })}>
            <SelectTrigger className="w-[150px]">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {[60, 70, 75, 80, 85, 90, 95].map((p) => (
                <SelectItem key={p} value={String(p)}>
                  {p}%
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </SettingRow>
        <SettingRow
          label="Review threshold"
          hint="Automatic categories below this confidence are flagged for you to check (applies to newly imported transactions)"
        >
          <Select value={String(settings.reviewThreshold)} onValueChange={(v) => update({ reviewThreshold: Number(v) })}>
            <SelectTrigger className="w-[180px]">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {[0.4, 0.5, 0.6, 0.7, 0.8, 0.9].map((p) => (
                <SelectItem key={p} value={String(p)}>
                  {Math.round(p * 100)}% confidence
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </SettingRow>
      </Section>
    </>
  )
}

function NotificationSection() {
  const signedIn = useFinance((s) => s.mode === 'live')
  const support = notificationSupport()
  const [on, setOn] = useState<boolean | null>(null)
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    void isDailySpendOn().then(setOn)
  }, [])

  if (!signedIn) return null

  const toggle = async (next: boolean) => {
    setBusy(true)
    try {
      await (next ? enableDailySpend() : disableDailySpend())
      setOn(next)
      toast.success(next ? 'Daily spending message is on' : 'Daily spending message is off', next ? { description: 'A test notification is on its way to this device.' } : undefined)
    } catch (e) {
      setOn(await isDailySpendOn())
      toast.error("Couldn't change notifications", { description: e instanceof Error ? e.message : undefined })
    } finally {
      setBusy(false)
    }
  }

  const help = {
    ready: null,
    blocked: 'Notifications are blocked for Lara on this device. Allow them in your device settings, then come back here.',
    needs_home_screen: 'On iPhone, open Lara from your Home Screen (not Safari) to turn this on. If it isn’t there yet: Share → Add to Home Screen.',
    unsupported: 'Turn this on in Lara on your phone — it isn’t available here.',
  }[support]

  return (
    <Section title="Notifications" description="Sent to this device only, even when Lara is closed">
      <SettingRow label="Daily spending" hint="Just after midnight, a short message with what you spent that day. Nothing is sent on days you spend £0.">
        <span className="inline-flex items-center gap-2">
          {busy && <Loader2 className="size-4 animate-spin text-muted-foreground" />}
          <Switch checked={on === true} disabled={busy || on === null || support !== 'ready'} onCheckedChange={(v) => void toggle(v)} aria-label="Daily spending notification" />
        </span>
      </SettingRow>
      {help && <p className="px-5 pb-4 text-xs leading-relaxed text-muted-foreground">{help}</p>}
    </Section>
  )
}

function BankSettings() {
  const connections = useFinance((s) => s.connections)
  return (
    <Section title="Connected banks" description="Read-only Open Banking connections. Manage syncing and disconnection on the Accounts page.">
      {connections.length === 0 && <p className="px-5 py-6 text-sm text-muted-foreground">No banks connected.</p>}
      {connections.map((c) => (
        <div key={c.id} className="flex flex-wrap items-center gap-3 px-5 py-4">
          <BankLogo bank={c.bank} />
          <div className="min-w-0 flex-1">
            <p className="text-sm font-medium">{BANKS[c.bank].name}</p>
            <p className="text-xs text-muted-foreground">
              {c.consentExpiresAt ? `Consent until ${format(new Date(c.consentExpiresAt), 'd MMM yyyy')}` : 'No active consent'}
              {c.lastSyncedAt && ` · synced ${formatDistanceToNowStrict(new Date(c.lastSyncedAt))} ago`}
            </p>
          </div>
          <ConnectionStatusBadge status={c.status} />
        </div>
      ))}
      <div className="px-5 py-4">
        <Button variant="outline" size="sm" asChild>
          <Link to="/accounts">Go to Accounts</Link>
        </Button>
      </div>
    </Section>
  )
}

function SyncSettings() {
  const settings = useFinance((s) => s.settings)
  const update = useFinance((s) => s.updateSettings)
  return (
    <Section
      title="Automatic synchronisation"
      description="From Phase 4 a scheduled job on the server syncs your banks — it keeps working when this computer is switched off."
    >
      <SettingRow label="Sync automatically" hint="Fetch new and updated transactions on a schedule">
        <Switch checked={settings.autoSync} onCheckedChange={(v) => update({ autoSync: v })} />
      </SettingRow>
      <SettingRow
        label="How often"
        hint="Banks limit unattended requests (typically 4 per day per account under UK Open Banking rules), so very frequent syncing isn't possible."
      >
        <Select value={String(settings.syncIntervalHours)} onValueChange={(v) => update({ syncIntervalHours: Number(v) })} disabled={!settings.autoSync}>
          <SelectTrigger className="w-[170px]">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="6">Every 6 hours</SelectItem>
            <SelectItem value="12">Every 12 hours</SelectItem>
            <SelectItem value="24">Once a day</SelectItem>
          </SelectContent>
        </Select>
      </SettingRow>
      <div className="px-5 py-4 text-xs text-muted-foreground">
        Status: <span className="font-medium text-foreground">not yet active</span> — the server scheduler is built in Phase 4. Until then you can sync manually
        from the sidebar or Accounts page once a bank is connected.
      </div>
    </Section>
  )
}

function ColorIconPicker({ category, onChange }: { category: Category; onChange: (patch: Partial<Category>) => void }) {
  return (
    <Popover>
      <PopoverTrigger asChild>
        <button
          className="rounded-lg ring-offset-2 ring-offset-card hover:ring-2 hover:ring-ring/40"
          aria-label={`Change icon and colour for ${category.name}`}
        >
          <CategoryIcon category={category} />
        </button>
      </PopoverTrigger>
      <PopoverContent className="w-72" align="start">
        <p className="mb-2 text-xs font-medium text-muted-foreground">Colour</p>
        <div className="grid grid-cols-7 gap-2">
          {CATEGORY_COLOR_CHOICES.map((c) => (
            <button
              key={c}
              onClick={() => onChange({ color: c })}
              className="flex size-7 items-center justify-center rounded-full"
              style={{ backgroundColor: c }}
              aria-label={`Colour ${c}`}
            >
              {category.color === c && <Check className="size-3.5 text-black/70" />}
            </button>
          ))}
        </div>
        <p className="mt-4 mb-2 text-xs font-medium text-muted-foreground">Icon</p>
        <div className="grid grid-cols-7 gap-1">
          {CATEGORY_ICON_CHOICES.map((name) => {
            const Icon = ICONS[name] ?? CircleDashed
            return (
              <button
                key={name}
                onClick={() => onChange({ icon: name })}
                className={cn('flex size-8 items-center justify-center rounded-md hover:bg-accent', category.icon === name && 'bg-accent text-primary')}
                aria-label={name}
              >
                <Icon className="size-4" />
              </button>
            )
          })}
        </div>
      </PopoverContent>
    </Popover>
  )
}

function CategorySettings() {
  const categories = useFinance((s) => s.categories)
  const rules = useFinance((s) => s.rules)
  const updateCategory = useFinance((s) => s.updateCategory)
  const addCategory = useFinance((s) => s.addCategory)
  const deleteCategory = useFinance((s) => s.deleteCategory)
  const deleteRule = useFinance((s) => s.deleteRule)
  const [newName, setNewName] = useState('')
  const lookup = new Map(categories.map((c) => [c.id, c]))

  const add = () => {
    const name = newName.trim().slice(0, 40)
    if (!name) return
    if (categories.some((c) => c.name.toLowerCase() === name.toLowerCase())) return toast.error('A category with that name already exists')
    addCategory({
      name,
      icon: 'Sparkles',
      color: CATEGORY_COLOR_CHOICES[categories.length % CATEGORY_COLOR_CHOICES.length],
      group: 'spending',
    })
    setNewName('')
    toast.success(`Added “${name}”`)
  }

  return (
    <>
      <Section title="Categories" description="Rename, recolour or add categories. Built-in categories can be renamed but not deleted.">
        {(['spending', 'income', 'transfer'] as const).map((group) => (
          <div key={group} className="px-5 py-4">
            <p className="mb-2 text-xs font-medium tracking-wide text-muted-foreground uppercase">{group === 'transfer' ? 'Transfers' : group}</p>
            <div className="grid gap-2 sm:grid-cols-2">
              {categories
                .filter((c) => c.group === group)
                .map((c) => (
                  <div key={c.id} className="flex items-center gap-2 rounded-lg border p-1.5">
                    <ColorIconPicker category={c} onChange={(patch) => updateCategory(c.id, patch)} />
                    <Input
                      defaultValue={c.name}
                      maxLength={40}
                      className="h-8 border-transparent bg-transparent shadow-none hover:border-input focus-visible:border-input dark:bg-transparent"
                      onBlur={(e) => {
                        const v = e.target.value.trim()
                        if (v && v !== c.name) {
                          updateCategory(c.id, { name: v })
                          toast.success('Category renamed')
                        } else e.target.value = c.name
                      }}
                      aria-label={`Name for ${c.name}`}
                    />
                    {!c.isDefault && (
                      <AlertDialog>
                        <AlertDialogTrigger asChild>
                          <Button variant="ghost" size="icon-sm" className="text-muted-foreground hover:text-destructive" aria-label={`Delete ${c.name}`}>
                            <Trash2 />
                          </Button>
                        </AlertDialogTrigger>
                        <AlertDialogContent>
                          <AlertDialogHeader>
                            <AlertDialogTitle>Delete “{c.name}”?</AlertDialogTitle>
                            <AlertDialogDescription>
                              Its transactions move to “Other” and are flagged for review. Budgets and merchant rules for this category are removed.
                            </AlertDialogDescription>
                          </AlertDialogHeader>
                          <AlertDialogFooter>
                            <AlertDialogCancel>Cancel</AlertDialogCancel>
                            <AlertDialogAction onClick={() => deleteCategory(c.id)}>Delete</AlertDialogAction>
                          </AlertDialogFooter>
                        </AlertDialogContent>
                      </AlertDialog>
                    )}
                  </div>
                ))}
            </div>
          </div>
        ))}
        <form
          className="flex gap-2 px-5 py-4"
          onSubmit={(e) => {
            e.preventDefault()
            add()
          }}
        >
          <Input
            value={newName}
            onChange={(e) => setNewName(e.target.value)}
            placeholder="New spending category, e.g. Pets"
            maxLength={40}
            className="max-w-xs"
          />
          <Button type="submit" variant="outline" disabled={!newName.trim()}>
            <Plus /> Add
          </Button>
        </form>
      </Section>

      <Section
        title="Merchant rules"
        description="Created when you correct a category and choose “always use this category”. They take priority over automatic matching."
      >
        {rules.length === 0 ? (
          <p className="px-5 py-6 text-sm text-muted-foreground">No rules yet. Correct a transaction's category to create one.</p>
        ) : (
          rules.map((r) => {
            const cat = lookup.get(r.categoryId)
            return (
              <div key={r.id} className="flex items-center gap-3 px-5 py-3">
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm font-medium">{r.merchantLabel}</p>
                  <p className="text-xs text-muted-foreground">
                    Matches “{r.merchantKey}” · created {format(new Date(r.createdAt), 'd MMM yyyy')}
                  </p>
                </div>
                {cat && <CategoryIcon category={cat} size="sm" />}
                <span className="text-sm">{cat?.name ?? 'Deleted category'}</span>
                <Button
                  variant="ghost"
                  size="icon-sm"
                  onClick={() => deleteRule(r.id)}
                  aria-label="Delete rule"
                  className="text-muted-foreground hover:text-destructive"
                >
                  <Trash2 />
                </Button>
              </div>
            )
          })
        )}
      </Section>
    </>
  )
}

function AISettings() {
  const settings = useFinance((s) => s.settings)
  const update = useFinance((s) => s.updateSettings)
  return (
    <>
      <Section title="AI assistant" description="Powered by Anthropic Claude from Phase 5. Your API key will live on the server only — never in this app.">
        <SettingRow label="Enable the assistant" hint="Turn off to hide all AI features">
          <Switch checked={settings.aiEnabled} onCheckedChange={(v) => update({ aiEnabled: v })} />
        </SettingRow>
        <SettingRow
          label="Use Claude for uncertain categories"
          hint="Only transactions the rules can't categorise are sent, one merchant name and amount at a time"
        >
          <Switch checked={settings.aiAutoCategorise} onCheckedChange={(v) => update({ aiAutoCategorise: v })} disabled={!settings.aiEnabled} />
        </SettingRow>
        <SettingRow label="Share merchant names" hint="When off, Claude only sees category totals — merchant-specific questions won't work">
          <Switch checked={settings.aiShareMerchantNames} onCheckedChange={(v) => update({ aiShareMerchantNames: v })} disabled={!settings.aiEnabled} />
        </SettingRow>
        <div className="px-5 py-4 text-xs text-muted-foreground">
          Status: <span className="font-medium text-foreground">offline analysis</span> — questions are answered on this device from your data. Claude is not
          connected yet.
        </div>
      </Section>
      <Section title="What Claude will and won't see">
        <div className="grid gap-4 p-5 text-sm sm:grid-cols-2">
          <div>
            <p className="mb-2 flex items-center gap-1.5 font-medium text-positive">
              <CircleCheck className="size-4" /> Sent (only when needed)
            </p>
            <ul className="ml-5 list-disc space-y-1 text-muted-foreground">
              <li>Aggregated totals for the question asked</li>
              <li>Category names and date ranges</li>
              <li>Merchant names (if allowed above)</li>
            </ul>
          </div>
          <div>
            <p className="mb-2 flex items-center gap-1.5 font-medium text-negative">
              <Shield className="size-4" /> Never sent
            </p>
            <ul className="ml-5 list-disc space-y-1 text-muted-foreground">
              <li>Account numbers, sort codes or card numbers</li>
              <li>Raw bank descriptions and your notes</li>
              <li>Bank tokens or any credentials</li>
              <li>Direct database access</li>
            </ul>
          </div>
        </div>
      </Section>
    </>
  )
}

function CloudSettings() {
  const mode = useFinance((s) => s.mode)
  const userEmail = useFinance((s) => s.userEmail)
  const saving = useFinance((s) => s.saving)
  const config = getBackendConfig()
  const [busy, setBusy] = useState(false)
  const [configured, setConfigured] = useState(!!config)

  const goLive = async () => {
    setBusy(true)
    try {
      await switchToLiveMode()
    } finally {
      setBusy(false)
    }
  }

  if (mode === 'live') {
    return (
      <>
        <Section title="Signed in" description="Your real data is stored in your own Supabase project and protected by Row Level Security.">
          <SettingRow label={userEmail ?? 'Signed in'} hint={config ? `Project: ${new URL(config.url).hostname}` : undefined}>
            <span className="inline-flex items-center gap-1.5 text-sm text-muted-foreground">
              <Cloud className="size-4 text-primary" /> {saving > 0 ? 'Saving…' : 'All changes saved'}
            </span>
          </SettingRow>
          <SettingRow label="Reload from the cloud" hint="Fetch the latest copy of your data (e.g. after using another device).">
            <Button variant="outline" size="sm" onClick={() => void reload()}>
              <RefreshCw /> Reload
            </Button>
          </SettingRow>
          <SettingRow label="Sign out" hint="Your data stays safely in the cloud. Nothing is kept on this computer.">
            <Button
              variant="outline"
              size="sm"
              onClick={async () => {
                await flushSaves()
                await signOut()
              }}
            >
              <LogOut /> Sign out
            </Button>
          </SettingRow>
          {!accountRequired() && (
            <SettingRow
              label="Stop using the cloud on this computer"
              hint="Signs out here and starts an empty workspace on this computer. Your cloud data is not deleted."
            >
              <Button
                variant="ghost"
                size="sm"
                onClick={async () => {
                  await flushSaves()
                  await switchToLocalMode()
                }}
              >
                <HardDrive /> This computer only
              </Button>
            </SettingRow>
          )}
        </Section>
        <AppLockSection />
        <LocalBackupSection />
        <DeleteAccountSection />
      </>
    )
  }

  return (
    <>
      <Section
        title="Back up to the cloud"
        description={
          <>
            Right now your data is stored on this computer only. Move it to your own free Supabase project to back it up, use it on other devices, and connect
            your banks. Follow the guide in <code className="text-xs">docs/SUPABASE.md</code>.
          </>
        }
      >
        <div className="flex flex-col gap-5 p-5">
          <ol className="flex flex-col gap-1.5 text-sm text-muted-foreground">
            <li>
              <span className="font-medium text-foreground">1.</span> Create a free project at supabase.com (London region recommended).
            </li>
            <li>
              <span className="font-medium text-foreground">2.</span> In its SQL Editor, run <code className="text-xs">supabase/setup.sql</code> from this
              project.
            </li>
            <li>
              <span className="font-medium text-foreground">3.</span> Paste the project URL and publishable key below.
            </li>
            <li>
              <span className="font-medium text-foreground">4.</span> Switch to the cloud and create your login.
            </li>
          </ol>
          <CloudSetupForm onSaved={() => setConfigured(true)} />
        </div>
      </Section>
      <Section title="Switch to the cloud">
        <SettingRow
          label="Move to cloud storage"
          hint="You'll sign in or create your login. Anything you've added on this computer is moved into your cloud account automatically (if that account is empty)."
        >
          <Button size="sm" disabled={!configured || busy} onClick={() => void goLive()}>
            <Cloud /> Switch to cloud
          </Button>
        </SettingRow>
      </Section>
      <AppLockSection />
    </>
  )
}

/** Permanently delete the login and everything in it. Two steps: password, then type DELETE. */
function DeleteAccountSection() {
  const email = useFinance((s) => s.userEmail)
  const connected = useFinance((s) => s.connections.filter((c) => c.status !== 'disconnected').length)
  const [open, setOpen] = useState(false)
  const [step, setStep] = useState<'password' | 'confirm'>('password')
  const [password, setPassword] = useState('')
  const [confirmText, setConfirmText] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  const reset = (next: boolean) => {
    if (busy) return
    setOpen(next)
    setStep('password')
    setPassword('')
    setConfirmText('')
    setError(null)
  }

  const submit = async () => {
    setBusy(true)
    setError(null)
    try {
      await deleteAccount(password)
      setOpen(false)
      toast.success('Your account has been deleted', {
        description: 'All of your data has been removed from Lara.',
      })
    } catch (e) {
      // Wrong password (or anything else): go back to the first step and say why. Nothing was deleted.
      setError(e instanceof Error ? e.message : "Couldn't delete your account.")
      setStep('password')
      setPassword('')
      setConfirmText('')
    } finally {
      setBusy(false)
    }
  }

  return (
    <Section title="Delete my account" description="Permanently delete your Lara login and everything stored in it.">
      <SettingRow
        label="Delete my account"
        hint="Removes your login, all accounts, transactions, budgets, rules and settings, and cuts off Lara's access to any connected banks. This cannot be undone."
      >
        <Button variant="destructive" size="sm" onClick={() => reset(true)}>
          <UserX /> Delete account
        </Button>
      </SettingRow>
      <Dialog open={open} onOpenChange={reset}>
        <DialogContent showCloseButton={!busy} onInteractOutside={(e) => e.preventDefault()}>
          {step === 'password' ? (
            <form
              className="grid gap-4"
              onSubmit={(e) => {
                e.preventDefault()
                if (password) {
                  setError(null)
                  setStep('confirm')
                }
              }}
            >
              <DialogHeader>
                <DialogTitle>Delete your account?</DialogTitle>
                <DialogDescription>
                  To make sure it's really you, enter the password for <span className="font-medium text-foreground">{email ?? 'this account'}</span>.
                </DialogDescription>
              </DialogHeader>
              <Input
                type="password"
                autoComplete="current-password"
                autoFocus
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="Password"
                aria-label="Your password"
                aria-invalid={!!error}
              />
              {error && (
                <p role="alert" className="text-sm text-destructive">
                  {error}
                </p>
              )}
              <DialogFooter>
                <Button type="button" variant="outline" onClick={() => reset(false)}>
                  Cancel
                </Button>
                <Button type="submit" variant="destructive" disabled={!password}>
                  Continue
                </Button>
              </DialogFooter>
            </form>
          ) : (
            <form
              className="grid gap-4"
              onSubmit={(e) => {
                e.preventDefault()
                if (confirmText === 'DELETE' && !busy) void submit()
              }}
            >
              <DialogHeader>
                <DialogTitle>Are you absolutely sure?</DialogTitle>
                <DialogDescription asChild>
                  <div className="grid gap-2 text-left">
                    <p>This permanently deletes:</p>
                    <ul className="list-disc pl-5">
                      <li>your login ({email ?? 'this account'})</li>
                      <li>every account, transaction, budget, rule and category</li>
                      <li>
                        Lara's access to {connected === 1 ? 'your connected bank' : connected > 1 ? `your ${connected} connected banks` : 'any connected banks'}
                      </li>
                    </ul>
                    <p>
                      Your bank accounts themselves are not affected. There is no way to undo this. Type{' '}
                      <span className="font-mono font-semibold text-foreground">DELETE</span> to confirm.
                    </p>
                  </div>
                </DialogDescription>
              </DialogHeader>
              <Input
                autoFocus
                autoCapitalize="characters"
                autoComplete="off"
                value={confirmText}
                onChange={(e) => setConfirmText(e.target.value)}
                placeholder="DELETE"
                aria-label="Type DELETE to confirm"
              />
              <DialogFooter>
                <Button type="button" variant="outline" disabled={busy} onClick={() => setStep('password')}>
                  Back
                </Button>
                <Button type="submit" variant="destructive" disabled={confirmText !== 'DELETE' || busy}>
                  {busy ? <Loader2 className="animate-spin" /> : <Trash2 />} Delete my account forever
                </Button>
              </DialogFooter>
            </form>
          )}
        </DialogContent>
      </Dialog>
    </Section>
  )
}

/** Face ID / fingerprint lock for this device (phones and browsers; not the desktop app). */
function AppLockSection() {
  const owner = useFinance((s) => s.userEmail)
  const method = unlockMethodName()
  const [support, setSupport] = useState<LockSupport | null>(null)
  const [config, setConfig] = useState(() => getLockConfig(owner))
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    void lockSupport().then(setSupport)
  }, [])
  useEffect(() => setConfig(getLockConfig(owner)), [owner])

  // The desktop app has its own window and no Face ID: don't show the section there.
  if (typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window) return null
  const title = method === 'Face ID' ? 'Face ID' : 'App lock'
  const iPhone = method === 'Face ID'
  const homeScreenApp =
    typeof window !== 'undefined' && (window.matchMedia?.('(display-mode: standalone)').matches || (navigator as { standalone?: boolean }).standalone === true)

  const toggle = async (on: boolean) => {
    if (!on) {
      disableLock(owner)
      setConfig(null)
      toast.success(`${title} lock turned off`)
      return
    }
    setBusy(true)
    try {
      setConfig(await enableLock(owner, 60))
      toast.success(`${title} lock is on`, {
        description: `Lara will ask for ${method} when you open it.`,
      })
    } catch (e) {
      const err = e as { message?: string; cancelled?: boolean }
      if (!err.cancelled) toast.error(`Couldn't turn on ${method}`, { description: err.message })
    } finally {
      setBusy(false)
    }
  }

  return (
    <Section
      title={title}
      description={`Ask for ${method} before showing your finances on this device. Lara never sees your face or fingerprint — your device just confirms it's you. Your password always works as a backup.`}
    >
      <SettingRow
        label={`Lock Lara with ${method}`}
        hint={config ? `On for this device since ${format(new Date(config.createdAt), 'd MMM yyyy')}.` : 'Off on this device.'}
      >
        <span className="inline-flex items-center gap-2">
          {busy && <Loader2 className="size-4 animate-spin text-muted-foreground" />}
          <Switch
            checked={!!config}
            disabled={busy || support === null || support.status === 'unavailable'}
            onCheckedChange={(v) => void toggle(v)}
            aria-label={`Lock Lara with ${method}`}
          />
        </span>
      </SettingRow>
      {config && (
        <SettingRow label="Lock again" hint="How long Lara can be in the background before it asks again.">
          <Select
            value={String(config.lockAfter)}
            onValueChange={(v) => {
              setLockAfter(owner, Number(v) as LockAfter)
              setConfig(getLockConfig(owner))
            }}
          >
            <SelectTrigger className="w-[170px]">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {LOCK_AFTER_OPTIONS.map((o) => (
                <SelectItem key={o.value} value={String(o.value)}>
                  {o.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </SettingRow>
      )}
      {!config && support?.status === 'available' && (
        <div className="flex items-center gap-2 px-5 pb-4 text-xs text-muted-foreground">
          <ScanFace className="size-4 shrink-0 text-primary" /> Your phone will ask you to confirm with {method} once to set it up.
        </div>
      )}
      {!config && support && support.status !== 'available' && <p className="px-5 pb-4 text-xs leading-relaxed text-warning">{support.reason}</p>}
      {iPhone && !homeScreenApp && (
        <p className="px-5 pb-4 text-xs leading-relaxed text-muted-foreground">
          You're using Lara in Safari. Turn this on inside the Lara app on your Home Screen too — iPhone keeps the Home Screen app's settings separate from
          Safari's.
        </p>
      )}
      <p className="px-5 pb-4 text-[11px] text-muted-foreground/70">Lara version {format(new Date(__BUILD_TIME__), 'd MMM yyyy, HH:mm')}</p>
    </Section>
  )
}

function LocalBackupSection() {
  const [present, setPresent] = useState(hasLocalBackup())
  const [busy, setBusy] = useState(false)
  if (!present) return null
  return (
    <Section
      title="Data kept from this computer"
      description="When you switched to the cloud, your cloud account already had data, so the data from this computer was kept separately instead of being merged."
    >
      <SettingRow label="Add it to my cloud account" hint="Copies those accounts, transactions, budgets and rules into your cloud account.">
        <Button
          size="sm"
          disabled={busy}
          onClick={async () => {
            setBusy(true)
            try {
              const n = await uploadLocalBackup()
              toast.success(`Added ${n} transactions to your cloud account`)
              setPresent(false)
            } catch (e) {
              toast.error("Couldn't add the data", {
                description: e instanceof Error ? e.message : undefined,
              })
            } finally {
              setBusy(false)
            }
          }}
        >
          <CloudUpload /> Add to cloud
        </Button>
      </SettingRow>
      <SettingRow label="Delete the kept copy" hint="Removes it from this computer.">
        <Button
          size="sm"
          variant="ghost"
          onClick={() => {
            discardLocalBackup()
            setPresent(false)
            toast.success('Copy deleted from this computer')
          }}
        >
          <Trash2 /> Delete
        </Button>
      </SettingRow>
    </Section>
  )
}

const SOURCE_NAMES: Record<string, string> = {
  monzo_csv: 'Monzo CSV',
  revolut_csv: 'Revolut CSV',
  santander_txt: 'Santander statement',
  generic_csv: 'CSV',
}

function ImportHistory() {
  const batches = useFinance((s) => s.importBatches)
  const accounts = useFinance((s) => s.accounts)
  const undoImport = useFinance((s) => s.undoImport)
  const openImport = useUI((s) => s.openImport)
  return (
    <Section title="Statement imports" description="Every import can be undone — this removes exactly the transactions it added.">
      {batches.length === 0 ? (
        <SettingRow label="No imports yet" hint="Import Monzo or Revolut CSVs, Santander text statements, or any bank's CSV.">
          <Button variant="outline" size="sm" onClick={() => openImport()}>
            <FileUp /> Import a statement
          </Button>
        </SettingRow>
      ) : (
        batches.map((b) => {
          const acc = accounts.find((a) => a.id === b.accountId)
          return (
            <div key={b.id} className="flex flex-wrap items-center gap-3 px-5 py-3">
              {acc && <BankLogo bank={acc.bank} size="sm" />}
              <div className="min-w-0 flex-1">
                <p className="truncate text-sm font-medium">{b.fileName}</p>
                <p className="text-xs text-muted-foreground">
                  {SOURCE_NAMES[b.source]} · {acc?.name ?? 'Deleted account'} · {format(new Date(b.createdAt), 'd MMM yyyy, HH:mm')} · {b.inserted} added
                  {b.duplicates ? `, ${b.duplicates} duplicates skipped` : ''}
                </p>
              </div>
              <AlertDialog>
                <AlertDialogTrigger asChild>
                  <Button variant="ghost" size="sm" className="text-muted-foreground hover:text-destructive">
                    <Undo2 /> Undo
                  </Button>
                </AlertDialogTrigger>
                <AlertDialogContent>
                  <AlertDialogHeader>
                    <AlertDialogTitle>Undo this import?</AlertDialogTitle>
                    <AlertDialogDescription>
                      Removes the {b.inserted} transactions added from “{b.fileName}”, including any notes or category changes you made to them.
                    </AlertDialogDescription>
                  </AlertDialogHeader>
                  <AlertDialogFooter>
                    <AlertDialogCancel>Cancel</AlertDialogCancel>
                    <AlertDialogAction
                      onClick={() => {
                        const n = undoImport(b.id)
                        toast.success(`Import undone — ${n} transactions removed`)
                      }}
                    >
                      Undo import
                    </AlertDialogAction>
                  </AlertDialogFooter>
                </AlertDialogContent>
              </AlertDialog>
            </div>
          )
        })
      )}
    </Section>
  )
}

function DataSettings() {
  const state = useFinance()
  const [confirmText, setConfirmText] = useState('')
  const live = state.mode === 'live'

  const exportCsv = () => {
    downloadFile(`ledgerlight-transactions-${format(new Date(), 'yyyy-MM-dd')}.csv`, transactionsToCsv(state.transactions, state.accounts, state.categories))
    toast.success('Transactions exported')
  }
  const exportJson = () => {
    const { connections, accounts, transactions, categories, rules, budgets, subscriptionOverrides, settings, mode, importBatches } = state
    const payload = {
      exportedAt: new Date().toISOString(),
      mode,
      settings,
      connections,
      accounts,
      importBatches,
      categories,
      rules,
      budgets,
      subscriptionOverrides,
      transactions,
    }
    downloadFile(`ledgerlight-backup-${format(new Date(), 'yyyy-MM-dd')}.json`, JSON.stringify(payload, null, 2), 'application/json')
    toast.success('Full backup exported')
  }

  return (
    <>
      {!live && (
        <div className="flex gap-3 rounded-xl border p-4 text-sm">
          <HardDrive className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
          <div>
            <p className="font-medium">Stored on this computer</p>
            <p className="mt-0.5 text-muted-foreground">
              Your data is saved in Lara's storage on this PC only and isn't backed up. To back it up and connect your banks, set up{' '}
              <Link to="/settings?tab=cloud" className="text-primary hover:underline">
                Account & cloud
              </Link>
              . Export a JSON backup below at any time.
            </p>
          </div>
        </div>
      )}
      <ImportHistory />
      <Section title="Export">
        <SettingRow label="Transactions (CSV)" hint="Opens in Excel, Numbers or Google Sheets">
          <Button variant="outline" size="sm" onClick={exportCsv} disabled={!state.transactions.length}>
            <Download /> Export CSV
          </Button>
        </SettingRow>
        <SettingRow label="Full backup (JSON)" hint="Accounts, transactions, categories, rules, budgets and settings">
          <Button variant="outline" size="sm" onClick={exportJson}>
            <Download /> Export JSON
          </Button>
        </SettingRow>
      </Section>
      {!live && (
        <Section
          title="Sample data"
          description="Fictional accounts and transactions for exploring the app. Clearly labelled, never mixed with your real data and never uploaded."
        >
          {state.sampleData ? (
            <SettingRow label="Sample data is loaded" hint="Removing it leaves the app blank, ready for your real data.">
              <Button
                variant="outline"
                size="sm"
                onClick={() => {
                  state.clearSampleData()
                  toast.success('Sample data removed')
                }}
              >
                <Trash2 /> Remove sample data
              </Button>
            </SettingRow>
          ) : (
            <SettingRow
              label="Load sample data"
              hint={
                state.accounts.length || state.transactions.length
                  ? 'Only available while the app is empty, so it never mixes with your own data.'
                  : '13 months of fictional Monzo, Revolut and Santander activity with a few budgets.'
              }
            >
              <Button
                variant="outline"
                size="sm"
                disabled={state.accounts.length > 0 || state.transactions.length > 0}
                onClick={() => {
                  try {
                    state.loadSampleData()
                    toast.success('Sample data loaded')
                  } catch (e) {
                    toast.error(e instanceof Error ? e.message : 'Could not load sample data')
                  }
                }}
              >
                <FlaskConical /> Load sample data
              </Button>
            </SettingRow>
          )}
        </Section>
      )}
      <Section
        title="Delete data"
        description={
          live
            ? 'Permanently remove your financial data from the cloud database. Your login and settings are kept.'
            : 'Permanently remove your financial data from this computer. Your settings are kept.'
        }
      >
        <SettingRow
          label="Delete all financial data"
          hint="Removes all accounts, transactions, imports, budgets, rules, custom categories and subscriptions. This cannot be undone."
        >
          <AlertDialog onOpenChange={() => setConfirmText('')}>
            <AlertDialogTrigger asChild>
              <Button variant="destructive" size="sm">
                <Trash2 /> Delete everything
              </Button>
            </AlertDialogTrigger>
            <AlertDialogContent>
              <AlertDialogHeader>
                <AlertDialogTitle>Delete all financial data?</AlertDialogTitle>
                <AlertDialogDescription>
                  This permanently removes {state.transactions.length.toLocaleString('en-GB')} transactions, {state.accounts.length} accounts and all budgets
                  and rules{live ? ' from your cloud database' : ''}. Type <span className="font-mono font-semibold text-foreground">DELETE</span> to confirm.
                </AlertDialogDescription>
              </AlertDialogHeader>
              <Input value={confirmText} onChange={(e) => setConfirmText(e.target.value)} placeholder="DELETE" aria-label="Type DELETE to confirm" />
              <AlertDialogFooter>
                <AlertDialogCancel>Cancel</AlertDialogCancel>
                <AlertDialogAction
                  disabled={confirmText !== 'DELETE'}
                  variant="destructive"
                  onClick={() => {
                    state.deleteAllData()
                    toast.success('All financial data deleted')
                  }}
                >
                  Delete permanently
                </AlertDialogAction>
              </AlertDialogFooter>
            </AlertDialogContent>
          </AlertDialog>
        </SettingRow>
      </Section>
    </>
  )
}

function SecuritySettings() {
  const live = useFinance((s) => s.mode === 'live')
  const items: { label: string; status: 'done' | 'planned'; detail: string }[] = [
    {
      label: 'Read-only bank access',
      status: 'done',
      detail: 'The app contains no payment or transfer functionality at all.',
    },
    {
      label: 'No banking passwords',
      status: 'done',
      detail: 'You approve access in your bank’s own app; passwords never pass through Lara.',
    },
    {
      label: 'No third-party analytics or trackers',
      status: 'done',
      detail: 'The only network connection is to your own Supabase project (live mode).',
    },
    {
      label: 'Locked-down desktop shell',
      status: 'done',
      detail: 'Strict Content Security Policy; the window can only talk to Supabase.',
    },
    {
      label: 'Sign-in with Supabase Auth',
      status: 'done',
      detail: 'Email + password (min. 10 characters). Sessions refresh automatically.',
    },
    {
      label: 'Row Level Security in the database',
      status: 'done',
      detail: 'Every table only returns your own rows; tested automatically against forged requests.',
    },
    {
      label: 'Real data never cached on this computer',
      status: 'done',
      detail: 'In live mode your transactions stay in the database, not in local storage.',
    },
    {
      label: 'Encrypted bank tokens (server-side)',
      status: 'planned',
      detail: 'Phase 3 — tokens encrypted at rest in a table the app itself cannot read.',
    },
    {
      label: 'Secrets kept on the server',
      status: 'planned',
      detail: 'Phase 3/5 — Open Banking and Claude keys live only in server environment variables.',
    },
    {
      label: 'Two-factor authentication',
      status: 'planned',
      detail: 'Phase 6 — authenticator-app MFA via Supabase.',
    },
  ]
  return (
    <Section title="Security status" description="An honest view of what is protected today and what each phase adds">
      {items.map((i) => (
        <div key={i.label} className="flex gap-3 px-5 py-3.5">
          {i.status === 'done' ? (
            <CircleCheck className="mt-0.5 size-4 shrink-0 text-positive" />
          ) : (
            <CircleDashed className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
          )}
          <div>
            <p className="text-sm font-medium">
              {i.label}{' '}
              {i.status === 'planned' && <span className="ml-1 rounded bg-muted px-1.5 py-0.5 text-[11px] font-normal text-muted-foreground">Planned</span>}
            </p>
            <p className="text-xs text-muted-foreground">{i.detail}</p>
          </div>
        </div>
      ))}
      {!live && (
        <div className="flex gap-3 px-5 py-4 text-xs text-muted-foreground">
          <Info className="mt-0.5 size-4 shrink-0" />
          While you use “this computer only”, your data is kept in Lara’s app storage in your Windows profile. It’s protected by your Windows login but not
          encrypted by the app — use cloud mode for a backed-up, access-controlled database, and keep your PC locked when you’re away.
        </div>
      )}
    </Section>
  )
}
