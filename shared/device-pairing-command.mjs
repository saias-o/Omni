import { deviceAddress, deviceName } from './device-pairing.mjs'

const ADDRESS = /https?:\/\/[^\s<>()\x5b\x5d«»"'\x60,;!?]+|\b[a-z0-9][a-z0-9-]*(?:\.[a-z0-9][a-z0-9-]*)*\.ts\.net(?=$|[\s\])}»"',;!?]|\.(?=\s|$))/gi
const CODE = /(?<!\[)\b(?<word>(?:access\s+)?code(?:\s+d['’]acc[èe]s)?|pin|mot de passe|password)\b\s*(?:(?:est|is|c['’]est)\s+|[,:=]\s*)?/giu
const PAIRING_CONTEXT = /\b(?:pc|ordi(?:nateur)?|computer|appareil|device|tailscale|jumelage|pairing)\b/iu
const NUMBERS = { deux: '2', two: '2', trois: '3', three: '3', quatre: '4', four: '4', cinq: '5', five: '5', six: '6', sept: '7', seven: '7', huit: '8', eight: '8', neuf: '9', nine: '9' }
const LETTERS = { alpha: 'A', bravo: 'B', charlie: 'C', delta: 'D', echo: 'E', foxtrot: 'F', golf: 'G',
  hotel: 'H', juliet: 'J', kilo: 'K', mike: 'M', november: 'N', papa: 'P', quebec: 'Q', romeo: 'R',
  sierra: 'S', tango: 'T', uniform: 'U', victor: 'V', whiskey: 'W', xray: 'X', yankee: 'Y', zulu: 'Z' }

const fold = (text) => text.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase()

function addressesIn(text) {
  const spoken = text
    .replace(/https?\s+(?:deux.points|colon)\s+(?:(?:barre oblique|slash)\s*){2}/giu, 'https://')
    .replace(/\s+(?:point|dot)\s+|\s+\.\s*(?=[a-z0-9])/giu, '.')
    .replace(/(?<=\.)t\s+s(?=\.)/giu, 'ts')
  const found = [...spoken.matchAll(ADDRESS)].map(([raw]) => {
    const address = raw.replace(/[.:]+$/u, '').replace(/\/$/u, '')
    return (/^https?:\/\//i.test(address) ? address : `https://${address}`).toLowerCase()
  })
  return [...new Set(found)]
}

function codeAtStart(text) {
  let code = ''
  let end = 0
  for (const match of text.matchAll(/[\p{L}\p{N}]+/gu)) {
    if (!/^[\s\-–—«»"'\x60*\x5b\x5d]*$/u.test(text.slice(end, match.index))) break
    const word = fold(match[0])
    end = match.index + match[0].length
    if (['tiret', 'dash', 'hyphen'].includes(word)) continue
    const part = Object.hasOwn(NUMBERS, word) ? NUMBERS[word] : Object.hasOwn(LETTERS, word) ? LETTERS[word]
      : /^[a-z0-9]{1,4}$/.test(word) || (!code && /^[a-z0-9]{8}$/.test(word)) ? word : ''
    if (!part || code.length + part.length > 8) break
    code += part
    if (code.length === 8) return { code: code.toUpperCase(), end }
  }
  return null
}

/** Separate sensitive fields only. Intent, name, and reply stay with the agent. */
export function devicePairingInput(raw, awaitingCode = false) {
  const addresses = addressesIn(raw)
  const remoteAddress = addresses.some(address => /\.ts\.net(?:[/:]|$)/iu.test(address)) ||
    (addresses.length > 0 && /\b(?:adresse|address)\b/iu.test(raw))
  let code = ''
  let masked = false
  let text = raw
  const edits = []
  for (const marker of raw.matchAll(CODE)) {
    const start = marker.index + marker[0].length
    const fragment = raw.slice(start)
    if (fragment.startsWith('[code masqué]')) { masked = true; continue }
    const explicit = awaitingCode || remoteAddress || PAIRING_CONTEXT.test(raw) || /acc[èe]s|access|pin|passe|password/iu.test(marker.groups.word)
    const formatted = /^\s*[«"\x60*]*[a-z0-9]{4}[-–—][a-z0-9]{4}\b/i.test(fragment)
    const value = codeAtStart(fragment)
    if (!explicit && !formatted && !(value && /\b(?:est|is)\s*$/iu.test(marker[0]))) continue
    // Hide an incomplete/spelled code too. Stop before clause punctuation or a URL.
    const end = value?.end ?? (/^[^,;.!?\n]*?(?=https?:\/\/|[,;.!?\n]|$)/iu.exec(fragment)?.[0].trimEnd().length || 0)
    if (value) code ||= value.code
    if (end) edits.push({ start, end: start + end })
    masked = true
  }
  if (!masked) {
    const formatted = /\b[a-z0-9]{4}[-–—][a-z0-9]{4}\b/i.exec(raw)
    if (formatted && (awaitingCode || remoteAddress || PAIRING_CONTEXT.test(raw))) {
      code = codeAtStart(formatted[0])?.code ?? ''
      edits.push({ start: formatted.index, end: formatted.index + formatted[0].length })
    } else if (awaitingCode && /^[\s\p{L}\p{N}\-–—]+$/u.test(raw)) {
      const bare = codeAtStart(raw)
      if (bare && !raw.slice(bare.end).trim()) {
        code = bare.code
        edits.push({ start: 0, end: raw.length })
      }
    }
  }
  for (const { start, end } of edits.reverse()) text = text.slice(0, start) + '[code masqué]' + text.slice(end)
  return { text, addresses, code, codeMentioned: masked || edits.length > 0 }
}

export const pairingPreview = (text) => devicePairingInput(text).text


/** Bind the tool to user-provided data without sending the code through the model. */
export function createDevicePairing(pairOnDevice) {
  let pending
  const active = () => pending && Date.now() < pending.until ? pending : undefined
  return {
    preview: (text) => devicePairingInput(text, Boolean(active())).text,
    prepare(raw) {
      const previous = active()
      const input = devicePairingInput(raw, Boolean(previous))
      const { text } = input
      if (!input.addresses.length && !input.codeMentioned) return { text }
      let action
      return {
        text,
        async pair(args, options) {
          options?.signal?.throwIfAborted()
          return action ??= (async () => {
            const candidates = input.addresses.length ? input.addresses : previous ? [previous.address] : []
            if (!candidates.length) throw new Error('Il manque l’adresse HTTPS de l’appareil distant.')
            if (candidates.length > 1) throw new Error('Plusieurs adresses ont été données. Demandez une seule adresse avec son code.')
            const address = deviceAddress(candidates[0])
            if (args.address && address !== deviceAddress(args.address)) {
              throw new Error('Le jumelage doit utiliser l’adresse fournie par l’utilisateur.')
            }
            const name = deviceName(args.name) || (previous?.address === address ? previous.name : '')
            pending = { address, name, until: Date.now() + 90_000 }
            await pairOnDevice({ address, name, code: input.code }, options?.signal)
            if (pending?.address === address) pending = undefined
            return JSON.stringify({ paired: true, address, ...(name ? { name } : {}) })
          })()
        },
      }
    },
  }
}
