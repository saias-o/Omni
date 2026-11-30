export function pcAddress(raw) {
  try {
    const url = new URL(String(raw ?? '').trim())
    if (url.protocol === 'https:' && url.hostname.endsWith('.ts.net') && !url.port &&
        !url.username && !url.password && url.pathname === '/' && !url.search && !url.hash) return url.origin
  } catch { /* report the expected format below */ }
  throw new Error('Utilisez une adresse Tailscale HTTPS : https://pc.nom.ts.net')
}

export function pcName(raw = '') {
  const name = typeof raw === 'string' ? raw.trim().replace(/\s+/gu, ' ') : ''
  if (name.length <= 48 && (!name || /^[\p{L}\p{N}][\p{L}\p{M}\p{N} &'’_-]*$/u.test(name))) return name
  throw new Error('Choisissez un nom de PC de 48 caractères maximum.')
}

export const pcKey = (name = '') => name.normalize('NFKD').replace(/\p{M}/gu, '').replace(/’/g, "'").toLowerCase()

export function selectPairedPc(pcs, name) {
  if (typeof name === 'string') {
    const address = name.trim().replace(/\/$/u, '').toLowerCase()
    const matched = pcs.find(pc => pc.address === address)
    if (matched) return matched
  }
  const target = pcKey(pcName(name))
  if (target) {
    const found = pcs.find((pc) => pcKey(pc.name) === target)
    if (found) return found
    const alias = (value) => pcKey(value).replace(/^(?:pc|ordinateur|appareil|device)\s+/u, '')
    const matches = pcs.filter(pc => alias(pc.name) === alias(name))
    if (matches.length === 1) return matches[0]
    throw new Error(`PC inconnu. PC associés : ${pcs.map((pc) => pc.name || pc.address).join(', ') || 'aucun'}.`)
  }
  if (pcs.length === 1) return pcs[0]
  if (pcs.length > 1) throw new Error(`Précisez le PC destinataire : ${pcs.map((pc) => pc.name || pc.address).join(', ')}.`)
  throw new Error('Aucun PC jumelé. Ouvrez Paramètres → PC distant et saisissez son adresse et son code.')
}

export function withPairedPc(pcs, pc) {
  const name = pcKey(pc.name)
  const matching = pcs.filter((item) => item.address === pc.address || pcKey(item.name) === name)
  if (matching.length > 1) throw new Error('Ce nom et cette adresse désignent deux PC déjà associés.')
  if (!matching.length && pcs.length >= 8) throw new Error('Huit PC sont déjà associés. Oubliez un PC pour en ajouter un autre.')
  return [...pcs.filter((item) => !matching.includes(item)), pc]
}

export function pairDeviceTool(pair) {
  return {
    name: 'pair_device',
    description: 'Pair and remember a remote Omni device on request. Uses the supplied address and hidden access code. Name is optional. Do not ask for data already supplied.',
    parameters: { type: 'object', properties: { name: { type: 'string' }, address: { type: 'string' } }, required: [] },
    run: ({ name, address }, options) => pair({ name, address }, options),
  }
}

export function uploadToPc(send) {
  return {
    name: 'upload_to_pc',
    description: 'Send a local file on request to a paired PC. Returns its path there.',
    parameters: { type: 'object', properties: { path: { type: 'string' }, pc: { type: 'string', description: 'PC name' } }, required: ['path'] },
    async run({ path, pc }, { signal } = {}) {
      signal?.throwIfAborted()
      const saved = await send(path, { signal, pc })
      signal?.throwIfAborted()
      if (typeof saved?.path !== 'string' || !saved.path || typeof saved.name !== 'string' ||
          !Number.isSafeInteger(saved.size) || saved.size <= 0) {
        throw new Error('Le PC n’a pas confirmé le chemin et la taille du fichier reçu.')
      }
      return JSON.stringify({ path: saved.path, name: saved.name, size: saved.size })
    },
  }
}
