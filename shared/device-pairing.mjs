export function deviceAddress(raw) {
  try {
    const url = new URL(String(raw ?? '').trim())
    if (url.protocol === 'https:' && url.hostname.endsWith('.ts.net') && !url.port &&
        !url.username && !url.password && url.pathname === '/' && !url.search && !url.hash) return url.origin
  } catch { /* report the expected format below */ }
  throw new Error('Utilisez une adresse Tailscale HTTPS : https://device.nom.ts.net')
}

export function deviceName(raw = '') {
  const name = typeof raw === 'string' ? raw.trim().replace(/\s+/gu, ' ') : ''
  if (name.length <= 48 && (!name || /^[\p{L}\p{N}][\p{L}\p{M}\p{N} &'’_-]*$/u.test(name))) return name
  throw new Error('Choisissez un nom de device de 48 caractères maximum.')
}

export const deviceKey = (name = '') => name.normalize('NFKD').replace(/\p{M}/gu, '').replace(/’/g, "'").toLowerCase()

export function selectPairedDevice(devices, name) {
  if (typeof name === 'string') {
    const address = name.trim().replace(/\/$/u, '').toLowerCase()
    const matched = devices.find(device => device.address === address)
    if (matched) return matched
  }
  const target = deviceKey(deviceName(name))
  if (target) {
    const found = devices.find((device) => deviceKey(device.name) === target)
    if (found) return found
    const alias = (value) => deviceKey(value).replace(/^(?:pc|ordinateur|appareil|device|computer)\s+/u, '')
    const matches = devices.filter(device => alias(device.name) === alias(name))
    if (matches.length === 1) return matches[0]
    throw new Error(`device inconnu. device associés : ${devices.map((device) => device.name || device.address).join(', ') || 'aucun'}.`)
  }
  if (devices.length === 1) return devices[0]
  if (devices.length > 1) throw new Error(`Précisez le device destinataire : ${devices.map((device) => device.name || device.address).join(', ')}.`)
  throw new Error('Aucun device jumelé. Ouvrez Paramètres → device distant et saisissez son adresse et son code.')
}

export function withPairedDevice(devices, device) {
  const name = deviceKey(device.name)
  const matching = devices.filter((item) => item.address === device.address || deviceKey(item.name) === name)
  if (matching.length > 1) throw new Error('Ce nom et cette adresse désignent deux device déjà associés.')
  if (!matching.length && devices.length >= 8) throw new Error('Huit device sont déjà associés. Oubliez un device pour en ajouter un autre.')
  return [...devices.filter((item) => !matching.includes(item)), device]
}

export function pairDeviceTool(pair) {
  return {
    name: 'pair_device',
    description: 'Pair and remember a remote Omni device on request. Uses the supplied address and hidden access code. Name is optional. Do not ask for data already supplied.',
    parameters: { type: 'object', properties: { name: { type: 'string' }, address: { type: 'string' } }, required: [] },
    run: ({ name, address }, options) => pair({ name, address }, options),
  }
}

export function uploadToDevice(send) {
  return {
    name: 'upload_to_device',
    description: 'Send a local file on request to a paired device. Returns its path there.',
    parameters: { type: 'object', properties: { path: { type: 'string' }, device: { type: 'string', description: 'device name' } }, required: ['path'] },
    async run({ path, device }, { signal } = {}) {
      signal?.throwIfAborted()
      const saved = await send(path, { signal, device })
      signal?.throwIfAborted()
      if (typeof saved?.path !== 'string' || !saved.path || typeof saved.name !== 'string' ||
          !Number.isSafeInteger(saved.size) || saved.size <= 0) {
        throw new Error('Le device n’a pas confirmé le chemin et la taille du fichier reçu.')
      }
      return JSON.stringify({ path: saved.path, name: saved.name, size: saved.size })
    },
  }
}
