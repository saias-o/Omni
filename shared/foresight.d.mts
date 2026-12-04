import type { Tool } from './agent-loop.mjs'

export type Source = 'calendar' | 'location' | 'habits'
export type CalendarEvent = { id?: string; title: string; start: number; end?: number; location?: string }
export type Calendar = (from: Date, to: Date) => Promise<CalendarEvent[]>
export type Suggestion = {
  id: string; text: string; due: number; expires: number; created: number; routine?: string; event?: string
  because: string; basis: string[]; status: 'scheduled' | 'delivered' | 'dismissed' | 'expired' | 'cancelled'
}
export type Journal = {
  version: 1
  sources: Record<Source, boolean>
  quiet: { from: string; to: string }
  signals: Array<{ id: string; source: Source; key: string; label: string; at: number; day: number; minute: number }>
  routines: Array<{ id: string; source: Source; key: string; label: string; days: string | number[]; minute: number; count: number; basis: string[]; silenced: boolean }>
  suggestions: Suggestion[]
  reviewed: Record<string, number>
}
export type Fact = { id: string; source: Source; label: string; at: number }
export type JournalView = {
  sources: Record<Source, boolean>
  quiet: { from: string; to: string }
  counts: Record<Source, number>
  routines: Array<{ id: string; source: Source; label: string; days: string | number[]; time: string; count: number; silenced: boolean; next: number | null; facts: Fact[] }>
  suggestions: Array<{ id: string; text: string; due: number; status: Suggestion['status']; routine: string | null; event: string | null; because: string; facts: Fact[] }>
  signals: Fact[]
}
export type ForesightAction =
  | { action: 'source'; source: Source; on: boolean }
  | { action: 'quiet'; from: string; to: string }
  | { action: 'delete'; kind: 'signal' | 'routine' | 'suggestion'; id: string }
  | { action: 'clear' }
  | { action: 'dismiss'; id: string; silence?: boolean }
  | { action: 'silence'; id: string; silenced?: boolean }
  | { action: 'delivered'; id: string; at?: number }
export type Signal = { source: Source; key: string; label?: string; at?: number; id?: string }
export type JournalFile = { read(): Promise<string> | string; write(text: string): unknown }
export type Store = { read(): Promise<Journal>; change<T>(edit: (journal: Journal) => T | Promise<T>): Promise<T> }

export const SOURCES: Source[]
export const FORESIGHT_TOOLS: Set<string>
export function emptyJournal(): Journal
export function parseJournal(text: string): Journal
export function recordSignal(journal: Journal, signal: Signal): boolean
export function applyForesightAction(journal: Journal, action: ForesightAction): unknown
export function journalView(journal: Journal, now?: Date): JournalView
export function describeDays(days: string | number[]): string
export function foresightStore(file: JournalFile, options?: { alarm?: { set(suggestion: Suggestion): unknown; cancel(id: string): unknown } }): Store
export function foresightTools(store: Store, options?: { calendar?: Calendar; now?: () => Date }): Tool[]
export function observeTools<T extends Tool>(tools: T[], observe: (signal: Signal) => unknown): T[]
export function foresightTick(options: {
  store: Store; calendar?: Calendar; lead?: number; now?: Date; language?: string
  review?: (review: { system: string; prompt: string; moment: unknown }) => Promise<unknown>
  deliver?: (suggestion: Suggestion) => Promise<boolean> | boolean
  onError?: (error: unknown) => void
}): Promise<{ moments: number; reviewed: number; delivered: number }>
