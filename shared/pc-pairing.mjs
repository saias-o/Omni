export function pcAddress(raw) {
  try {
    const url = new URL(String(raw ?? '').trim())
    if (url.protocol === 'https:' && url.hostname.endsWith('.ts.net') && !url.port &&
        !url.username && !url.password && url.pathname === '/' && !url.search && !url.hash) return url.origin
  } catch { /* report the expected format below */ }
  throw new Error('Utilisez une adresse Tailscale HTTPS : https://pc.nom.ts.net')
}

export function uploadToPc(send) {
  return {
    name: 'upload_to_pc',
    description: 'On request, send a local file to the paired PC inbox. Returns the PC path. Pair in Settings.',
    parameters: { type: 'object', properties: { path: { type: 'string', description: 'Path on this device' } }, required: ['path'] },
    async run({ path }, { signal } = {}) {
      signal?.throwIfAborted()
      const saved = await send(path, { signal })
      signal?.throwIfAborted()
      if (typeof saved?.path !== 'string' || !saved.path || typeof saved.name !== 'string' ||
          !Number.isSafeInteger(saved.size) || saved.size <= 0) {
        throw new Error('Le PC n’a pas confirmé le chemin et la taille du fichier reçu.')
      }
      return JSON.stringify({ path: saved.path, name: saved.name, size: saved.size })
    },
  }
}
