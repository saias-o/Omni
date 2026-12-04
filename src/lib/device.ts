import { agentTurn, type ChatMessage, type ChatChunk } from '../../shared/agent-loop.mjs'
import { androidCatalogue, androidChat, androidTools, type AndroidRoute } from '../../shared/android-agent.mjs'
import { remoteChat } from '../../shared/remote-chat.mjs'
import { remoteDeviceTools } from '../../shared/device-agent.mjs'
import { pairDeviceTool, uploadToDevice, type PairDevice, type SendPairedFile } from '../../shared/device-pairing.mjs'
import { captureDeviceTool, captureDeviceScreen } from '../../shared/device-capture.mjs'
import { deviceCaption, deviceLink, deviceScope, downloadDeviceTool, fetchDeviceFile, resolveDevice, routeDeviceActions, scopePrompt, type Peer } from '../../shared/device-link.mjs'
import { accessToken, bridgeFetch } from './bridgeAuth'
import { LOCAL_CONTEXT_BYTES, boundedChat } from '../../shared/context-window.mjs'
import { foresightTools, observeTools, recordSignal } from '../../shared/foresight.mjs'
import { phoneForesight } from './foresight'
import { OmniFiles, OmniLlm, OmniModels } from './android'
import { androidPairedDevices, readDeviceSettings } from './deviceSettings'
import { CapacitorHttp } from '@capacitor/core'
import { webImage, webTools, type WebHttp } from '../../shared/web-tools.mjs'
import { appendExchange } from '../../shared/conversation.mjs'
import type { AskHandlers } from './anthropic'
import { useStore, type Blade } from '../store'
import { diagnostics } from './trace'
import { applyUiOp } from './uiOps'
import { capture, type CameraRequest } from './capture'
import { applyMusicOp, type MusicOp } from './player'
import type { Trace } from '../../shared/trace.mjs'

let active: AbortController | null = null
let settled: Promise<unknown> = Promise.resolve()
const history: Array<{ user: string; omni: string; messages: ChatMessage[] }> = []
let activeDevices: Peer[] | null = null

function dataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(String(reader.result))
    reader.onerror = () => reject(new Error('Impossible de préparer le fichier reçu.'))
    reader.readAsDataURL(blob)
  })
}

/**
 * Width ceiling for a camera frame leaving the phone.
 *
 * The frame travels to the device inside the /inference body, which also carries
 * the conversation and every schema inside 256 kB. A full-size still is 150 to
 * 250 kB of base64 on its own, so the phone asks the camera for a smaller one
 * rather than sending something the budget then has to throw away. The device's own
 * socket has no such limit and keeps full-size frames.
 */
const PHONE_FRAME_WIDTH = 1024

async function* nativeChat(messages: ChatMessage[], tools: unknown[], signal?: AbortSignal, trace?: Trace): AsyncGenerator<ChatChunk> {
  signal?.throwIfAborted()
  await trace?.('model.input', { provider: 'android', messages, tools })
  const id = crypto.randomUUID()
  const queue: ChatChunk[] = []
  let done = false
  let failure: unknown
  let wake = () => {}
  const listener = await OmniLlm.addListener('token', (event) => {
    if (event.id !== id) return
    queue.push({ message: event.message }); wake()
  })
  const abort = () => { void OmniLlm.cancel(); wake() }
  signal?.addEventListener('abort', abort, { once: true })
  const generation = OmniLlm.generate({ id, messages, tools }).catch((e) => { failure = e }).finally(() => { done = true; wake() })
  try {
    while (!done || queue.length) {
      signal?.throwIfAborted()
      if (queue.length) yield queue.shift()!
      else await new Promise<void>((resolve) => { wake = resolve })
    }
    if (failure) throw failure
  } finally {
    signal?.removeEventListener('abort', abort)
    if (!done) await OmniLlm.cancel()
    await generation
    await listener.remove()
  }
}


// Native HTTP: the WebView's own fetch is bound by CORS. The web tools
// follow redirects themselves so that every hop is vetted.
const http: WebHttp = ({ binary, ...request }) => CapacitorHttp.request({
  ...request, responseType: binary ? 'blob' : 'text', disableRedirects: true, connectTimeout: 10_000, readTimeout: 20_000,
})

export async function warm(): Promise<void> {
  const state = await OmniLlm.status()
  if (state.loaded) return
  const model = await OmniModels.status()
  if (!model.path) throw new Error('Ouvrez Réglages Android pour importer ou télécharger Gemma.')
  await OmniLlm.load({ modelPath: model.path, backend: readDeviceSettings().backend })
}

export async function ask(prompt: string, handlers: AskHandlers, files: string[], { inference, remoteUrl }: AndroidRoute, pair?: PairDevice): Promise<{ text: string; tools: string[] }> {
  cancel()
  await settled.catch(() => {})
  const controller = new AbortController()
  active = controller
  const context = { conversationId: diagnosticsId, turnId: crypto.randomUUID() }
  const logger = diagnostics.child(context)
  const trace = (event: string, data?: Record<string, unknown>) => logger.record(event, data)
  const operation = (async () => {
    await trace('turn.start', { text: prompt, files, history, inference })
    if (inference === 'local') await warm()
    controller.signal.throwIfAborted()
    let hostOnline = Boolean(remoteUrl)
    // The model and the devices are chosen apart: whichever model thinks, device
    // tools go to the device that serves them and phone tools stay on the phone.
    const onPhone = () => model.source() === 'local'
    const fetchDevice = (input: string, init?: RequestInit) => bridgeFetch(input, init, remoteUrl!)
    const peers = androidPairedDevices()
    const named = peers.some(peer => peer.name)
    const scope = deviceScope(prompt, peers, activeDevices && activeDevices.filter(device => peers.some(peer => peer.address === device.address)))
    activeDevices = scope
    const scopedPeer = (device?: string) => resolveDevice(peers, scope, device)
    const request = (peer: Peer) => (path: string, init?: RequestInit) =>
      bridgeFetch(peer.address + path, { ...init, redirect: 'error' }, peer.address)
    const display = (url: string, title: string) => useStore.getState().pushBlade({
      id: crypto.randomUUID(), kind: 'image', url, title, size: 'full', hold: 'turn', trace: context,
    })
    const remoteTools = deviceLink({
      connect: async (name) => {
        const peer = scopedPeer(name)
        return { name: deviceCaption(peer), fetch: request(peer) }
      },
      trace: () => context,
      async showImages(images, device, signal) {
        let shown = 0
        for (const { data, mimeType } of images.slice(0, 4)) {
          signal?.throwIfAborted()
          if (!['image/png', 'image/jpeg', 'image/webp'].includes(mimeType) || typeof data !== 'string' || data.length > 16 * 1024 * 1024) continue
          display(`data:${mimeType};base64,${data}`, device)
          shown++
        }
        return shown
      },
    })
    const sendFile: SendPairedFile = (path, { device }) => {
      const url = !scope && !device && remoteUrl && !named ? remoteUrl : scopedPeer(device).address
      return OmniFiles.upload({ path, url, token: accessToken(url) })
    }
    const pairedTools = [
      ...(pair ? [pairDeviceTool(pair)] : []),
      ...(peers.length ? [remoteTools.tool] : []),
      ...(peers.length ? [downloadDeviceTool(async (path, device, signal) => {
        const peer = scopedPeer(device)
        const { response, name } = await fetchDeviceFile(request(peer), path, signal)
        const limit = 16 * 1024 * 1024 // OmniFiles.saveAttachment's existing Android limit.
        const length = response.headers.get('content-length')
        if (length === null || Number(length) > limit) {
          await response.body?.cancel()
          throw new Error('Cet appareil Android peut recevoir les fichiers de taille connue jusqu’à 16 Mio.')
        }
        const blob = await response.blob()
        if (blob.size > limit) throw new Error('Le fichier dépasse la limite Android de 16 Mio.')
        const data = (await dataUrl(blob)).split(',', 2)[1]
        signal?.throwIfAborted()
        return { ...(await OmniFiles.saveAttachment({ name, data })), device: deviceCaption(peer) }
      })] : []),
      ...(peers.length ? [captureDeviceTool(async (device, { signal } = {}) => {
        const peer = scopedPeer(device)
        const capture = await captureDeviceScreen(request(peer), signal)
        const url = await dataUrl(new Blob([capture.bytes], { type: 'image/png' }))
        signal?.throwIfAborted()
        const title = deviceCaption(peer)
        display(url, title)
        return JSON.stringify({ device: title, width: capture.width, height: capture.height })
      })] : []),
    ]
    const transferOnly = { tools: [...pairedTools, ...(named ? [uploadToDevice(sendFile)] : [])], system: '' }
    const discover = async () => {
      try {
        const found = await remoteDeviceTools(fetchDevice, remoteUrl!, OmniFiles, () => accessToken(remoteUrl!),
          AbortSignal.any([controller.signal, AbortSignal.timeout(3500)]), context, onPhone, sendFile)
        if (!found.tools.length && named) return { ...found, tools: transferOnly.tools }
        hostOnline = true
        const tools = routeDeviceActions(found.tools, () => scope, remoteTools.execute,
          (name) => name.startsWith('device_') ? name.slice(3) : undefined)
        return { ...found, tools: [...tools, ...pairedTools] }
      } catch (err) { hostOnline = false; throw err }
    }
    let device: Awaited<ReturnType<typeof remoteDeviceTools>> = transferOnly
    if (remoteUrl) {
      try { device = await discover() }
      catch (err) {
        if (controller.signal.aborted || readDeviceSettings().mode === 'remote') throw err
      }
    }
    /**
     * The page may only load media from the device bridge, its own data and the
     * video players its policy names. Without the device, a picture from the web is
     * fetched natively; an article, a video file or a PDF outside Drive goes
     * through the bridge and is refused with the reason, never shown blank.
     */
    const withoutDevice = async <T extends { kind: string; url?: string; images?: string[] }>(blade: T): Promise<T> => {
      const signal = controller.signal
      const picture = (url = '') => {
        if (!/^https?:\/\//i.test(url)) throw new Error('Connect the device to show a file stored on the device')
        return webImage(http, url, { signal })
      }
      if (blade.kind === 'image') return { ...blade, url: await picture(blade.url) }
      if (blade.kind === 'gallery') return { ...blade, images: await Promise.all((blade.images ?? []).map((url) => picture(url))) }
      if (blade.kind === 'article' || blade.kind === 'video' || (blade.kind === 'pdf' && !/^https:\/\/drive\.google\.com\//i.test(blade.url ?? ''))) {
        throw new Error(`Connect the device to open this ${blade.kind}: the phone loads it through the device bridge. show and web_fetch work without it.`)
      }
      return blade
    }
    const phone = await androidTools(OmniFiles, {
      // The same interface as on the device, redressed by the same ui_* tools.
      ui: applyUiOp,
      // The camera, from the WebView that owns it — but only to a model that
      // can see what comes back. On-device Gemma reads text only, so with it
      // selected the phone hands over no capture and look/watch are not
      // offered; the catalogue leaves them out of every local tool group too,
      // so a fallback to Gemma mid-turn withdraws them as well.
      capture: remoteUrl && inference === 'remote'
        ? ((request: CameraRequest) => capture(request, PHONE_FRAME_WIDTH))
        : undefined,
      // The player is in this WebView, so the phone drives it with no socket
      // in the way — the same primitive the device reaches down the wire.
      music: (op) => applyMusicOp(op as MusicOp),
      show: async (blade) => {
        if (!hostOnline) blade = await withoutDevice(blade)
        useStore.getState().pushBlade({ ...blade, trace: context } as Blade)
      },
      http,
      // Thinks ahead: the phone's own journal and calendar.
      foresight: phoneForesight(),
      // On-device Gemma has a 4,096-token window; a device model reads far more.
      context: LOCAL_CONTEXT_BYTES - new TextEncoder().encode(device.system).length - (device.tools.length ? 400 : 0),
      smallContext: onPhone,
    })
    // Each successful call is a habit for Thinks ahead, recorded only if the user allowed habits.
    phone.tools = observeTools(routeDeviceActions(phone.tools, () => scope, remoteTools.execute),
      (signal) => phoneForesight().store.change((journal) => recordSignal(journal, signal)))
    const catalogue = androidCatalogue(phone, device)
    const { tools, system } = catalogue
    const used: string[] = []
    const model = androidChat({
      inference: remoteUrl ? inference : 'local', catalogue, discover,
      remote: (messages, specs, signal) => remoteChat(fetchDevice, remoteUrl!, messages, specs, signal, context),
      local: (messages, specs, signal) => nativeChat(messages, specs, signal, trace),
      canFallback: () => readDeviceSettings().mode === 'auto',
      async onFallback(reason) {
        await trace('route.selected', { provider: 'local', reason })
        await warm()
        useStore.getState().setBrain({ kind: 'local', model: 'Gemma embarqué', reason: 'Android' })
      },
    })
    useStore.getState().setBrain(inference === 'local' ? { kind: 'local', model: 'Gemma embarqué', reason: 'Android' } : { kind: 'claude', model: 'device · outils Android et device', reason: 'Android' })
    await trace('route.selected', { provider: model.source() })
    const scopedPrompt = scope ? `${scopePrompt(scope)}\n\n${prompt}` : prompt
    const question = files.length ? `${scopedPrompt}\nPièces jointes (chemins, données) : ${JSON.stringify(files)}` : scopedPrompt
    let turnMessages: ChatMessage[] = []
    const text = await agentTurn(question, {
      chat: model.chat,
      system, tools, history, signal: controller.signal,
      trace,
      maxSteps: inference === 'remote' || device.tools.length ? 12 : 6,
      onMessages: (messages) => { turnMessages = messages },
      onCheckpoint: (messages) => { appendExchange(history, { id: context.turnId, user: question, omni: '', messages }) },
      onText: handlers.onText, onTool: (name) => { used.push(name); handlers.onTool(name) },
    })
    appendExchange(history, { id: context.turnId, user: question, omni: text, messages: turnMessages })
    await trace('turn.end', { text, tools: used })
    return { text, tools: used }
  })()
  settled = operation
  try { return await operation }
  catch (error) { await trace(controller.signal.aborted ? 'turn.cancel' : 'turn.error', { error }); throw error }
  finally { if (active === controller) active = null }
}

const diagnosticsId = crypto.randomUUID()

/**
 * A Thinks ahead review: a background turn nobody asked for, on Gemma on the
 * phone only, so the routines it reads never leave the phone. The user always
 * comes first: no review starts during a turn, and a question cancels one.
 * Without a model on the phone there is no review, and nothing is suggested.
 */
export async function reviewOnPhone({ system, prompt }: { system: string; prompt: string }): Promise<void> {
  if (active || !(await OmniModels.status()).path) return
  const controller = new AbortController()
  active = controller
  const logger = diagnostics.child({ conversationId: diagnosticsId, turnId: crypto.randomUUID() })
  const trace = (event: string, data?: Record<string, unknown>) => logger.record(event, data)
  const operation = (async () => {
    await trace('foresight.review', { prompt })
    await warm()
    const { store, calendar } = phoneForesight()
    const tools = [...foresightTools(store, { calendar }), ...webTools(http, { limit: 1500 })]
    const said = await agentTurn(prompt, {
      chat: (messages, specs, signal) => boundedChat((m, t, s) => nativeChat(m, t, s, trace), messages, specs, signal),
      system, tools, signal: controller.signal, maxSteps: 4, trace,
    })
    await trace('foresight.review.end', { said })
  })()
  settled = operation
  try { await operation } finally { if (active === controller) active = null }
}

export function cancel(): void { active?.abort(); if (active) void OmniLlm.cancel() }
