/**
 * The PC's calendar for Thinks ahead: iCalendar files or addresses the user names.
 *
 * A PC has no calendar of its own to ask, but every calendar service exports
 * iCalendar (Google's "secret address in iCal format", Outlook's published
 * calendar, a .ics file synchronised to disk). OMNI_CALENDAR_ICS names one or
 * more, comma separated. They are read when a tool or a review asks, kept ten
 * minutes, and never copied into the journal.
 *
 * Only what a suggestion needs is understood: start, end, title, place, and
 * daily or weekly repeats (INTERVAL, BYDAY, UNTIL, COUNT, EXDATE). Anything
 * rarer is read as its first occurrence.
 */
import { readFile } from 'node:fs/promises'

const DAY = 86_400_000
const BYDAY = { SU: 0, MO: 1, TU: 2, WE: 3, TH: 4, FR: 5, SA: 6 }

/** Lines unfolded (RFC 5545 §3.1) and split into name, parameters and value. */
function properties(block) {
  return block.replace(/\r?\n[ \t]/g, '').split(/\r?\n/).filter(Boolean).map((line) => {
    const colon = line.indexOf(':')
    const head = line.slice(0, colon)
    const [name, ...params] = head.split(';')
    return { name: name.toUpperCase(), params: params.join(';'), value: line.slice(colon + 1) }
  })
}

const unescape = (text) => text.replace(/\\n/gi, ' ').replace(/\\([,;\\])/g, '$1').trim()

/** An iCalendar date or date-time. A floating or TZID time is read as local time, which is what this PC is in. */
export function icsTime(value) {
  const m = /^(\d{4})(\d{2})(\d{2})(?:T(\d{2})(\d{2})(\d{2})?(Z)?)?$/.exec(String(value).trim())
  if (!m) return NaN
  const [, y, mo, d, h = '0', mi = '0', s = '0', z] = m
  return z ? Date.UTC(+y, +mo - 1, +d, +h, +mi, +s) : new Date(+y, +mo - 1, +d, +h, +mi, +s).getTime()
}

/** The events of one iCalendar document, repeats not yet expanded. */
export function parseIcs(text) {
  const events = []
  for (const [, block] of String(text).matchAll(/BEGIN:VEVENT\r?\n([\s\S]*?)END:VEVENT/g)) {
    const event = { exdates: [] }
    for (const { name, value } of properties(block)) {
      if (name === 'UID') event.id = value.trim()
      else if (name === 'SUMMARY') event.title = unescape(value)
      else if (name === 'LOCATION') event.location = unescape(value)
      else if (name === 'DTSTART') event.start = icsTime(value)
      else if (name === 'DTEND') event.end = icsTime(value)
      else if (name === 'RRULE') event.rrule = Object.fromEntries(value.split(';').map((part) => part.split('=')))
      else if (name === 'EXDATE') event.exdates.push(...value.split(',').map(icsTime))
      else if (name === 'STATUS') event.cancelled = value.trim().toUpperCase() === 'CANCELLED'
    }
    if (Number.isFinite(event.start) && !event.cancelled) events.push({ title: '(untitled)', ...event })
  }
  return events
}

/** Every occurrence of the events that overlaps [from, to). */
export function occurrences(events, from, to) {
  const out = []
  for (const event of events) {
    const length = Number.isFinite(event.end) ? event.end - event.start : 0
    const push = (start) => {
      if (start < to && start + length >= from && !event.exdates.includes(start)) {
        out.push({ id: `${event.id ?? event.title}@${start}`, title: event.title, start, end: start + length, ...(event.location ? { location: event.location } : {}) })
      }
    }
    const rule = event.rrule
    if (!rule || !['DAILY', 'WEEKLY'].includes(rule.FREQ)) { push(event.start); continue }
    const interval = Math.max(1, Number(rule.INTERVAL) || 1)
    const until = rule.UNTIL ? icsTime(rule.UNTIL) : Infinity
    const count = Number(rule.COUNT) || Infinity
    const first = new Date(event.start)
    const days = rule.FREQ === 'WEEKLY' && rule.BYDAY
      ? rule.BYDAY.split(',').map((d) => BYDAY[d.slice(-2)]).filter((d) => d !== undefined)
      : rule.FREQ === 'WEEKLY' ? [first.getDay()] : null
    let n = 0
    // Walk day by day in local time, so a repeat keeps its clock time across a change of daylight saving.
    for (let i = 0; n < count; i++) {
      const date = new Date(first.getFullYear(), first.getMonth(), first.getDate() + i, first.getHours(), first.getMinutes(), first.getSeconds())
      const start = date.getTime()
      if (start > until || start >= to) break
      const index = rule.FREQ === 'DAILY' ? i : Math.floor((i + first.getDay()) / 7)
      if (index % interval !== 0) continue
      if (days && !days.includes(date.getDay())) continue
      n++
      if (start + length >= from - DAY) push(start)
    }
  }
  return out.sort((a, b) => a.start - b.start)
}

/**
 * The calendar primitive over the configured sources, or undefined when there is none.
 *
 * @param {string} list  OMNI_CALENDAR_ICS: paths or https addresses, comma separated.
 */
export function icsCalendar(list, { fetchImpl = fetch, read = (path) => readFile(path, 'utf8'), ttlMs = 10 * 60_000, now = Date.now } = {}) {
  const sources = String(list ?? '').split(',').map((s) => s.trim()).filter(Boolean)
  if (!sources.length) return undefined
  let cached = null
  const load = async () => {
    if (cached && now() - cached.at < ttlMs) return cached.events
    const texts = await Promise.all(sources.map(async (source) => {
      if (/^webcals?:\/\//i.test(source) || /^https?:\/\//i.test(source)) {
        const url = source.replace(/^webcal/i, 'https')
        const response = await fetchImpl(url, { signal: AbortSignal.timeout(15_000), redirect: 'follow' })
        if (!response.ok) throw new Error(`the calendar at ${new URL(url).hostname} answered ${response.status}`)
        return response.text()
      }
      return read(source)
    }))
    cached = { at: now(), events: texts.flatMap(parseIcs) }
    return cached.events
  }
  return async (from, to) => occurrences(await load(), from.getTime(), to.getTime())
}
