// Routes: the addresses that start a navigation instead of offering one.
//
//   node --test test/
//
// The whole feature is the difference between two URL schemes, so that is
// what these pin. `geo:` and a Maps search link open a pin and wait to be
// tapped; `google.navigation:` and `waze://…&navigate=yes` drive.

import { test } from 'node:test'
import assert from 'node:assert/strict'

import { navigationLinks } from '../shared/navigation.mjs'
import { navigationTools } from '../shared/navigation-tools.mjs'

test('Maps is handed a link that starts turn-by-turn, not a search', () => {
  const link = navigationLinks('12 rue de Rivoli, Paris')
  assert.equal(link.app, 'maps')
  assert.equal(link.package, 'com.google.android.apps.maps')
  assert.equal(link.native, 'google.navigation:q=12%20rue%20de%20Rivoli%2C%20Paris&mode=d')
  assert.match(link.web, /^https:\/\/www\.google\.com\/maps\/dir\/\?api=1&destination=12%20rue/)
  assert.match(link.web, /dir_action=navigate/)
  // Not the scheme that only drops a pin.
  assert.doesNotMatch(link.native, /^geo:/)
})

test('Waze navigates rather than searching, and is only ever driving', () => {
  const link = navigationLinks('la gare de Lyon', { app: 'waze', mode: 'walk' })
  assert.equal(link.app, 'waze')
  assert.equal(link.package, 'com.waze')
  assert.equal(link.native, 'waze://?q=la%20gare%20de%20Lyon&navigate=yes')
  assert.equal(link.web, 'https://waze.com/ul?q=la%20gare%20de%20Lyon&navigate=yes')
  assert.equal(link.mode, 'drive', 'Waze has no walking mode to ask for')
})

test('how you travel reaches both the app and the browser', () => {
  assert.match(navigationLinks('Lyon', { mode: 'walk' }).native, /&mode=w$/)
  assert.match(navigationLinks('Lyon', { mode: 'walk' }).web, /travelmode=walking/)
  assert.match(navigationLinks('Lyon', { mode: 'bike' }).native, /&mode=b$/)
  // Anything else is driving, rather than a refusal the user has to hear about.
  assert.match(navigationLinks('Lyon', { mode: 'teleport' }).native, /&mode=d$/)
  assert.match(navigationLinks('Lyon', { app: 'ferry' }).native, /^google\.navigation:/)
})

test('a destination is required, and it is passed on as given', () => {
  assert.throws(() => navigationLinks('   '), /address or the place/)
  assert.throws(() => navigationLinks('x'.repeat(301)), /too long/)
  // Whitespace is tidied, nothing else: the apps search better than we guess.
  assert.equal(navigationLinks('  chez   Marc  ').destination, 'chez Marc')
})

test('the tool stays small enough for the phone to carry it', () => {
  const [navigate] = navigationTools(async () => 'ok')
  const spec = { type: 'function', function: { name: navigate.name, description: navigate.description, parameters: navigate.parameters } }
  const bytes = new TextEncoder().encode(JSON.stringify(spec)).length
  // 323 bytes as written. The on-device model's whole window is 6,144,
  // shared with the conversation, and this is paid on every step of every
  // turn in its group — so the ceiling is here to be noticed if a field or a
  // sentence is ever added without weighing it.
  assert.ok(bytes < 350, `the navigate schema is ${bytes} bytes`)
  assert.equal(navigate.parameters.required.length, 1)
  // The long explanation is a guide, which only a large model is ever sent.
  assert.ok(navigate.guide.length > 400)
})

test('the device is handed the link, and its answer is what the model is told', async () => {
  const seen = []
  const [navigate] = navigationTools(async (link) => {
    seen.push(link)
    return `Navigating to ${link.destination} in Maps.`
  })
  assert.equal(await navigate.run({ destination: 'Orly' }), 'Navigating to Orly in Maps.')
  assert.equal(seen[0].native, 'google.navigation:q=Orly&mode=d')
  await assert.rejects(navigate.run({}), /address or the place/)
})
