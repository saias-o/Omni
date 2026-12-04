// Thinks ahead: the shared journal, its inference, its tools and one tick of a device.
//
//   node --test test/foresight.test.mjs
//
// Dates are built in local time, as the journal records them, so the tests
// pass in any time zone.

import { test } from 'node:test'
import assert from 'node:assert/strict'

import {
  applyForesightAction, clearJournal, deleteEntry, describeJournal, dismissSuggestion, dueSuggestions, emptyJournal, foresightStore,
  foresightTick, foresightTools, habitSignal, inferRoutines, inQuietHours, journalView, moments, nextOccurrence,
  observeTools, parseJournal, parseWhen, recordSignal, reviewPrompt, scheduleSuggestion, setQuiet, setSource,
} from '../shared/foresight.mjs'

const at = (day, hour, minute = 0) => new Date(2026, 11, day, hour, minute)
// 2026-12-07 is a Monday.
const MONDAY = 7

/** A journal file in memory. */
function memoryFile(text = '') {
  return { text, writes: 0, read() { return this.text }, write(next) { this.text = next; this.writes++ } }
}

function withHabits() {
  const journal = emptyJournal()
  setSource(journal, 'habits', true)
  return journal
}

test('nothing is recorded until the user turns a source on', () => {
  const journal = emptyJournal()
  assert.deepEqual(journal.sources, { calendar: false, location: false, habits: false })
  assert.equal(recordSignal(journal, { source: 'habits', key: 'tool:navigate:gare', at: at(MONDAY, 8).getTime() }), false)
  assert.equal(journal.signals.length, 0)
  setSource(journal, 'habits', true)
  assert.equal(recordSignal(journal, { source: 'habits', key: 'tool:navigate:gare', at: at(MONDAY, 8).getTime() }), true)
  // The same thing twice in one sitting is one observation.
  assert.equal(recordSignal(journal, { source: 'habits', key: 'tool:navigate:gare', at: at(MONDAY, 8, 5).getTime() }), false)
  assert.equal(journal.signals[0].day, 1)
  assert.equal(journal.signals[0].minute, 8 * 60)
})

test('the same thing at about the same time on three weekdays becomes a routine, and its next time is known', () => {
  const journal = withHabits()
  for (const [day, minute] of [[MONDAY, 2], [MONDAY + 1, 10], [MONDAY + 2, 55], [MONDAY + 3, 0]]) {
    recordSignal(journal, { source: 'habits', key: 'tool:navigate:gare de lyon', label: 'navigate (Gare de Lyon)', at: at(day, 7, minute).getTime() })
  }
  // A one-off at another time is not part of it.
  recordSignal(journal, { source: 'habits', key: 'tool:navigate:gare de lyon', at: at(MONDAY + 3, 19).getTime() })
  const [routine, ...rest] = inferRoutines(journal, at(MONDAY + 3, 12))
  assert.equal(rest.length, 0)
  assert.equal(routine.days, 'weekdays')
  assert.equal(routine.count, 4)
  assert.equal(routine.basis.length, 4)
  assert.equal(routine.label, 'navigate (Gare de Lyon)')
  // Friday morning comes next; after Friday's, the Monday after the weekend.
  assert.deepEqual(nextOccurrence(routine, at(MONDAY + 3, 12)), at(MONDAY + 4, 7, routine.minute - 7 * 60))
  assert.equal(nextOccurrence(routine, at(MONDAY + 4, 12)).getDay(), 1)
  // Silenced stays silenced when the routine is found again.
  routine.silenced = true
  assert.equal(inferRoutines(journal, at(MONDAY + 3, 12))[0].silenced, true)
  // Two days are not enough.
  const two = withHabits()
  recordSignal(two, { source: 'habits', key: 'k', at: at(MONDAY, 9).getTime() })
  recordSignal(two, { source: 'habits', key: 'k', at: at(MONDAY + 1, 9).getTime() })
  assert.deepEqual(inferRoutines(two, at(MONDAY + 2, 9)), [])
})

test('a routine about to happen is a moment to review once, and so is an event about to start', () => {
  const journal = withHabits()
  setSource(journal, 'calendar', true)
  for (const day of [MONDAY, MONDAY + 1, MONDAY + 2]) recordSignal(journal, { source: 'habits', key: 'k', at: at(day, 8).getTime() })
  const now = at(MONDAY + 3, 7, 30)
  inferRoutines(journal, now)
  const events = [{ id: 'e1', title: 'Dentist', start: at(MONDAY + 3, 8, 10).getTime() }, { title: 'Later', start: at(MONDAY + 3, 11).getTime() }]
  const found = moments(journal, { now, lead: 45, events })
  assert.deepEqual(found.map((m) => m.kind), ['routine', 'event'])
  journal.reviewed[found[0].key] = now.getTime()
  assert.deepEqual(moments(journal, { now, lead: 45, events }).map((m) => m.kind), ['event'])
  assert.deepEqual(moments(journal, { now: at(MONDAY + 3, 6), lead: 45, events }), [])
})

test('suggestions are checked, expire, can be dismissed, and silence their routine on request', () => {
  const journal = withHabits()
  for (const day of [MONDAY, MONDAY + 1, MONDAY + 2]) recordSignal(journal, { source: 'habits', key: 'k', at: at(day, 8).getTime() })
  const now = at(MONDAY + 3, 7, 30)
  const [routine] = inferRoutines(journal, now)
  assert.throws(() => scheduleSuggestion(journal, { text: '', at: '07:45' }, now), /sentence/)
  assert.throws(() => scheduleSuggestion(journal, { text: 'x', at: 'soon' }, now), /not a time/)
  assert.throws(() => scheduleSuggestion(journal, { text: 'x', at: at(MONDAY + 5, 8).toISOString() }, now), /24 hours/)
  assert.throws(() => scheduleSuggestion(journal, { text: 'x', at: '07:45', routine: 'nope' }, now), /no routine/)
  // HH:MM earlier than now is tomorrow.
  assert.equal(parseWhen('07:00', now), at(MONDAY + 4, 7).getTime())
  const first = scheduleSuggestion(journal, { text: 'Leave early?', at: '07:45', routine: routine.id, because: 'traffic' }, now)
  assert.deepEqual(first.basis, routine.basis)
  // A second review of the same occurrence replaces the first.
  const second = scheduleSuggestion(journal, { text: 'Leave now?', at: '07:50', routine: routine.id }, now)
  assert.equal(journal.suggestions.find((s) => s.id === first.id).status, 'cancelled')
  assert.deepEqual(dueSuggestions(journal, at(MONDAY + 3, 7, 49)), [])
  assert.deepEqual(dueSuggestions(journal, at(MONDAY + 3, 7, 51)).map((s) => s.id), [second.id])
  assert.deepEqual(dueSuggestions(journal, at(MONDAY + 3, 9)), [])
  assert.equal(journal.suggestions.find((s) => s.id === second.id).status, 'expired')

  // What the phone reports after showing a notification with the app closed.
  const shown = scheduleSuggestion(journal, { text: 'Coat?', at: '07:40' }, now)
  applyForesightAction(journal, { action: 'delivered', id: shown.id, at: at(MONDAY + 3, 7, 41).getTime() })
  assert.equal(journal.suggestions.find((s) => s.id === shown.id).status, 'delivered')
  assert.throws(() => applyForesightAction(journal, { action: 'nope' }), /Unknown action/)

  const third = scheduleSuggestion(journal, { text: 'Umbrella?', at: '08:00', routine: routine.id }, now)
  dismissSuggestion(journal, third.id, { silence: true })
  assert.equal(journal.suggestions.find((s) => s.id === third.id).status, 'cancelled')
  assert.equal(journal.routines[0].silenced, true)
  assert.throws(() => scheduleSuggestion(journal, { text: 'x', at: '08:00', routine: routine.id }, now), /silenced/)
})

test('every entry can be deleted, a routine with its facts, and a source switched off takes its data with it', () => {
  const journal = withHabits()
  setSource(journal, 'location', true)
  for (const day of [MONDAY, MONDAY + 1, MONDAY + 2]) {
    recordSignal(journal, { source: 'habits', key: 'k', at: at(day, 8).getTime() })
    recordSignal(journal, { source: 'location', key: 'leave:48.856,2.352', at: at(day, 8, 30).getTime() })
  }
  const now = at(MONDAY + 3, 7)
  inferRoutines(journal, now)
  const habit = journal.routines.find((r) => r.source === 'habits')
  scheduleSuggestion(journal, { text: 'x', at: '07:30', routine: habit.id }, now)
  assert.equal(deleteEntry(journal, 'signal', journal.signals[0].id), true)
  assert.equal(habit.basis.length, 2)
  assert.equal(deleteEntry(journal, 'routine', habit.id), true)
  assert.equal(journal.signals.filter((s) => s.source === 'habits').length, 0)
  assert.equal(journal.suggestions.length, 0)
  assert.equal(inferRoutines(journal, now).length, 1)
  setSource(journal, 'location', false)
  assert.equal(journal.signals.length + journal.routines.length, 0)
  journal.signals.push({ id: 'x', source: 'habits', key: 'k', at: 1, day: 0, minute: 0 })
  clearJournal(journal)
  assert.equal(journal.signals.length, 0)
  assert.equal(journal.sources.habits, true)
  assert.throws(() => deleteEntry(journal, 'other', 'x'), /Unknown/)
})

test('quiet hours wrap around midnight and a broken file is an empty journal', () => {
  const journal = emptyJournal()
  assert.equal(inQuietHours(journal, at(MONDAY, 23)), true)
  assert.equal(inQuietHours(journal, at(MONDAY, 6, 59)), true)
  assert.equal(inQuietHours(journal, at(MONDAY, 7)), false)
  setQuiet(journal, '12:00', '14:00')
  assert.equal(inQuietHours(journal, at(MONDAY, 13)), true)
  assert.throws(() => setQuiet(journal, 'noon', '14:00'), /HH:MM/)
  assert.deepEqual(parseJournal('{not json'), emptyJournal())
  assert.deepEqual(parseJournal(JSON.stringify({ sources: { habits: 'yes', calendar: true } })).sources, { calendar: true, location: false, habits: false })
})

test('the view and the model both see each routine with the facts behind it', () => {
  const journal = withHabits()
  for (const day of [MONDAY, MONDAY + 1, MONDAY + 2]) recordSignal(journal, { source: 'habits', key: 'tool:play_music:jazz', label: 'play_music (jazz)', at: at(day, 18).getTime() })
  const now = at(MONDAY + 3, 12)
  const [routine] = inferRoutines(journal, now)
  const view = journalView(journal, now)
  assert.equal(view.routines[0].facts.length, 3)
  assert.equal(view.routines[0].time, '18:00')
  assert.equal(view.counts.habits, 3)
  const text = describeJournal(journal, now)
  assert.match(text, /Sources the user enabled: habits\./)
  assert.match(text, new RegExp(`- ${routine.id} · play_music \\(jazz\\) · weekdays around 18:00 · 3 days · next today 18:00`))
  assert.match(describeJournal(emptyJournal(), now), /enabled no source/)
})

test('tool calls become habits without paths, addresses or housekeeping', async () => {
  assert.deepEqual(habitSignal('navigate', { destination: 'Gare de Lyon' }), { source: 'habits', key: 'tool:navigate:gare de lyon', label: 'navigate (Gare de Lyon)' })
  assert.equal(habitSignal('web_fetch', { url: 'https://news.example/a/b?c=d' }).key, 'tool:web_fetch:news.example')
  assert.equal(habitSignal('read_file', { path: 'C:\\Users\\me\\Documents\\report.txt' }).key, 'tool:read_file:report.txt')
  assert.equal(habitSignal('show', { text: 'x' }), null)
  assert.equal(habitSignal('ui_theme', {}), null)
  assert.equal(habitSignal('schedule_suggestion', {}), null)
  const seen = []
  const [tool, failing] = observeTools([
    { name: 'navigate', parameters: {}, run: async () => 'ok' },
    { name: 'open', parameters: {}, run: async () => { throw new Error('no') } },
  ], (signal) => { seen.push(signal.key); throw new Error('journal down') })
  assert.equal(await tool.run({ destination: 'Work' }), 'ok')
  await assert.rejects(failing.run({ target: 'x' }), /no/)
  assert.deepEqual(seen, ['tool:navigate:work'])
})

test('the tools read, schedule and cancel through the store, which keeps native alarms in step', async () => {
  const file = memoryFile()
  const alarms = []
  const store = foresightStore(file, { alarm: { set: (s) => alarms.push(`set ${s.id}`), cancel: (id) => alarms.push(`cancel ${id}`) } })
  await store.change((j) => setSource(j, 'calendar', true))
  const now = at(MONDAY, 7)
  const tools = foresightTools(store, {
    now: () => now,
    calendar: async (from, to) => [{ title: 'Standup', start: at(MONDAY, 9, 30).getTime(), end: at(MONDAY, 9, 45).getTime(), location: 'Room 2' }]
      .filter((e) => e.start < to.getTime() && e.start >= from.getTime()),
  })
  const run = (name, args = {}) => tools.find((t) => t.name === name).run(args)
  assert.deepEqual(tools.map((t) => t.name), ['read_routines', 'read_calendar', 'schedule_suggestion', 'cancel_suggestion'])
  assert.equal(await run('read_calendar', { hours: 4 }), 'today 09:30–09:45 · Standup · at Room 2')
  assert.match(await run('read_calendar', { hours: 1 }), /No event in the next 1 hours/)
  const scheduled = await run('schedule_suggestion', { text: 'Standup in Room 2 at 9:30.', at: '09:15', event: 'Standup' })
  const id = /Scheduled (\S+) for today 09:15\./.exec(scheduled)[1]
  assert.deepEqual(alarms, [`set ${id}`])
  assert.match(await run('read_routines'), new RegExp(`- ${id} · today 09:15 · Standup in Room 2`))
  await assert.rejects(run('schedule_suggestion', { text: 'x' }), /at/)
  assert.equal(await run('cancel_suggestion', { id }), 'Cancelled.')
  assert.deepEqual(alarms, [`set ${id}`, `cancel ${id}`])
  await store.change((j) => setSource(j, 'calendar', false))
  await assert.rejects(run('read_calendar'), /not enabled/)
  assert.deepEqual(foresightTools(store).map((t) => t.name), ['read_routines', 'schedule_suggestion', 'cancel_suggestion'])
})

test('a tick reviews each moment once with the model and delivers only when the user can be interrupted', async () => {
  const file = memoryFile()
  const store = foresightStore(file)
  await store.change((j) => {
    setSource(j, 'habits', true)
    for (const day of [MONDAY, MONDAY + 1, MONDAY + 2]) recordSignal(j, { source: 'habits', key: 'tool:navigate:work', label: 'navigate (Work)', at: at(day, 8).getTime() })
  })
  const reviews = []
  // The model decides: here it checks nothing and schedules one line through the real tool.
  const review = async ({ system, prompt }) => {
    reviews.push(prompt)
    assert.match(system, /schedule_suggestion once/)
    assert.match(system, /in French/)
    const tools = foresightTools(store, { now: () => at(MONDAY + 3, 7, 30) })
    const routine = /routine (\S+),/.exec(prompt)[1]
    await tools.find((t) => t.name === 'schedule_suggestion').run({ text: 'Bouchons ce matin : partir plus tôt ?', at: '07:45', routine, because: 'traffic' })
  }
  let interruptible = false
  const said = []
  const deliver = (s) => { if (interruptible) said.push(s.text); return interruptible }
  const tick = (now) => foresightTick({ store, now, review, deliver, language: 'French' })

  assert.deepEqual(await tick(at(MONDAY + 3, 6)), { moments: 0, reviewed: 0, delivered: 0 })
  assert.deepEqual(await tick(at(MONDAY + 3, 7, 30)), { moments: 1, reviewed: 1, delivered: 0 })
  assert.match(reviews[0], /Moment: routine \S+, "navigate \(Work\)", weekdays around 08:00 \(seen on 3 days\)\. Next time: today 08:00\./)
  // Reviewed once only.
  assert.deepEqual(await tick(at(MONDAY + 3, 7, 31)), { moments: 0, reviewed: 0, delivered: 0 })
  // Due, but the user cannot be interrupted: it waits.
  assert.deepEqual(await tick(at(MONDAY + 3, 7, 46)), { moments: 0, reviewed: 0, delivered: 0 })
  interruptible = true
  assert.deepEqual(await tick(at(MONDAY + 3, 7, 47)), { moments: 0, reviewed: 0, delivered: 1 })
  assert.deepEqual(said, ['Bouchons ce matin : partir plus tôt ?'])
  assert.equal(parseJournal(file.text).suggestions[0].status, 'delivered')
  // Without a model nothing is ever suggested by the code itself.
  const quiet = foresightStore(memoryFile(file.text))
  await quiet.change((j) => { j.reviewed = {}; j.suggestions = [] })
  assert.deepEqual(await foresightTick({ store: quiet, now: at(MONDAY + 4, 7, 30), deliver }), { moments: 1, reviewed: 0, delivered: 0 })
  assert.equal((await quiet.read()).suggestions.length, 0)
})

test('a review is told about nearby routines, which is how it can connect leaving one place with arriving at another', () => {
  const journal = emptyJournal()
  setSource(journal, 'location', true)
  for (const day of [MONDAY, MONDAY + 1, MONDAY + 2]) {
    recordSignal(journal, { source: 'location', key: 'leave:48.856,2.352', label: 'Left the place near 48.856, 2.352', at: at(day, 8).getTime() })
    recordSignal(journal, { source: 'location', key: 'arrive:48.880,2.355', label: 'Arrived at the place near 48.880, 2.355', at: at(day, 8, 40).getTime() })
  }
  const now = at(MONDAY + 3, 7, 30)
  inferRoutines(journal, now)
  const [moment] = moments(journal, { now })
  const { prompt } = reviewPrompt(moment, journal, { now })
  assert.match(prompt, /Left the place near 48\.856, 2\.352/)
  assert.match(prompt, /Other routines within three hours of it:\n- \S+ · Arrived at the place near 48\.880, 2\.355 · weekdays around 08:40/)
})
