import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, mkdir, realpath, rm, writeFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { tsImport } from 'tsx/esm/api'
import { mediaRoutes } from '../bridge/routes/media.mjs'

const { diskPath } = await tsImport('../src/lib/diskPath.ts', import.meta.url)
const { mediaUrl, pdfUrl } = await tsImport('../src/lib/mediaUrl.ts', import.meta.url)

const MOBILE = 'https://device.example.ts.net'
const LOCAL = 'http://localhost:8787'
const shot = 'C:\\Users\\you\\Pictures\\capture 100%.png'

test('Windows screenshot paths and file URLs reach the device through the mobile bridge', () => {
  for (const source of [shot, `/${shot}`, 'file:///C:/Users/you/Pictures/capture%20100%25.png',
    'file:/C:/Users/you/Pictures/capture%20100%25.png',
    'file://localhost/C:/Users/you/Pictures/capture%20100%25.png']) {
    const url = new URL(mediaUrl(source, MOBILE))
    assert.equal(url.origin, MOBILE)
    assert.equal(url.pathname, '/file')
    assert.equal(url.searchParams.get('path').replaceAll('\\', '/'), shot.replaceAll('\\', '/'))
  }
})

test('device localhost media URLs use the phone connection instead of a second proxy', () => {
  for (const host of ['localhost', '127.0.0.1', '[::1]']) {
    for (const route of ['file?path=' + encodeURIComponent(shot),
      'img?url=https%3A%2F%2Fexample.com%2Fa.png&sig=abc',
      'media?url=https%3A%2F%2Fexample.com%2Fa.mp4']) {
      assert.equal(mediaUrl(`http://${host}:8787/${route}`, MOBILE), `${MOBILE}/${route}`)
      assert.equal(mediaUrl(`http://${host}:8788/${route}`, MOBILE), `${MOBILE}/${route}`)
    }
  }
  assert.equal(mediaUrl(`${LOCAL}/file?path=x`, LOCAL), `${LOCAL}/file?path=x`)
})

test('ordinary web images still use the proxy and assets and inline images are preserved', () => {
  const remote = 'https://example.com/image.png'
  assert.equal(mediaUrl(remote, MOBILE), `${MOBILE}/img?url=${encodeURIComponent(remote)}`)
  assert.equal(mediaUrl(remote, MOBILE, 'media'), `${MOBILE}/media?url=${encodeURIComponent(remote)}`)
  for (const src of ['/icon.svg', '/assets/icon.png', '/file?path=x', 'data:image/png;base64,abc', 'blob:https://device.example.ts.net/id']) {
    assert.equal(mediaUrl(src, MOBILE), src)
  }
  assert.equal(mediaUrl(`${MOBILE}/file?path=x`, MOBILE), `${MOBILE}/file?path=x`)
  // Matching the word localhost in a public hostname must not rebase it.
  const lookalike = 'http://localhost.example.com:8787/file?path=x'
  assert.equal(mediaUrl(lookalike, MOBILE), `${MOBILE}/img?url=${encodeURIComponent(lookalike)}`)
  assert.equal(mediaUrl('http://[invalid', MOBILE), '')
})

test('explicit local file URLs can use any root without treating app assets as disk files', () => {
  assert.equal(diskPath('file:///screenshots/shot%20one.png'), '/screenshots/shot one.png')
  assert.equal(diskPath('/tmp/capture 100%.png'), '/tmp/capture 100%.png')
  assert.equal(diskPath('file://other-device/share/shot.png'), null)
  assert.equal(diskPath('/assets/icon.png'), null)
})

test('PDF blades route device files through the selected bridge and preserve web and Drive viewers', () => {
  for (const source of ['C:\\Users\\you\\Downloads\\article 100%.pdf', 'file:///C:/Users/you/Downloads/article%20100%25.pdf']) {
    const url = new URL(pdfUrl(source, MOBILE))
    assert.equal(url.origin, MOBILE)
    assert.equal(url.pathname, '/pdf')
    assert.equal(url.searchParams.get('path').replaceAll('\\', '/'), 'C:/Users/you/Downloads/article 100%.pdf')
  }
  const online = 'https://example.org/article.pdf'
  assert.equal(pdfUrl(online, LOCAL), `${LOCAL}/pdf?url=${encodeURIComponent(online)}`)
  const driveId = 'abcdefghijklmnopqrstuvwx'
  assert.equal(pdfUrl(driveId, LOCAL), `https://drive.google.com/file/d/${driveId}/preview`)
  assert.equal(pdfUrl('file://another-device/share/article.pdf', LOCAL), null)
})

test('the device PDF endpoint serves only verified PDFs inside the file tool roots', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'omni-local-pdf-'))
  const workspace = join(dir, 'shared')
  const pdf = Buffer.from('%PDF-1.4\n%%EOF\n')
  await mkdir(workspace)
  await writeFile(join(workspace, 'allowed.pdf'), pdf)
  await writeFile(join(workspace, 'fake.pdf'), '<!doctype html>')
  await writeFile(join(dir, 'private.pdf'), pdf)
  const route = mediaRoutes({ WORKSPACE: workspace, TOOL_ROOTS: [await realpath(workspace)], INBOX: { dir: workspace },
    TRACE: { record: async () => {} } })
  const server = createServer((req, res) => { void route(req, res, {}) })
  t.after(async () => {
    await new Promise(resolve => server.close(resolve))
    await rm(dir, { recursive: true, force: true })
  })
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  const get = path => fetch(`http://127.0.0.1:${server.address().port}/pdf?path=${encodeURIComponent(path)}`)
  const allowed = await get(join(workspace, 'allowed.pdf'))
  assert.equal(allowed.status, 200)
  assert.equal(allowed.headers.get('content-type'), 'application/pdf')
  assert.equal(allowed.headers.get('x-content-type-options'), 'nosniff')
  assert.deepEqual(Buffer.from(await allowed.arrayBuffer()), pdf)
  for (const [path, status] of [[join(workspace, 'fake.pdf'), 415], [join(dir, 'private.pdf'), 403]]) {
    const response = await get(path)
    assert.equal(response.status, status)
    await response.text()
  }
})
