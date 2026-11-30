import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { captureDeviceScreen } from '../shared/device-capture.mjs'
import { selectPairedDevice } from '../shared/device-pairing.mjs'
import { createInbox } from '../bridge/inbox.mjs'
import { saveDeviceCapture } from '../bridge/device-capture.mjs'

const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a/YQAAAAASUVORK5CYII=', 'base64')
const manifest = { platform: 'win32', allowWrites: true, tools: [{ name: 'run_command' }] }

function remote(image) {
  let name
  return async (path, init) => {
    if (path === '/device-tools' && !init.method) return Response.json(manifest)
    if (path === '/device-tools' && init.method === 'POST') {
      const { name: tool, args } = JSON.parse(init.body)
      assert.equal(tool, 'run_command')
      assert.match(args.command, /CopyFromScreen/)
      name = /omni-screen-[\w-]+\.png/.exec(args.command)[0]
      return Response.json({ result: `C:\\Temp\\${name}` })
    }
    const url = new URL(path, 'https://device.example.ts.net')
    assert.equal(url.pathname, '/file')
    assert.equal(url.searchParams.get('path'), `C:\\Temp\\${name}`)
    return image()
  }
}

test('a remote capture is verified and saved in the local inbox for the viewer', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'omni-capture-'))
  t.after(() => rm(dir, { recursive: true, force: true, maxRetries: 5 }))
  const inbox = createInbox(dir)
  const devices = [{ name: 'device Unreal', address: 'https://device.example.ts.net' }]
  const paired = {
    async connect(device) {
      return { name: selectPairedDevice(devices, device).name,
        fetch: remote(() => new Response(png, { headers: { 'content-type': 'image/png' } })) }
    },
  }
  const capture = await saveDeviceCapture(paired, inbox, 'unreal')
  assert.equal(capture.device, 'device Unreal')
  assert.equal(capture.width, 1)
  assert.equal(capture.height, 1)
  assert.deepEqual(await readFile(await inbox.owned(capture.path)), png)
})

test('a web page or malformed bytes cannot be presented as a screenshot', async () => {
  const home = () => new Response('<title>Omni</title>', { headers: { 'content-type': 'text/html' } })
  await assert.rejects(captureDeviceScreen(remote(home)), /n’est pas une image PNG/)
  const fake = () => new Response(Buffer.alloc(100), { headers: { 'content-type': 'image/png' } })
  await assert.rejects(captureDeviceScreen(remote(fake)), /PNG valide/)
})

test('a read-only paired device never receives a capture command', async () => {
  await assert.rejects(captureDeviceScreen(async (path, init) => {
    assert.equal(path, '/device-tools')
    assert.equal(init.method, undefined)
    return Response.json({ ...manifest, allowWrites: false })
  }), /mode device complet/)
})
