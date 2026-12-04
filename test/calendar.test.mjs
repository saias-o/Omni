// The PC's calendar for Thinks ahead: iCalendar read from a file or an address.
//
//   node --test test/calendar.test.mjs

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { icsCalendar, icsTime, occurrences, parseIcs } from '../bridge/calendar.mjs'

const local = (y, mo, d, h = 0, mi = 0) => new Date(y, mo - 1, d, h, mi).getTime()

const ICS = [
  'BEGIN:VCALENDAR',
  'BEGIN:VEVENT',
  'UID:standup',
  'SUMMARY:Stand',
  '  up',
  'LOCATION:Room 2\\, floor 3',
  'DTSTART:20261207T093000',
  'DTEND:20261207T094500',
  'RRULE:FREQ=WEEKLY;BYDAY=MO,WE,FR;UNTIL=20261231T235959Z',
  'EXDATE:20261209T093000',
  'END:VEVENT',
  'BEGIN:VEVENT',
  'UID:dentist',
  'SUMMARY:Dentist',
  'DTSTART:20261208T081000Z',
  'END:VEVENT',
  'BEGIN:VEVENT',
  'UID:gone',
  'SUMMARY:Cancelled',
  'STATUS:CANCELLED',
  'DTSTART:20261208T100000',
  'END:VEVENT',
  'BEGIN:VEVENT',
  'SUMMARY:Gym',
  'DTSTART:20261201T183000',
  'RRULE:FREQ=DAILY;INTERVAL=2;COUNT=4',
  'END:VEVENT',
  'END:VCALENDAR',
].join('\r\n')

test('events are read with folded lines, escapes and cancellations', () => {
  const events = parseIcs(ICS)
  assert.deepEqual(events.map((e) => e.title), ['Stand up', 'Dentist', 'Gym'])
  assert.equal(events[0].location, 'Room 2, floor 3')
  assert.equal(icsTime('20261208T081000Z'), Date.UTC(2026, 11, 8, 8, 10))
  assert.ok(Number.isNaN(icsTime('tomorrow')))
})

test('daily and weekly repeats are expanded, with their exceptions and their end', () => {
  const events = parseIcs(ICS)
  const week = occurrences(events, local(2026, 12, 7), local(2026, 12, 14))
  assert.deepEqual(week.filter((e) => e.title === 'Stand up').map((e) => new Date(e.start).getDate()), [7, 11])
  assert.equal(week.find((e) => e.title === 'Stand up').end - week.find((e) => e.title === 'Stand up').start, 15 * 60_000)
  assert.deepEqual(occurrences(events, local(2026, 11, 30), local(2026, 12, 31)).filter((e) => e.title === 'Gym').map((e) => new Date(e.start).getDate()), [1, 3, 5, 7])
  assert.equal(occurrences(events, local(2027, 1, 1), local(2027, 1, 8)).filter((e) => e.title === 'Stand up').length, 0)
})

test('the calendar primitive reads files and addresses, and keeps them ten minutes', async () => {
  assert.equal(icsCalendar(''), undefined)
  let fetched = 0
  let clock = 0
  const calendar = icsCalendar('webcal://calendar.example/me.ics, C:/cal/home.ics', {
    fetchImpl: async (url) => { fetched++; assert.equal(url, 'https://calendar.example/me.ics'); return { ok: true, text: async () => ICS } },
    read: async (path) => { assert.equal(path, 'C:/cal/home.ics'); return 'BEGIN:VEVENT\r\nSUMMARY:Home\r\nDTSTART:20261208T200000\r\nEND:VEVENT' },
    now: () => clock,
  })
  const events = await calendar(new Date(local(2026, 12, 8)), new Date(local(2026, 12, 9)))
  assert.deepEqual(events.map((e) => e.title), ['Dentist', 'Home'])
  await calendar(new Date(local(2026, 12, 8)), new Date(local(2026, 12, 9)))
  assert.equal(fetched, 1)
  clock = 11 * 60_000
  await calendar(new Date(local(2026, 12, 8)), new Date(local(2026, 12, 9)))
  assert.equal(fetched, 2)
  const failing = icsCalendar('https://calendar.example/x.ics', { fetchImpl: async () => ({ ok: false, status: 404 }) })
  await assert.rejects(failing(new Date(), new Date()), /answered 404/)
})
