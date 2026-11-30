import assert from 'node:assert/strict'
import { test } from 'node:test'
import { deviceLink, deviceScope, resolveDevice, routeDeviceActions } from '../shared/device-link.mjs'

const unreal = { name: 'device Unreal', address: 'https://unreal.example.ts.net' }
const other = { name: 'Bureau', address: 'https://office.example.ts.net' }
const peers = [unreal, other]
const schema = { type: 'object', properties: { command: { type: 'string' } }, required: ['command'] }
const fileSchema = { type: 'object', properties: { path: { type: 'string' } }, required: ['path'] }

test('a follow-up keeps the named device and cannot execute on the local device or on another peer', async () => {
  let scope = deviceScope('fais une capture du device Unreal', peers)
  scope = deviceScope('lance firefox sur le device et fais une capture de preuve', peers, scope)
  assert.deepEqual(scope, [unreal])
  const calls = []
  let local = 0
  const link = deviceLink({ connect: async (name) => {
    const peer = resolveDevice(peers, scope, name)
    return { name: peer.name, async fetch(path, init) {
      assert.equal(path, '/device-tools')
      if (!init.method) return Response.json({ roots: ['C:/Pictures'], tools: [
        { name: 'run_command', parameters: schema }, { name: 'read_file', parameters: fileSchema },
      ] })
      const request = JSON.parse(init.body)
      calls.push(request)
      return Response.json({ result: 'Résultat Unreal' })
    } }
  } })
  const [command] = routeDeviceActions([{ name: 'run_command', async run() { local++; return 'local' } }],
    () => scope, link.execute)
  const executed = JSON.parse(await command.run({ command: 'firefox' }))
  assert.equal(executed.device, unreal.name)
  const contents = JSON.parse(await link.tool.run({ tool: 'read_file', args: { path: 'C:/Pictures/note.txt' } }))
  assert.equal(contents.device, unreal.name)
  assert.deepEqual(calls, [
    { name: 'run_command', args: { command: 'firefox' } },
    { name: 'read_file', args: { path: 'C:/Pictures/note.txt' } },
  ])
  await assert.rejects(link.tool.run({ device: other.name, tool: 'run_command', args: { command: 'firefox' } }), /ne correspond pas/)
  assert.equal(local, 0)
  scope = deviceScope('lance firefox sur mon device local', peers, scope)
  assert.equal(await command.run({ command: 'firefox' }), 'local')
  assert.equal(local, 1)
})

test('an unknown named destination does not fall back to the local device', async () => {
  const scope = deviceScope('lance firefox sur le device Inconnu', peers)
  assert.deepEqual(scope, [])
  assert.throws(() => resolveDevice(peers, scope), /Aucun device jumelé/)
})
