import { create } from 'zustand'
import { toast } from 'sonner'
import { useFinance } from './financeStore'

/** Real data must never mix with the fictional sample data. */
function blockedBySample(): boolean {
  if (!useFinance.getState().sampleData) return false
  toast.info('Sample data is loaded', {
    description: 'Remove the sample data first, so your real figures never mix with fictional ones.',
    action: { label: 'Remove sample data', onClick: () => useFinance.getState().clearSampleData() },
  })
  return true
}
import type { AssistantAnswer } from '@/domain/assistant'

export interface ChatMessage {
  id: string
  role: 'user' | 'assistant'
  text: string
  answer?: AssistantAnswer
  at: string
}

/** Transient UI state shared across pages (not persisted to disk). */
interface UIState {
  openTransactionId: string | null
  addTransactionOpen: boolean
  chat: ChatMessage[]
  /** Statement import dialog: closed (null) or open with an optional preselected account. */
  importDialog: { accountId?: string } | null
  openImport: (accountId?: string) => void
  closeImport: () => void
  openTransaction: (id: string | null) => void
  setAddTransactionOpen: (open: boolean) => void
  pushChat: (m: ChatMessage) => void
  clearChat: () => void
}

export const useUI = create<UIState>()((set) => ({
  openTransactionId: null,
  addTransactionOpen: false,
  chat: [],
  importDialog: null,
  openImport: (accountId) => {
    if (!blockedBySample()) set({ importDialog: { accountId } })
  },
  closeImport: () => set({ importDialog: null }),
  openTransaction: (id) => set({ openTransactionId: id }),
  setAddTransactionOpen: (open) => {
    if (open && blockedBySample()) return
    set({ addTransactionOpen: open })
  },
  pushChat: (m) => set((s) => ({ chat: [...s.chat, m] })),
  clearChat: () => set({ chat: [] }),
}))
