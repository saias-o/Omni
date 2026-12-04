/**
 * Thinks ahead in the interface: where the journal is, for the settings
 * screen, and the phone's own minute-by-minute loop.
 *
 * On a PC the journal belongs to the bridge and is reached through its
 * local-only /foresight endpoint. On the phone it is a private file of the
 * app (OmniForesightPlugin.kt), changed here with the same shared rules, and
 * reviewed by Gemma on the phone itself. Either way the screen is the same.
 */
import { BRIDGE_HTTP_URL } from '../config'
import {
  applyForesightAction, foresightStore, foresightTick, journalView, recordSignal,
  type Calendar, type ForesightAction, type JournalView, type Source, type Store,
} from '../../shared/foresight.mjs'
import { isAndroid, OmniForesight, type ForesightPermission, type ForesightPermissions } from './android'
import { desktopPairingAvailable } from './devicePairingClient'

export type ForesightState = JournalView & {
  /** Whether this device has a calendar to read and a position to learn from. */
  calendar: boolean
  location: boolean
  permissions?: ForesightPermissions
}

export type ForesightBackend = {
  android: boolean
  load(): Promise<ForesightState>
  act(action: ForesightAction): Promise<ForesightState>
}

async function request(init?: RequestInit): Promise<ForesightState> {
  const response = await fetch(new URL('/foresight', BRIDGE_HTTP_URL), {
    ...init, cache: 'no-store', redirect: 'error', signal: AbortSignal.timeout(10_000),
  }).catch(() => { throw new Error('Thinks ahead is unavailable: the bridge does not answer.') })
  const data = await response.json().catch(() => null)
  if (!response.ok || !data?.sources) throw new Error(data?.error ?? 'Thinks ahead is unavailable on this device.')
  return data
}

const desktop: ForesightBackend = {
  android: false,
  load: () => request(),
  act: (action) => request({ method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(action) }),
}

let phone: { store: Store; calendar: Calendar } | null = null

/** The phone's journal, with its alarms kept in step, and its calendar. */
export function phoneForesight() {
  phone ??= {
    store: foresightStore({
      read: async () => (await OmniForesight.readJournal()).text,
      write: (text) => OmniForesight.writeJournal({ text }),
    }, {
      alarm: {
        set: (s) => OmniForesight.schedule({ id: s.id, text: s.text, due: s.due, expires: s.expires }),
        cancel: (id) => OmniForesight.cancel({ id }),
      },
    }),
    calendar: async (from, to) => (await OmniForesight.events({ from: from.getTime(), to: to.getTime() })).events,
  }
  return phone
}

/** What the worker and the notifications left for the journal while the app was closed. */
async function importNative(): Promise<void> {
  const { store } = phoneForesight()
  const [{ signals }, { actions }] = await Promise.all([OmniForesight.takeSignals(), OmniForesight.takeActions()])
  if (!signals.length && !actions.length) return
  await store.change((journal) => {
    for (const signal of signals) recordSignal(journal, signal)
    for (const action of actions) {
      try { applyForesightAction(journal, action) } catch { /* a suggestion deleted since */ }
    }
  })
}

/** Android permissions a source needs. Notifications for every one: that is how a suggestion arrives. */
const NEEDS: Record<Source, ForesightPermission[]> = {
  location: ['notifications', 'location', 'background'],
  calendar: ['notifications', 'calendar'],
  habits: ['notifications'],
}

async function phoneState(): Promise<ForesightState> {
  return { ...journalView(await phoneForesight().store.read()), calendar: true, location: true, permissions: await OmniForesight.permissions() }
}

const android: ForesightBackend = {
  android: true,
  async load() {
    await importNative()
    return phoneState()
  },
  async act(action) {
    if (action.action === 'source' && action.on) {
      for (const permission of NEEDS[action.source]) {
        // Background location is asked after the foreground one, as Android requires.
        if ((await OmniForesight.permissions())[permission] !== 'granted') await OmniForesight.request({ permission })
      }
    }
    await phoneForesight().store.change((journal) => applyForesightAction(journal, action))
    if (action.action === 'source' && action.source === 'location') await OmniForesight.configure({ location: action.on })
    return phoneState()
  },
}

/** The journal this interface can show, or null when it can reach none. */
export function foresightBackend(): ForesightBackend | null {
  if (isAndroid) return android
  return desktopPairingAvailable() ? desktop : null
}

/** The language a phone suggestion is written in, as the review prompt names it. */
function language(): string | undefined {
  try { return new Intl.DisplayNames(['en'], { type: 'language' }).of(navigator.language.split('-')[0]) } catch { return undefined }
}

type Review = (review: { system: string; prompt: string }) => Promise<unknown>

/**
 * The phone's Thinks ahead loop while the app is open: bring in what the
 * worker recorded, re-infer, and review what is coming with the phone's own
 * model. Delivery is native (alarms and notifications), so it also happens
 * with the app closed. Returns the function that stops the loop.
 */
export function startPhoneForesight(review: Review): () => void {
  if (!isAndroid) return () => {}
  const { store, calendar } = phoneForesight()
  let running = false
  const tick = async () => {
    if (running || document.visibilityState !== 'visible') return
    running = true
    try {
      await importNative()
      await foresightTick({
        store, calendar, language: language(), review,
        onError: (error) => console.warn('[omni] thinks ahead:', error),
      })
    } catch (error) {
      console.warn('[omni] thinks ahead:', error)
    } finally { running = false }
  }
  // The worker follows the journal's switch, including after a reinstall or an update.
  void store.read().then((journal) => OmniForesight.configure({ location: journal.sources.location })).catch(() => {})
  void tick()
  const timer = window.setInterval(() => void tick(), 60_000)
  document.addEventListener('visibilitychange', tick)
  return () => {
    window.clearInterval(timer)
    document.removeEventListener('visibilitychange', tick)
  }
}
