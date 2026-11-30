const MAX_BYTES = 12 * 1024 * 1024
const PNG = [137, 80, 78, 71, 13, 10, 26, 10]

function windowsCapture(name) {
  return [
    "$ErrorActionPreference = 'Stop'",
    'Add-Type -AssemblyName System.Windows.Forms,System.Drawing',
    '$screen = [System.Windows.Forms.Screen]::PrimaryScreen.Bounds',
    `$path = Join-Path ([System.IO.Path]::GetTempPath()) '${name}'`,
    '$image = [System.Drawing.Bitmap]::new($screen.Width, $screen.Height)',
    'try {',
    '  $graphics = [System.Drawing.Graphics]::FromImage($image)',
    '  try { $graphics.CopyFromScreen($screen.Location, [System.Drawing.Point]::Empty, $screen.Size) }',
    '  finally { $graphics.Dispose() }',
    '  $image.Save($path, [System.Drawing.Imaging.ImageFormat]::Png)',
    '} finally { $image.Dispose() }',
    '[Console]::OutputEncoding = [System.Text.Encoding]::UTF8',
    '$path',
  ].join('\n')
}

/** Fixed capture on a paired Windows device, then authenticated PNG retrieval. */
export async function captureDeviceScreen(request, signal) {
  const timeout = AbortSignal.timeout(45_000)
  const combined = signal ? AbortSignal.any([signal, timeout]) : timeout
  const manifestResponse = await request('/device-tools', { signal: combined })
  if (!manifestResponse.ok) throw new Error(`Outils de l’appareil distant indisponibles (HTTP ${manifestResponse.status}).`)
  const manifest = await manifestResponse.json()
  if (manifest.platform !== 'win32') throw new Error('Cet appareil distant ne fournit pas de capture d’écran Windows.')
  if (!manifest.allowWrites || !manifest.tools?.some(tool => tool.name === 'run_command')) {
    throw new Error('La capture nécessite le mode device complet sur l’Omni distant.')
  }
  const name = `omni-screen-${crypto.randomUUID()}.png`
  const capture = await request('/device-tools', {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ name: 'run_command', args: { command: windowsCapture(name) } }), signal: combined,
  })
  if (!capture.ok) throw new Error(`L’appareil distant a refusé la capture (HTTP ${capture.status}).`)
  const { result } = await capture.json()
  const path = typeof result === 'string' ? result.trim() : ''
  if (!/^([a-z]:[\\/]|\\\\)[^\r\n]+$/i.test(path) || path.split(/[\\/]/).at(-1) !== name) {
    throw new Error('L’appareil distant n’a pas confirmé le fichier de capture. Vérifiez que sa session Windows est ouverte.')
  }
  const image = await request(`/file?${new URLSearchParams({ path })}`, { signal: combined })
  if (!image.ok || !/^image\/png(?:;|$)/i.test(image.headers.get('content-type') ?? '') || !image.body) {
    await image.body?.cancel()
    throw new Error(`Le fichier de capture distant n’est pas une image PNG accessible (HTTP ${image.status}).`)
  }
  const reader = image.body.getReader()
  const chunks = []
  let length = 0
  try {
    for (;;) {
      const { done, value } = await reader.read()
      if (done) break
      length += value.length
      if (length > MAX_BYTES) throw new Error('La capture dépasse 12 Mio.')
      chunks.push(value)
    }
  } catch (error) {
    await reader.cancel().catch(() => {})
    throw error
  } finally { reader.releaseLock() }
  const bytes = new Uint8Array(length)
  let offset = 0
  for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.length }
  if (length < 33 || !PNG.every((byte, index) => bytes[index] === byte) ||
      String.fromCharCode(...bytes.slice(12, 16)) !== 'IHDR') {
    throw new Error('La capture distante n’est pas un PNG valide.')
  }
  const view = new DataView(bytes.buffer)
  const width = view.getUint32(16)
  const height = view.getUint32(20)
  if (!width || !height || width > 16384 || height > 16384) throw new Error('Dimensions de capture invalides.')
  return { name, bytes, width, height }
}

export function captureDeviceTool(capture) {
  return {
    name: 'capture_device_screen',
    description: 'Capture the current Windows screen of a paired Omni device and show the verified image. Use for remote screenshots.',
    parameters: { type: 'object', properties: { device: { type: 'string', description: 'Paired device name' } }, required: [] },
    run: ({ device }, options) => capture(device, options),
  }
}
