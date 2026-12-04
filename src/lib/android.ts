import { Capacitor, registerPlugin, type PluginListenerHandle } from '@capacitor/core'

export const isAndroid = Capacitor.isNativePlatform() && Capacitor.getPlatform() === 'android'
type Listener = { addListener(event: string, callback: (event: any) => void): Promise<PluginListenerHandle> }

export const OmniLlm = registerPlugin<Listener & {
  load(options: { modelPath: string; backend: string }): Promise<{ loaded: boolean; backend: string }>
  status(): Promise<{ loaded: boolean; modelPath: string; backend: string; busy: boolean }>
  generate(options: { id: string; messages: unknown[]; tools: unknown[] }): Promise<void>
  cancel(): Promise<void>
  unload(): Promise<void>
}>('OmniLlm')

export const OmniModels = registerPlugin<Listener & {
  status(): Promise<{ path: string; size: number; downloading: boolean }>
  download(options: { wifiOnly: boolean; url?: string }): Promise<{ path: string }>
  importModel(): Promise<{ path: string }>
  cancel(): Promise<void>
}>('OmniModels')

export const OmniSpeech = registerPlugin<Listener & {
  start(options: { lang: string }): Promise<void>
  stop(): Promise<void>
  speak(options: { text: string; lang: string }): Promise<{ completed: boolean }>
  stopSpeaking(): Promise<void>
}>('OmniSpeech')

export const OmniFiles = registerPlugin<{
  appendTrace(options: { line: string; maxBytes: number; maxFiles: number }): Promise<{ path: string }>
  status(): Promise<{ granted: boolean; root: string; inbox: string }>
  requestAccess(): Promise<void>
  run(options: { name: string; args: Record<string, unknown> }): Promise<{ result: string }>
  readMemory(): Promise<{ text: string }>
  writeMemory(options: { text: string }): Promise<void>
  saveAttachment(options: { name: string; data: string }): Promise<{ path: string; name: string; size: number }>
  takeShares(): Promise<{ files: Array<{ path: string; name: string; size: number }> }>
  upload(options: { path: string; url: string; token: string }): Promise<{ path: string; name: string; size: number }>
}>('OmniFiles')

export type ForesightPermission = 'location' | 'background' | 'calendar' | 'notifications'
export type ForesightPermissions = Record<ForesightPermission, 'granted' | 'denied' | 'prompt' | 'prompt-with-rationale'>

/**
 * Thinks ahead on the phone (OmniForesightPlugin.kt): the journal file, the
 * location worker, the calendar, and the alarms that deliver suggestions as
 * notifications when the user can be interrupted.
 */
export const OmniForesight = registerPlugin<{
  readJournal(): Promise<{ text: string }>
  writeJournal(options: { text: string }): Promise<void>
  /** Starts or stops the background location worker. */
  configure(options: { location: boolean }): Promise<void>
  /** Place changes the worker recorded since the last call, removed from the native file. */
  takeSignals(): Promise<{ signals: Array<{ id: string; source: 'location'; key: string; label: string; at: number }> }>
  /** What the user did on a notification since the last call. */
  takeActions(): Promise<{ actions: Array<{ action: 'dismiss'; id: string; silence: boolean } | { action: 'delivered'; id: string; at: number }> }>
  schedule(options: { id: string; text: string; due: number; expires: number }): Promise<void>
  cancel(options: { id: string }): Promise<void>
  events(options: { from: number; to: number }): Promise<{ events: Array<{ id: string; title: string; start: number; end: number; location?: string }> }>
  permissions(): Promise<ForesightPermissions>
  request(options: { permission: ForesightPermission }): Promise<ForesightPermissions>
}>('OmniForesight')
