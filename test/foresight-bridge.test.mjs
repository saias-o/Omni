// Thinks ahead through the real bridge, end to end.
//
//   node --test test/foresight-bridge.test.mjs
//
// A fake Ollama plays the PC's local model. The journal is seeded with a week
// of one habit at the same time of day, so a routine is about to happen: the
// bridge's own tick must review it on the local model, which schedules a
// suggestion through the real tool; the bridge must deliver it to the open,
// idle interface; and the settings endpoint must show it with its facts and
// apply the user's dismissal, silence and switch-off. A user turn that uses a
// tool must add a habit. Nothing reaches the network.

import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { createServer } from 'node:http'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import WebSocket from 'ws'
import { emptyJournal, formatJournal, recordSignal } from '../shared/foresight.mjs'

const SERVER = fileURLToPath(new URL('../bridge/server.mjs', import.meta.url))
const ORIGIN = 'http://localhost:5173'
const DAY = 86_400_000

let dir
let ollama
let ollamaUrl
const asked = []
let bridge

before(async () => {
  dir = mkdtempSync(join(tmpdir(), 'omni-foresight-'))
  ollama = createServer(async (req, res) => {
    if (req.url === '/api/tags') {
      res.writeHead(200, { 'content-type': 'application/json' })
      return res.end(JSON.stringify({ models: [{ name: 'gemma4:e2b' }] }))
    }
    let body = ''
    for await (const chunk of req) body += chunk
    const { messages, tools = [] } = JSON.parse(body)
    asked.push({ messages, tools: tools.map((t) => t.function.name) })
    const last = messages.at(-1)
    const user = messages.find((m) => m.role === 'user')?.content ?? ''
    let message = { content: 'done' }
    if (last.role === 'user' && /^Moment: routine (\S+),/.test(user)) {
      // The review: the model decides to say something, now.
      const routine = /^Moment: routine (\S+),/.exec(user)[1]
      message = { content: '', tool_calls: [{ function: { name: 'schedule_suggestion', arguments: {
        text: 'Traffic is heavy this morning: leave a little early?', at: new Date().toISOString(), routine, because: 'checked traffic' } } }] }
    } else if (last.role === 'user' && /list my workspace/.test(last.content)) {
      message = { content: '', tool_calls: [{ function: { name: 'list_files', arguments: { folder: join(dir, 'workspace') } } }] }
    } else if (last.role === 'tool' && last.tool_name === 'list_files') {
      message = { content: 'It is empty.' }
    }
    res.writeHead(200, { 'content-type': 'application/x-ndjson' })
    res.end(`${JSON.stringify({ message })}\n${JSON.stringify({ done: true })}\n`)
  })
  await new Promise((resolve) => ollama.listen(0, '127.0.0.1', resolve))
  ollamaUrl = `http://127.0.0.1:${ollama.address().port}`

  // A week of the same habit, twenty minutes from now on the clock.
  const journal = emptyJournal()
  journal.sources.habits = true
  const soon = Date.now() + 20 * 60_000
  for (let d = 1; d <= 7; d++) recordSignal(journal, { source: 'habits', key: 'tool:navigate:work', label: 'navigate (Work)', at: soon - d * DAY })
  writeFileSync(join(dir, 'foresight.json'), formatJournal(journal))

  const child = spawn(process.execPath, [SERVER], {
    env: {
      ...process.env,
      OMNI_BRIDGE_PORT: '0',
      OMNI_REMOTE_PORT: '',
      OMNI_WORKSPACE: join(dir, 'workspace'),
      OMNI_INBOX: '',
      OMNI_MEMORY_FILE: join(dir, 'memory.md'),
      OMNI_FORESIGHT_FILE: join(dir, 'foresight.json'),
      OMNI_FORESIGHT_TICK_MS: '1000',
      OMNI_CALENDAR_ICS: '',
      OMNI_LOCAL_URL: ollamaUrl,
      OMNI_LOCAL_MODEL: 'gemma4:e2b',
      OMNI_BRAIN: 'local',
      OMNI_MCP_SERVERS: '',
      OMNI_LANGUAGE: '',
      OMNI_TRACE: '0',
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  })
  bridge = { child, log: '' }
  await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`bridge did not start: ${bridge.log}`)), 15_000)
    const onData = (d) => {
      bridge.log += d
      const m = /bridge listening on ws:\/\/\S+:(\d+)/.exec(bridge.log)
      if (m && !bridge.port) {
        bridge.port = Number(m[1])
        clearTimeout(timer)
        resolve()
      }
    }
    child.stdout.on('data', onData)
    child.stderr.on('data', onData)
    child.once('exit', (code) => reject(new Error(`bridge exited ${code}: ${bridge.log}`)))
  })
})

after(() => {
  bridge?.child.kill()
  ollama.close()
  rmSync(dir, { recursive: true, force: true })
})

async function open() {
  const ws = new WebSocket(`ws://127.0.0.1:${bridge.port}`, { origin: ORIGIN })
  const frames = []
  const waiters = new Set()
  ws.on('message', (raw) => {
    frames.push(JSON.parse(raw.toString()))
    for (const w of [...waiters]) w()
  })
  await new Promise((resolve, reject) => { ws.once('open', resolve); ws.once('error', reject) })
  const until = (match, ms = 15_000) => new Promise((resolve, reject) => {
    const check = () => {
      const hit = frames.find(match)
      if (!hit) return false
      clearTimeout(timer)
      waiters.delete(check)
      resolve(hit)
      return true
    }
    const timer = setTimeout(() => { waiters.delete(check); reject(new Error(`no such frame; got ${JSON.stringify(frames)}\n${bridge.log}`)) }, ms)
    if (!check()) waiters.add(check)
  })
  return { ws, frames, until, send: (msg) => ws.send(JSON.stringify(msg)) }
}

const settings = async (init = {}, origin = ORIGIN) => {
  const response = await fetch(`http://127.0.0.1:${bridge.port}/foresight`, {
    ...init, headers: { ...(origin ? { origin } : {}), ...(init.body ? { 'content-type': 'application/json' } : {}) },
  })
  const text = await response.text()
  return { status: response.status, body: response.headers.get('content-type')?.includes('json') ? JSON.parse(text) : text }
}
const act = (action) => settings({ method: 'POST', body: JSON.stringify(action) })

test('the bridge reviews a routine on the local model, delivers the suggestion to an idle interface and lets the user silence it', async () => {
  const face = await open()
  const frame = await face.until((f) => f.type === 'foresight', 20_000)
  assert.equal(frame.suggestion.text, 'Traffic is heavy this morning: leave a little early?')
  assert.equal(frame.suggestion.because, 'checked traffic')

  // The review was a background turn on the local model with the foresight and web tools only.
  const review = asked.find((a) => a.messages.some((m) => m.role === 'system' && /thinking ahead/.test(m.content)))
  assert.ok(review, 'no review reached the local model')
  assert.deepEqual(review.tools, ['read_routines', 'schedule_suggestion', 'cancel_suggestion', 'web_search', 'web_fetch'])
  assert.match(review.messages[1].content, /"navigate \(Work\)", daily around/)

  // Delivered once, not every minute.
  await new Promise((resolve) => setTimeout(resolve, 2500))
  assert.equal(face.frames.filter((f) => f.type === 'foresight').length, 1)

  const { status, body } = await settings()
  assert.equal(status, 200)
  assert.equal(body.sources.habits, true)
  assert.equal(body.calendar, false)
  assert.equal(body.routines.length, 1)
  assert.equal(body.routines[0].facts.length, 7)
  assert.equal(body.suggestions[0].status, 'delivered')
  assert.equal(body.suggestions[0].facts.length, 7)

  // The card's "don't suggest this again", sent on the socket.
  face.send({ type: 'foresight', action: 'dismiss', id: frame.suggestion.id, silence: true })
  await new Promise((resolve) => setTimeout(resolve, 300))
  const after = (await settings()).body
  assert.equal(after.suggestions[0].status, 'dismissed')
  assert.equal(after.routines[0].silenced, true)
  face.ws.close()
})

test('a tool used in a turn becomes a habit, and switching habits off deletes what was learned', async () => {
  const face = await open()
  face.send({ type: 'ask', text: 'list my workspace', id: 'a1' })
  const done = await face.until((f) => f.type === 'done')
  assert.equal(done.text, 'It is empty.')
  const journal = JSON.parse(readFileSync(join(dir, 'foresight.json'), 'utf8'))
  assert.ok(journal.signals.some((s) => s.key === 'tool:list_files:workspace'), JSON.stringify(journal.signals.map((s) => s.key)))
  // The user's turn saw the same tools as every model, the foresight ones included.
  const turn = asked.find((a) => a.messages.at(-1).content === 'list my workspace')
  assert.ok(turn.tools.includes('select_tools'))
  assert.match(turn.messages[0].content, /foresight = learned routines/)

  const off = await act({ action: 'source', source: 'habits', on: false })
  assert.equal(off.status, 200)
  assert.equal(off.body.sources.habits, false)
  assert.equal(off.body.routines.length + off.body.signals.length + off.body.suggestions.length, 0)
  assert.equal((await act({ action: 'quiet', from: 'late', to: '07:00' })).status, 400)
  face.ws.close()
})

test('the journal is served only to a page of this machine', async () => {
  assert.equal((await settings({}, 'https://attacker.example')).status, 403)
  assert.equal((await settings({}, null)).status, 403)
})
