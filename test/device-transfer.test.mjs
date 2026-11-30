import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { remoteDeviceTools as serverTools } from '../bridge/device-tools.mjs'
import { remoteDeviceTools } from '../shared/device-agent.mjs'
import { androidCatalogue, androidChat, androidRoute, androidTools, recentFacts } from '../shared/android-agent.mjs'
import { boundedChat, fitContext, LOCAL_CONTEXT_BYTES } from '../shared/context-window.mjs'
import { createInference, MAX_TOOLS } from '../bridge/inference.mjs'
import { agentTurn } from '../shared/agent-loop.mjs'
import { remoteChat } from '../shared/remote-chat.mjs'
import { copyExclusive } from '../bridge/move-file.mjs'
import { DISPLAY_TOOLS } from '../shared/display-tools.mjs'
import { NAVIGATION_TOOLS } from '../shared/navigation-tools.mjs'
import { chromeTools } from '../bridge/chrome.mjs'

let dir, child, url
before(async () => {
  dir = await mkdtemp(join(tmpdir(), 'omni-device-transfer-'))
  child = spawn(process.execPath, [fileURLToPath(new URL('../bridge/server.mjs', import.meta.url))], {
    env: { ...process.env, OMNI_BRIDGE_PORT: '0', OMNI_REMOTE_PORT: '',
      OMNI_WORKSPACE: join(dir, 'workspace'), OMNI_INBOX: '',
      OMNI_FILE_ROOTS: dir, OMNI_ALLOW_WRITES: '1', OMNI_BRAIN: 'claude' },
    stdio: ['ignore', 'pipe', 'pipe'],
  })
  url = await new Promise((resolve, reject) => {
    let log = ''
    const timer = setTimeout(() => reject(new Error(log || 'Bridge startup timeout')), 15_000)
    const data = (chunk) => {
      log += chunk
      const match = /bridge listening on ws:\/\/\S+:(\d+)/.exec(log)
      if (match) { clearTimeout(timer); resolve(`http://127.0.0.1:${match[1]}`) }
    }
    child.stdout.on('data', data)
    child.stderr.on('data', data)
    child.once('exit', (code) => { clearTimeout(timer); reject(new Error(`Bridge exited ${code}: ${log}`)) })
  })
})
after(async () => {
  if (child && child.exitCode === null) {
    const stopped = new Promise((resolve) => child.once('exit', resolve))
    child.kill()
    await stopped
  }
  if (dir) await rm(dir, { recursive: true, force: true })
})

test('Android agent transfers an attachment through existing upload, moves it on the device and verifies the bytes', async () => {
  const phonePath = '/data/user/0/dev.saias_omni.app/files/inbox/photo.png'
  const bytes = Buffer.from([137, 80, 78, 71, 0, 255, 42, 13, 10])
  const images = join(dir, 'sandr', 'Images')
  const target = join(images, 'photo.png')
  await mkdir(images, { recursive: true })
  let uploads = 0
  const files = {
    status: async () => ({ root: '/storage/emulated/0', inbox: '/data/user/0/dev.saias_omni.app/files/inbox', granted: true }),
    readMemory: async () => ({ text: '' }),
    run: async () => { throw new Error('device paths must never reach the Android file tools') },
    upload: async (input) => {
      assert.deepEqual(input, { path: phonePath, url, token: 'paired-token' })
      uploads++
      const result = await fetch(`${url}/upload?name=photo.png`, { method: 'POST', body: bytes })
      assert.equal(result.status, 200)
      return result.json()
    },
  }
  const phone = await androidTools(files, { show: () => {}, http: async () => ({}) })
  const device = await remoteDeviceTools(fetch, url, files, () => 'paired-token')
  assert.ok(phone.tools.length + device.tools.length <= MAX_TOOLS, 'The combined Android tool manifest must fit inference validation')
  const steps = []
  let received
  const infer = createInference({ query: ({ prompt, options }) => {
    const input = JSON.parse(prompt)
    assert.deepEqual(options.tools, []) // Inference itself still has no desktop tools.
    const last = input.messages.at(-1)
    let answer
    switch (steps.length) {
      case 0:
        assert.ok(input.available_phone_tools.some((t) => t.function.name === 'upload_to_device'))
        assert.ok(input.available_phone_tools.some((t) => t.function.name === 'device_move_file'))
        assert.match(input.messages[0].content, /Écritures device : autorisées/)
        answer = { content: '', calls: [{ name: 'device_list_files', arguments: { folder: images } }] }
        break
      case 1:
        assert.equal(last.tool_name, 'device_list_files')
        answer = { content: '', calls: [{ name: 'upload_to_device', arguments: { path: phonePath } }] }
        break
      case 2:
        received = JSON.parse(last.content).path
        answer = { content: '', calls: [{ name: 'device_move_file', arguments: { from: received, to: target } }] }
        break
      case 3:
        assert.equal(last.content, 'Moved.')
        answer = { content: '', calls: [{ name: 'device_list_files', arguments: { folder: images } }] }
        break
      default:
        assert.match(last.content, /photo\.png \(9 bytes\)/)
        answer = { content: 'Le fichier est dans votre dossier Images sur le device.', calls: [] }
    }
    steps.push(answer)
    return (async function* () { yield { type: 'result', subtype: 'success', structured_output: answer } })()
  } })
  const text = await agentTurn(`Mets cette pièce jointe dans sandr/Images sur le device : ${phonePath}`, {
    tools: [...phone.tools, ...device.tools], system: `${phone.system}\n${device.system}`, maxSteps: 8,
    chat: (messages, tools, signal) => remoteChat(async (_url, init) => Response.json(await infer(JSON.parse(init.body), signal)), url, messages, tools, signal),
  })
  assert.equal(text, 'Le fichier est dans votre dossier Images sur le device.')
  assert.equal(uploads, 1)
  assert.deepEqual(await readFile(target), bytes)
  await assert.rejects(readFile(received), { code: 'ENOENT' })
  assert.equal(steps.length, 5)
})

test('Gemma selects and uses device tools through the bridge while inference stays on the phone', async () => {
  const calls = []
  const tracked = async (url, init) => {
    calls.push(new URL(url).pathname)
    return fetch(url, init)
  }
  const route = await androidRoute({ mode: 'device', devices: [url] }, (url) => tracked(url + '/health'))
  assert.deepEqual(route, { inference: 'device', remoteUrl: url })
  const input = join(dir, 'local-model.txt'), image = join(dir, 'local-model.png')
  await writeFile(input, 'device result. '.repeat(300))
  const device = await remoteDeviceTools(tracked, route.remoteUrl, {}, () => '', undefined, undefined, () => true)
  const shown = []
  const phone = await androidTools({
    status: async () => ({ granted: true, root: '/storage/emulated/0', inbox: '/phone/inbox' }),
    readMemory: async () => ({ text: '' }),
  }, { http: () => {}, show: (blade) => shown.push(blade), context: LOCAL_CONTEXT_BYTES })
  const catalogue = androidCatalogue(phone, device)
  const steps = [
    { name: 'select_tools', arguments: { group: 'device' } },
    { name: 'device_read_file', arguments: { path: input } },
    { name: 'show', arguments: { image } },
  ]
  let step = 0
  async function* predict(messages, offered) {
    if (step === 0) assert.ok(!offered.some((spec) => spec.function.name === 'device_read_file'))
    if (step === 2) assert.match(messages.at(-1).content, /more characters; read on with from=600/)
    const proposal = steps[step++]
    if (proposal) {
      assert.ok(offered.some((spec) => spec.function.name === proposal.name))
      yield { message: { tool_calls: [{ function: proposal }] } }
    } else yield { message: { content: 'Done.' } }
  }
  const answer = await agentTurn('Lis sur le device, puis affiche son image.', {
    tools: catalogue.tools, system: catalogue.localSystem(),
    chat: (messages, specs, signal) => boundedChat(predict, messages.map((m) => m.role === 'system'
      ? { ...m, content: catalogue.localSystem() } : m), catalogue.offer(specs, true), signal),
  })
  assert.equal(answer, 'Done.')
  assert.deepEqual(calls, ['/health', '/device-tools', '/device-tools'])
  assert.equal(shown[0].url, image)
  assert.ok(!catalogue.offer(catalogue.tools.map((tool) => ({ function: tool })), false).some((s) => s.function.name === 'select_tools'))
  catalogue.updateDevice({ tools: [], system: '' })
  const offline = catalogue.offer(catalogue.tools.map((tool) => ({ function: tool })), true)
  // The phone's own groups remain, so the selector stays.
  assert.deepEqual(offline.map((s) => s.function.name), [...phone.tools.map((t) => t.name).filter((name) => !DISPLAY_TOOLS.has(name) && !NAVIGATION_TOOLS.has(name)), 'select_tools'])
})

test('device discovery respects the chosen inference mode and the configured order', async () => {
  const devices = ['older', 'newer']
  const probe = async (url) => Response.json(url === 'newer' ? { inference: 'android-v1' } : {})
  assert.deepEqual(await androidRoute({ mode: 'auto', devices }, probe), { inference: 'device', remoteUrl: 'newer' })
  assert.deepEqual(await androidRoute({ mode: 'device', devices }, probe), { inference: 'device', remoteUrl: 'older' })
  const down = async () => { throw new Error('offline') }
  assert.deepEqual(await androidRoute({ mode: 'auto', devices }, down), { inference: 'device', remoteUrl: null })
  await assert.rejects(androidRoute({ mode: 'device', devices }, down), /injoignable/)
  await assert.rejects(androidRoute({ mode: 'device', devices }, async () => new Response(null, { status: 401 })), /Code d’accès/)
})

test('device execution refuses unoffered tools and credential files', async () => {
  for (const input of [
    { name: 'Bash', args: { command: 'echo no' } },
    { name: 'write_file', args: { path: join(dir, '.env'), content: 'no' } },
    { name: 'read_file', args: null },
  ]) {
    const res = await fetch(`${url}/device-tools`, { method: 'POST', body: JSON.stringify(input) })
    assert.equal(res.status, 403)
  }
})

test('read-only device advertises no writes and execution cannot bypass this or the file roots', async () => {
  const roots = [join(dir, 'workspace')]
  const readonly = serverTools({ allowWrites: false, cwd: roots[0], roots })
  assert.deepEqual(readonly.manifest.tools.map((t) => t.name), ['list_files', 'read_file'])
  await assert.rejects(readonly.run({ name: 'run_command', args: { command: 'echo no' } }), /write access/)
  await assert.rejects(readonly.run({ name: 'move_file', args: { from: 'a', to: 'b' } }), /write access/)
  await assert.rejects(readonly.run({ name: 'read_file', args: { path: join(dir, 'outside.txt') } }), /outside/)
  const writable = serverTools({ allowWrites: true, cwd: roots[0], roots })
  await assert.rejects(writable.run({ name: 'write_file', args: { path: join(dir, 'outside.txt'), content: 'no' } }), /outside/)
})

test('Android retains the existing device command capability when writes are enabled', async () => {
  const device = await remoteDeviceTools(fetch, url, { upload: async () => ({ path: '' }) }, () => '')
  const command = device.tools.find((tool) => tool.name === 'device_run_command')
  assert.ok(command, 'The Android path must not silently reduce the full device agent to file tools')
  assert.match(device.system, /capturer l’écran du device/)
  const output = await command.run({ command: process.platform === 'win32'
    ? "Write-Output 'device-capability-restored'" : "printf 'device-capability-restored'" })
  assert.match(output, /device-capability-restored/)
})

test('existing Android show tool displays device images as well as text', async () => {
  let shown
  const phone = await androidTools({
    status: async () => ({ root: '/storage/emulated/0', inbox: '/phone/inbox', granted: true }),
    readMemory: async () => ({ text: '' }),
  }, { show: (blade) => { shown = blade } })
  const show = phone.tools.find((tool) => tool.name === 'show')
  assert.equal(await show.run({ title: 'Écran du device', image: 'C:/workspace/screen.png' }), 'On screen.')
  assert.deepEqual({ ...shown, id: '' }, { id: '', title: 'Écran du device', hold: 'turn', kind: 'image', url: 'C:/workspace/screen.png', size: 'full' })
  await assert.rejects(show.run({ title: 'Empty' }), /text or an image/)
})

test('device context exposes actual redirected user folders only when their paths are shared', async () => {
  const pictures = join(dir, 'OneDrive', 'Pictures')
  const workspace = join(dir, 'workspace')
  await mkdir(pictures, { recursive: true })
  const device = serverTools({ cwd: workspace, roots: [workspace, pictures],
    folders: { MyPictures: pictures, MyDocuments: join(dir, 'not-shared'), Empty: '' } })
  assert.deepEqual(device.manifest.folders, { MyPictures: pictures })
  const infer = createInference({ host: device.manifest, query: ({ prompt, options }) => {
    assert.equal(JSON.parse(prompt).host.folders.MyPictures, pictures)
    assert.match(options.systemPrompt, /OneDrive redirections/)
    return (async function* () { yield { type: 'result', subtype: 'success', structured_output: { content: '', calls: [] } } })()
  } })
  await infer({ messages: [{ role: 'user', content: 'Range le fichier dans Images.' }], tools: [] })
})

test('moving a device attachment never replaces an existing destination', async () => {
  const from = join(dir, 'source.txt'), to = join(dir, 'existing.txt')
  await writeFile(from, 'source')
  await writeFile(to, 'original')
  const res = await fetch(`${url}/device-tools`, { method: 'POST', body: JSON.stringify({ name: 'move_file', args: { from, to } }) })
  assert.equal(res.status, 403)
  assert.equal(await readFile(to, 'utf8'), 'original')
  assert.equal(await readFile(from, 'utf8'), 'source')
})

test('HTTP tool validation preserves an existing file and permits explicitly empty text', async () => {
  const path = join(dir, 'validation.txt')
  await writeFile(path, 'original')
  const write = (args) => fetch(`${url}/device-tools`, { method: 'POST', body: JSON.stringify({ name: 'write_file', args }) })
  for (const args of [{ path }, { path, content: null }, { path, content: 42 }]) {
    const response = await write(args)
    assert.equal(response.ok, false)
    assert.match((await response.json()).error, /content/)
    assert.equal(await readFile(path, 'utf8'), 'original')
  }
  assert.ok((await write({ path, content: '' })).ok)
  assert.equal(await readFile(path, 'utf8'), '')
})

test('two device moves cannot overwrite the same destination', async () => {
  const to = join(dir, 'winner.txt')
  const payloads = ['first contender', 'second contender']
  const sources = payloads.map((_, index) => join(dir, `contender-${index}.txt`))
  await Promise.all(sources.map((from, i) => writeFile(from, payloads[i])))
  const moves = await Promise.all(sources.map((from) => fetch(`${url}/device-tools`, {
    method: 'POST', body: JSON.stringify({ name: 'move_file', args: { from, to } }),
  })))
  assert.equal(moves.filter((r) => r.ok).length, 1)
  const winner = moves.findIndex((r) => r.ok)
  assert.equal(await readFile(to, 'utf8'), payloads[winner])
  assert.equal(await readFile(sources[1 - winner], 'utf8'), payloads[1 - winner])
  await assert.rejects(readFile(sources[winner]), { code: 'ENOENT' })
})

test('an interrupted exclusive copy preserves its source and removes its partial destination', async () => {
  const from = join(dir, 'copy-source.txt'), to = join(dir, 'copy-target.txt')
  await writeFile(from, 'original')
  await assert.rejects(copyExclusive(from, to, 0o600, AbortSignal.abort()), { name: 'AbortError' })
  await assert.rejects(readFile(to), { code: 'ENOENT' })
  assert.equal(await readFile(from, 'utf8'), 'original')
  await copyExclusive(from, to, 0o600)
  await assert.rejects(copyExclusive(from, to, 0o600), { code: 'EEXIST' })
  assert.equal(await readFile(to, 'utf8'), 'original')
})

test('an explicitly disabled device shell is absent from the remote catalogue', async () => {
  const device = serverTools({ cwd: dir, roots: [dir], folders: {}, allowWrites: true, shell: false })
  assert.equal(device.manifest.tools.some((tool) => tool.name === 'run_command'), false)
  await assert.rejects(device.run({ name: 'run_command', args: {} }), /unavailable/)
})

test('cancelled transfers never upload and old device servers keep Android tools usable', async () => {
  let uploads = 0
  const files = { upload: async () => { uploads++; return { path: 'late' } } }
  const device = await remoteDeviceTools(fetch, url, files, () => '')
  const controller = new AbortController()
  controller.abort()
  await assert.rejects(device.tools.find((t) => t.name === 'upload_to_device').run({ path: 'phone' }, { signal: controller.signal }), { name: 'AbortError' })
  assert.equal(uploads, 0)
  const old = await remoteDeviceTools(async () => new Response('', { status: 404 }), url, files, () => '')
  assert.deepEqual(old.tools, [])
  assert.match(old.system, /mettez à jour/)
})

const size = (value) => new TextEncoder().encode(JSON.stringify(value)).length
const specsOf = (tools) => tools.map(({ name, description, parameters }) => ({ type: 'function', function: { name, description, parameters } }))
const fullMemory = async () => ({ text: '# Memory\n\n' + Array.from({ length: 60 }, (_, i) =>
  `- 2026-11-${String(i % 28 + 1).padStart(2, '0')} : L’utilisateur préfère « Évan », fait n°${i}.`).join('\n') })

test('on-device Gemma reads a device or phone page, opens a blade or redresses the interface, in each tool group, with a full memory', async () => {
  const roots = ['Documents', 'Downloads', 'Pictures'].map((name) => join(dir, 'OneDrive', name))
  for (const root of roots) await mkdir(root, { recursive: true })
  const server = serverTools({ allowWrites: true, shell: true, cwd: roots[0], roots,
    folders: { MyDocuments: roots[0], MyPictures: roots[2] }, extra: chromeTools({ allowWrites: true }) })
  const device = await remoteDeviceTools(async () => Response.json(server.manifest), 'http://100.64.0.1:8788', {}, () => '', undefined, undefined, () => true)
  const phone = await androidTools({ status: async () => ({ root: '/storage/emulated/0', inbox: '/data/user/0/dev.saias_omni.app/files/inbox', granted: true }),
    readMemory: fullMemory }, { show: () => {}, ui: () => {}, http: () => {}, context: LOCAL_CONTEXT_BYTES - size(device.system) - 400 })
  const catalogue = androidCatalogue(phone, device)
  const select = catalogue.tools.find((tool) => tool.name === 'select_tools')
  // The compact device page is 600 characters; accents make it up to twice as many bytes.
  const page = 'é'.repeat(600) + '\n[4400 more characters; read on with from=600]'
  const path = { path: join(roots[0], 'rapport trimestriel.txt') }
  for (const [group, read, args, result] of [['android', 'read_file', path, page], ['device', 'device_read_file', path, page],
    ['interface', 'ui_theme', { accent: '#ff2d2d' }, 'Interface retinted.'],
    ['display', 'blade', { title: 'Rapport', kind: 'pdf', url: 'https://example.com/rapport.pdf' }, 'Open on the blades as "Rapport".'],
    ['browser', 'device_chrome_page_text', {}, page], ['browser_act', 'device_chrome_find', { query: 'le champ de recherche' }, 'Found ref_12: textbox "Rechercher".']]) {
    await select.run({ group })
    const system = catalogue.localSystem()
    const offered = catalogue.offer(specsOf(catalogue.tools), true)
    assert.ok(offered.some((spec) => spec.function.name === read))
    // The newest remembered fact is what the model is given, not the oldest.
    assert.match(system, /fait n°59\./)
    assert.doesNotMatch(system, /fait n°0\./)
    const turn = [
      { role: 'system', content: system },
      { role: 'user', content: 'Lis le rapport trimestriel dans mes documents et résume-moi les trois points principaux, s’il te plaît.' },
      { role: 'assistant', content: '', tool_calls: [{ function: { name: read, arguments: args } }] },
      { role: 'tool', tool_name: read, content: result },
    ]
    assert.deepEqual(fitContext(turn, offered), turn, `${group}: ${size(system) + size(offered)} bytes of prompt and schemas`)
  }
  // Without the small window, device inference keeps a longer memory and every schema.
  assert.ok(size(catalogue.system) > size(catalogue.localSystem()))
})

test('remembered facts keep the newest lines within their budget', () => {
  assert.equal(recentFacts('# Memory\n\n- a\n- b\n- c\n', 100), '- a\n- b\n- c')
  assert.equal(recentFacts('# Memory\n- old fact\n- new fact', 14), '[faits plus anciens omis]\n- new fact')
  assert.equal(recentFacts('', 100), '')
})

test('device inference failing mid-turn continues on Gemma with the device tools it still serves, without replaying an action', async () => {
  const target = join(dir, 'fallback.txt')
  await writeFile(target, 'Contenu du device.')
  let memory = '', writes = 0
  const phone = await androidTools({
    status: async () => ({ root: '/storage/emulated/0', inbox: '/phone/inbox', granted: true }),
    readMemory: async () => ({ text: memory }),
    writeMemory: async ({ text }) => { writes++; memory = text },
  }, { show: () => {}, context: LOCAL_CONTEXT_BYTES })
  let source
  const discover = () => remoteDeviceTools(fetch, url, {}, () => '', undefined, undefined, () => source() === 'device')
  const catalogue = androidCatalogue(phone, await discover())
  let remoteSteps = 0, fallbacks = 0
  const localOffers = []
  const model = androidChat({
    inference: 'device', catalogue, discover,
    async *remote(_messages, specs) {
      // device inference sees both devices and no group selector.
      assert.ok(specs.some((spec) => spec.function.name === 'device_read_file'))
      assert.ok(!specs.some((spec) => spec.function.name === 'select_tools'))
      if (remoteSteps++ === 0) { yield { message: { tool_calls: [{ function: { name: 'remember', arguments: { fact: 'Évan range ses rapports sur le device.' } } }] } }; return }
      throw new Error('inference service crashed')
    },
    async *local(messages, specs) {
      localOffers.push(specs.map((spec) => spec.function.name))
      // The action done before the failure is in the context, not to be repeated.
      assert.ok(messages.some((message) => message.role === 'tool' && message.tool_name === 'remember'))
      const step = localOffers.length
      if (step === 1) yield { message: { tool_calls: [{ function: { name: 'select_tools', arguments: { group: 'device' } } }] } }
      else if (step === 2) yield { message: { tool_calls: [{ function: { name: 'device_read_file', arguments: { path: target } } }] } }
      else {
        assert.equal(messages.at(-1).content, 'Contenu du device.')
        yield { message: { content: 'Le fichier dit : Contenu du device.' } }
      }
    },
    onFallback: () => { fallbacks++ },
  })
  source = model.source
  const answer = await agentTurn('Retiens où je range mes rapports, puis lis fallback.txt sur le device.', {
    tools: catalogue.tools, system: catalogue.system, chat: model.chat, maxSteps: 8,
  })
  assert.equal(answer, 'Le fichier dit : Contenu du device.')
  assert.equal(model.source(), 'device')
  assert.equal(writes, 1)
  assert.match(memory, /^- Évan range ses rapports sur le device\. \(/m)
  assert.equal(fallbacks, 1)
  assert.ok(localOffers[0].includes('select_tools') && !localOffers[0].includes('device_read_file'))
  assert.ok(localOffers[1].includes('device_read_file'))
})

test('a fallback with the device gone offers only the phone, and a manual mode never falls back', async () => {
  const phone = await androidTools({ status: async () => ({ root: '/s', inbox: '/i', granted: true }), readMemory: async () => ({ text: '' }) }, { show: () => {} })
  const device = await remoteDeviceTools(fetch, url, {}, () => '')
  /** A model stream that fails before producing anything. */
  const failing = (message) => () => ({ [Symbol.asyncIterator]: () => ({ next: () => Promise.reject(new Error(message)) }) })
  const fail = failing('down')
  const offered = []
  const catalogue = androidCatalogue(phone, device)
  const model = androidChat({ inference: 'device', catalogue, remote: fail,
    discover: async () => { throw new Error('unreachable') },
    async *local(_messages, specs) { offered.push(...specs.map((spec) => spec.function.name)); yield { message: { content: 'ok' } } } })
  assert.equal(await agentTurn('Bonjour', { tools: catalogue.tools, system: catalogue.system, chat: model.chat }), 'ok')
  assert.deepEqual(offered, [...phone.tools.map((tool) => tool.name).filter((name) => !DISPLAY_TOOLS.has(name) && !NAVIGATION_TOOLS.has(name)), 'select_tools'])
  assert.match(catalogue.localSystem(), /Aucun outil device disponible/)

  const pinned = androidChat({ inference: 'device', catalogue: androidCatalogue(phone, device), remote: fail, canFallback: () => false,
    discover: async () => device, local: failing('must not run') })
  await assert.rejects(agentTurn('Bonjour', { tools: catalogue.tools, system: catalogue.system, chat: pinned.chat }), /down/)
})

test('the user’s Chrome reaches the phone through /device-tools, gated by writes, with pictures made readable', async () => {
  const reading = chromeTools({ allowWrites: false }).map((tool) => tool.name)
  assert.ok(reading.includes('chrome_page_text') && !reading.some((name) => /click|type|key|form_input|new_tab|close_tab/.test(name)))
  assert.ok(chromeTools({ allowWrites: true }).some((tool) => tool.name === 'chrome_click'))

  const shot = { name: 'chrome_screenshot', description: 'Take a picture.', forgiving: true, parameters: { type: 'object', properties: {}, required: [] },
    run: async () => ({ text: 'Screenshot of the page:', images: [{ type: 'image', data: 'iVBORw0KGgo=', mimeType: 'image/png' }] }) }
  const server = serverTools({ cwd: dir, roots: [dir], folders: {}, extra: [shot] })
  assert.ok(server.manifest.tools.some((tool) => tool.name === 'chrome_screenshot'))
  const fetcher = async (_url, init) => init?.method === 'POST'
    ? Response.json({ result: await server.run(JSON.parse(init.body)) }) : Response.json(server.manifest)
  const device = await remoteDeviceTools(fetcher, 'http://device', {}, () => '')
  const answer = await device.tools.find((tool) => tool.name === 'device_chrome_screenshot').run({})
  assert.match(answer, /^Screenshot of the page:\n\[1 image\(s\) taken on the device; this model cannot read images/)
  assert.ok(!answer.includes('iVBORw0KGgo='))

  // A tool with no paging of its own is cut to one short page for a small model.
  const long = { ...shot, name: 'chrome_page_text', run: async () => 'mot '.repeat(1000) }
  const paged = serverTools({ cwd: dir, roots: [dir], folders: {}, extra: [long] })
  const cut = await paged.run({ name: 'chrome_page_text', args: {}, compact: true })
  assert.match(cut, /^(mot ){150}\n\[3400 more characters cut for this model/)
  assert.equal((await paged.run({ name: 'chrome_page_text', args: {} })).length, 4000)
})
