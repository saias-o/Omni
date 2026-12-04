/**
 * Thinks ahead on this PC: the journal file, the reviews and the delivery.
 *
 * The rules are shared/foresight.mjs. This file supplies what is the PC's:
 * where the journal lives, its calendar (calendar.mjs), the model a review
 * runs on and the interfaces a suggestion can be said in.
 *
 * A review is a background turn nobody asked for, so it runs only on this
 * PC's own model (Ollama or the SAIAS profile behind OMNI_LOCAL_*), never on
 * Claude: the routines it reads stay on the device. With no local model there
 * is no review, and nothing is suggested.
 */
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { foresightStore, foresightTick, foresightTools, inQuietHours, recordSignal } from '../shared/foresight.mjs'
import { webTools } from '../shared/web-tools.mjs'
import { icsCalendar } from './calendar.mjs'
import { webExchange } from './net.mjs'

export function foresightConfig(env = process.env) {
  return {
    file: resolve(env.OMNI_FORESIGHT_FILE?.trim() || join(homedir(), '.omni', 'foresight.json')),
    calendar: env.OMNI_CALENDAR_ICS ?? '',
    lead: Math.max(5, Math.min(240, Number(env.OMNI_FORESIGHT_LEAD_MIN) || 45)),
    // 0 turns the background off (reviews and delivery); the tools stay.
    tickMs: env.OMNI_FORESIGHT_TICK_MS === '0' ? 0 : Math.max(1_000, Number(env.OMNI_FORESIGHT_TICK_MS) || 60_000),
  }
}

/** The journal on disk, written whole through a temporary file so a crash never leaves half of it. */
export function journalFile(path) {
  return {
    read: () => (existsSync(path) ? readFileSync(path, 'utf8') : ''),
    write(text) {
      mkdirSync(dirname(path), { recursive: true })
      const temp = `${path}.${process.pid}.tmp`
      writeFileSync(temp, text)
      renameSync(temp, path)
    },
  }
}

/**
 * @param {object} options
 * @param {ReturnType<typeof foresightConfig>} [options.config]
 * @param {{ available(): Promise<boolean>, turn(text: string, options: object): Promise<string> }} [options.local]
 *   The PC's own model; reviews need it.
 * @param {string} [options.language]  The language suggestions are written in.
 * @param {(event: string, data?: object) => unknown} [options.trace]
 */
export function createForesight({ config = foresightConfig(), local, language, trace = () => {}, calendar, http = webExchange } = {}) {
  const store = foresightStore(journalFile(config.file))
  calendar ??= icsCalendar(config.calendar)
  /** Connected interfaces: each says whether its user can be interrupted, and how to tell them. */
  const listeners = new Set()
  let timer = null
  let running = null

  const review = local && (async ({ system, prompt, moment }) => {
    if (!(await local.available())) {
      void trace('foresight.review.skipped', { moment: moment.key, reason: 'no local model' })
      return
    }
    void trace('foresight.review', { moment: moment.key, prompt })
    // The web lets it check what is live (traffic, weather); the store is the only thing it can change.
    const tools = [...foresightTools(store, { calendar }), ...webTools(http, { limit: 2500 })]
    const said = await local.turn(prompt, { system, tools, maxSteps: 5 })
    void trace('foresight.review.end', { moment: moment.key, said })
  })

  const deliver = async (suggestion) => {
    for (const listener of listeners) {
      if (!listener.interruptible()) continue
      listener.deliver(suggestion)
      void trace('foresight.delivered', { id: suggestion.id })
      return true
    }
    return false
  }

  async function tick(now = new Date()) {
    running ??= foresightTick({
      store, calendar, lead: config.lead, now, language, review, deliver,
      onError: (error) => { console.warn(`[omni] thinks ahead: ${error?.message ?? error}`) },
    }).finally(() => { running = null })
    return running
  }

  return {
    store,
    calendar,
    file: config.file,
    /** Record a habit, if the user allowed habits. */
    observe: (signal) => store.change((journal) => recordSignal(journal, signal)),
    /**
     * An interface that can be told a suggestion. Returns the function that removes it.
     * @param {{ interruptible(): boolean, deliver(suggestion: object): void }} listener
     */
    attach(listener) {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    quiet: async (now = new Date()) => inQuietHours(await store.read(), now),
    tick,
    start() {
      if (!config.tickMs || timer) return
      timer = setInterval(() => { void tick() }, config.tickMs)
      timer.unref?.()
    },
    stop() { clearInterval(timer); timer = null },
  }
}
