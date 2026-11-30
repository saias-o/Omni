import { Readable } from 'node:stream'
import { captureDeviceScreen } from '../shared/device-capture.mjs'

/** Put the authenticated capture on the local bridge, never the paired homepage in the viewer. */
export async function saveDeviceCapture(paired, inbox, device, signal) {
  const peer = await paired.connect(device)
  const { bytes, name, width, height } = await captureDeviceScreen(peer.fetch, signal)
  signal?.throwIfAborted()
  const saved = await saveDeviceBytes(inbox, bytes, name)
  return { ...saved, width, height, device: peer.name }
}

export async function saveDeviceBytes(inbox, bytes, name) {
  const stream = Readable.from([bytes])
  stream.headers = { 'content-length': String(bytes.length) }
  return inbox.receive(stream, name)
}
