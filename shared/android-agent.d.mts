import type { ChatChunk, ChatMessage, Tool } from './agent-loop.mjs'
import type { WebHttp } from './web-tools.mjs'
import type { Calendar, Store } from './foresight.mjs'
export type AndroidRoute = { inference: 'remote' | 'local'; remoteUrl: string | null }
export function androidRoute(settings: { mode: 'auto' | 'remote' | 'local'; devices: string[] }, probe: (url: string) => Promise<Response>): Promise<AndroidRoute>
type Catalogue = { tools: Tool[]; system: string }
/** A blade from show, display or blade (shared/display-tools.mjs). */
export type ShownBlade = { id: string; title: string; kind: 'article' | 'image' | 'gallery' | 'video' | 'embed' | 'pdf' | 'markup' | 'camera'
  url?: string; images?: string[]; html?: string; mode?: 'reader' | 'live'; size: 'compact' | 'tall' | 'wide' | 'full'; hold: 'turn' | 'sticky' }
type PhoneCatalogue = Catalogue & {
  /** Device facts of the phone, for a prompt composed per tool group. */
  facts: string
  /** The prompt for the tools offered; `small` keeps it within on-device Gemma's window. */
  compose(offered?: Tool[], hosts?: string[], small?: boolean): string
}
export type AndroidCatalogue = Catalogue & {
  offer(specs: unknown[], local: boolean): unknown[]
  updateDevice(available: Catalogue): void
  localSystem(): string
}
export function androidCatalogue(phone: PhoneCatalogue, device: Catalogue): AndroidCatalogue
type Chat = (messages: ChatMessage[], tools: unknown[], signal?: AbortSignal) => AsyncIterable<ChatChunk>
export function androidChat(options: {
  inference: 'remote' | 'local'
  catalogue: AndroidCatalogue
  remote: Chat
  local: Chat
  discover(): Promise<Catalogue>
  canFallback?: () => boolean
  onFallback?: (reason: unknown) => unknown
}): { chat: (messages: ChatMessage[], tools: unknown[], signal?: AbortSignal) => AsyncGenerator<ChatChunk>; source(): 'remote' | 'local' }
export function recentFacts(text: string, maxBytes: number): string
export function androidTools(files: {
  status(): Promise<{ root: string; inbox: string; granted: boolean }>
  readMemory(): Promise<{ text: string }>
  writeMemory?(options: { text: string }): Promise<unknown>
  run(options: { name: string; args: Record<string, unknown> }): Promise<{ result: string }>
}, platform?: {
  /** Puts a blade on the interface; an image blade's url is a device path or a web address. */
  show?: (blade: ShownBlade) => unknown
  /**
   * A frame from this device's camera (shared/camera-tools.mjs). Supplied only
   * when the model of this turn can see images; without it `look`, `watch` and
   * the live camera blade are not in the catalogue at all.
   */
  capture?: (request: { mode: 'look' | 'watch'; reason?: string; seconds?: number; when?: 'now' | 'past' })
    => Promise<{ data?: string; mimeType?: string; error?: string }>
  /** Hands one ui_* operation to the interface (shared/ui-tools.mjs). */
  ui?: (op: string, args: unknown) => unknown
  /**
   * The player in the interface (shared/music-tools.mjs). Answers with the
   * sentence the model is given, or throws the reason it could not.
   */
  music?: (op: { op: string; video?: string; playlist?: string; source?: string; action?: string; seconds?: number })
    => Promise<string>
  http?: WebHttp
  /** The Thinks ahead journal and the phone's calendar (shared/foresight.mjs). */
  foresight?: { store: Store; calendar?: Calendar }
  /** The thinking model's whole context in bytes, when it is small. */
  context?: number
  smallContext?: () => boolean
}): Promise<PhoneCatalogue>
