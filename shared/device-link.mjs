import { deviceKey, selectPairedDevice } from './device-pairing.mjs'
import { validateArguments, validatedTool } from './tool-validation.mjs'

const DEVICE_PREFIX = /^(?:pc|ordinateur|appareil|device|computer)\s+/u
const LOCAL = /\b(?:(?:pc|ordinateur|appareil|device|machine|computer)\s+local(?:e)?|local(?:\s+(?:pc|device|computer))|en local)\b/u
const REMOTE = /\b(?:(?:pc|ordinateur|appareil|device|machine|computer)\s+distant(?:e)?|remote\s+(?:pc|device|computer))\b/u
const NAMED_DEVICE = /\b(?:sur|depuis|vers|chez|du|au|on|from|to)\s+(?:(?:le|la|mon|ce|cet|the|my|this|that)\s+)?(?:pc|ordi|ordinateur|appareil|device|computer)\s+([\p{L}\p{N}_-]+)/u
const CONTINUATION = new Set(['et', 'puis', 'pour', 'avec', 'ou', 'que', 'qui', 'en', 'ici', 'distant', 'distante', 'and', 'then', 'for', 'with', 'here', 'remote'])
const contains = (text, value) => {
  const escaped = value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  return new RegExp(`(?:^|[^\\p{L}\\p{N}])${escaped}(?=$|[^\\p{L}\\p{N}])`, 'u').test(text)
}

/** Match device references only; the agent still decides what action to take. */
export function deviceScope(text, peers, previous = null) {
  const spoken = deviceKey(text)
  const explicit = peers.filter(({ name, address }) => {
    if (spoken.includes(address)) return true
    const key = deviceKey(name)
    if (!key) return false
    const alias = key.replace(DEVICE_PREFIX, '')
    if (key !== alias && contains(spoken, key)) return true
    return ['pc', 'ordinateur', 'ordi', 'appareil', 'device', 'computer', 'sur', 'vers', 'depuis', 'on', 'to', 'from']
      .some(prefix => contains(spoken, `${prefix} ${alias}`))
  })
  if (explicit.length) return explicit
  if (LOCAL.test(spoken)) return null
  if (REMOTE.test(spoken)) return previous?.length ? previous : peers
  const unknown = NAMED_DEVICE.exec(spoken)?.[1]
  if (unknown && !CONTINUATION.has(unknown)) return []
  return previous
}

export function scopePrompt(scope) {
  if (!scope) return ''
  if (!scope.length) return 'L’utilisateur vise un appareil distant. Demande quel appareil jumelé utiliser.'
  const names = scope.map(peer => peer.name || new URL(peer.address).hostname)
  return `Appareil(s) visé(s) pour ce tour : ${names.join(', ')}. Les actions device et chemins concernent cet appareil. Pour exécuter une commande, utilise run_command ou device_tool. Pour contrôler le résultat à l’écran, appelle capture_device_screen après le résultat de la commande.`
}

export function resolveDevice(peers, scope, name) {
  const choices = scope ?? peers
  if (name) {
    const selected = selectPairedDevice(peers, name)
    if (scope && !choices.some(peer => peer.address === selected.address)) {
      throw new Error('Cet appareil ne correspond pas à la demande en cours.')
    }
    return selected
  }
  return selectPairedDevice(choices)
}

export const deviceCaption = (peer) => peer.name || new URL(peer.address).hostname

export async function fetchDeviceFile(request, path, signal) {
  const response = await request(`/download?${new URLSearchParams({ path })}`, { signal })
  if (response.status === 404 || (response.ok && response.headers.get('content-type')?.includes('text/html'))) {
    await response.body?.cancel()
    throw new Error('Fichier introuvable ou téléchargement indisponible sur cet appareil. Vérifiez le chemin et la version d’Omni distant.')
  }
  if (!response.ok || response.headers.get('content-type') !== 'application/octet-stream' || !response.body) {
    await response.body?.cancel()
    throw new Error(`L’appareil distant n’a pas fourni le fichier (HTTP ${response.status}).`)
  }
  return { response, name: path.split(/[\\/]/u).at(-1) || 'file' }
}

export function downloadDeviceTool(download) {
  return validatedTool({
    name: 'download_from_device',
    description: 'Copy a file from a paired device to the local inbox and return the local path.',
    parameters: { type: 'object', properties: { path: { type: 'string' }, device: { type: 'string' } }, required: ['path'] },
    async run({ path, device }, { signal } = {}) {
      const timeout = AbortSignal.timeout(15 * 60_000)
      return JSON.stringify(await download(path, device, signal ? AbortSignal.any([signal, timeout]) : timeout))
    },
  })
}

// These schemas already exist on both hosts. Rebind the executor to the scoped
// device instead of asking the model to translate a second set of schemas.
export const DEVICE_ACTIONS = new Set(['list_files', 'read_file', 'write_file', 'move_file', 'open', 'run_command'])
export const isDeviceAction = name => DEVICE_ACTIONS.has(name) || name.startsWith('chrome_')

export function routeDeviceActions(tools, scope, execute, remoteName = (name) => isDeviceAction(name) ? name : undefined) {
  return tools.map(entry => {
    const tool = remoteName(entry.name)
    if (!tool) return entry
    return { ...entry, run: (args, options) => scope() ? execute({ tool, args }, options) : entry.run(args, options) }
  })
}

export async function deviceManifest(request, signal) {
  const response = await request('/device-tools', { signal })
  if (!response.ok) throw new Error(`Outils de l’appareil indisponibles (HTTP ${response.status}).`)
  const manifest = await response.json()
  if (!Array.isArray(manifest.tools) || !Array.isArray(manifest.roots)) throw new Error('Capacités de l’appareil invalides.')
  return manifest
}

export async function callDeviceTool(request, name, args, { signal, trace, compact } = {}) {
  const response = await request('/device-tools', {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ name, args, ...(trace ? { trace } : {}), ...(compact ? { compact: true } : {}) }), signal,
  })
  const body = await response.json().catch(() => ({}))
  if (!response.ok) throw new Error(typeof body.error === 'string' ? body.error : `Action refusée (HTTP ${response.status}).`)
  if (name === 'run_command' && typeof body.result === 'string' && /^The command failed\b/u.test(body.result)) {
    throw new Error(body.result)
  }
  if (!Object.hasOwn(body, 'result')) throw new Error('L’appareil distant n’a pas confirmé le résultat.')
  return body.result
}

/** Authenticated transport and image presentation are supplied by each host. */
export function deviceLink({ connect, showImages, trace, allowWrites = true }) {
  const execute = async ({ device, tool, args }, { signal } = {}) => {
    const timeout = AbortSignal.timeout(45_000)
    const combined = signal ? AbortSignal.any([signal, timeout]) : timeout
    const peer = await connect(device)
    const manifest = await deviceManifest(peer.fetch, combined)
    if (!tool) return JSON.stringify({ device: peer.name, platform: manifest.platform,
      tools: manifest.tools.map(entry => entry.name), folders: manifest.folders })
    const entry = manifest.tools.find(item => item.name === tool)
    if (!entry) throw new Error(`Outil ${tool} indisponible sur ${peer.name}.`)
    if (args === undefined) return JSON.stringify({ device: peer.name, tool, description: entry.description, parameters: entry.parameters })
    if (!allowWrites && !['list_files', 'read_file'].includes(tool)) {
      throw new Error('Cet Omni est en lecture seule. La commande distante nécessite le mode complet.')
    }
    const checked = validateArguments(tool, entry.parameters, args)
    const result = await callDeviceTool(peer.fetch, tool, checked, { signal: combined, trace: trace?.() })
    if (Array.isArray(result?.images)) {
      const displayed = showImages ? await showImages(result.images, peer.name, combined) : 0
      return JSON.stringify({ device: peer.name, tool, result: result.text ?? '', imagesDisplayed: displayed })
    }
    return JSON.stringify({ device: peer.name, tool, result })
  }
  return {
    execute,
    tool: validatedTool({
      name: 'device_tool',
      description: 'Use a paired device’s tools. Omit tool to list them, omit args to inspect a schema, pass args to execute it on that device.',
      parameters: { type: 'object', properties: { device: { type: 'string' }, tool: { type: 'string' },
        args: { type: 'object', additionalProperties: true } }, required: [] },
      run: execute,
    }),
  }
}
