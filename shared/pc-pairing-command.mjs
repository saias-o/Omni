import { pcName } from './pc-pairing.mjs'

const LEAD = /^(?:(?:hey|salut|dis)\s+)?(?:omni\s*[,!:]?\s*)?/iu
const COMMAND = /^(?:peux-tu\s+|tu peux\s+|please\s+)?(?:retiens|retient|m[ée]morise|enregistre|associe|jumelle|ajoute|remember|save|pair|add)\b/iu
const TOPIC = /\b(?:adresse|address|pc|ordinateur|computer)\b/iu
const CODE = /\b(?:(?:et\s+)?(?:le|son|the|its)\s+)?(?:(?:access\s+)?code)(?:\s+d['’]acc[èe]s)?\s*(?:(?:est|is)\s+|[:=]\s*)?/iu
const CODE_ONLY = /^(?:(?:et\s+)?(?:le|son|the|its)\s+)?(?:access\s+)?code(?:\s+d['’]acc[èe]s)?(?:\s+(?:est|is)\b|\s*[:=])\s*/iu
const HOST = /(?:^|(?<=[\s,:;([{«"']))(?:https?:\/\/)?[a-z0-9][a-z0-9-]*(?:\.[a-z0-9][a-z0-9-]*)*\.ts\.net\/?(?=$|[\s,;!?\])}»"']|\.(?=\s|$))/i
const PC = /\b(?:pc|ordinateur|computer)\s+(?:(?:nomm[ée]|called|named)\s+)?[«"']?([^,;:!?.\n]+?)(?=\s+\b(?:adresse|address|avec|with|at)\b|[»"']?\s*(?:[.,;:!?\n]|$))/iu
const NUMBERS = { deux: '2', two: '2', trois: '3', three: '3', quatre: '4', four: '4', cinq: '5', five: '5', six: '6', sept: '7', seven: '7', huit: '8', eight: '8', neuf: '9', nine: '9' }
const LETTERS = { alpha: 'A', bravo: 'B', charlie: 'C', delta: 'D', echo: 'E', foxtrot: 'F', golf: 'G',
  hotel: 'H', juliet: 'J', kilo: 'K', mike: 'M', november: 'N', papa: 'P', quebec: 'Q', romeo: 'R',
  sierra: 'S', tango: 'T', uniform: 'U', victor: 'V', whiskey: 'W', xray: 'X', yankee: 'Y', zulu: 'Z' }

function dictatedAddress(text) {
  const spoken = text
    .replace(/https?\s+(?:deux.points|colon)\s+(?:(?:barre oblique|slash)\s*){2}/giu, 'https://')
    .replace(/\s+(?:point|dot)\s+|\s+\.\s*(?=[a-z0-9])/giu, '.')
    .replace(/(?<=\.)t\s+s(?=\.)/giu, 'ts')
  const match = HOST.exec(spoken)
  if (!match) return { address: '', text }
  const host = match[0]
  return {
    address: /^[a-z]+:\/\//i.test(host) ? host : `https://${host}`,
    text: spoken.slice(0, match.index) + ' ' + spoken.slice(match.index + host.length),
  }
}

function dictatedCode(text) {
  const words = text.trim().replace(/^[«"']|[»"'.!?]+$/gu, '').split(/[\s\-–—]+/u)
  if (words.length === 1 && /^[a-z0-9]{8}$/i.test(words[0])) return words[0].toUpperCase()
  let code = ''
  for (const word of words) {
    const key = word.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase()
    if (['tiret', 'dash', 'hyphen'].includes(key)) continue
    const part = NUMBERS[key] ?? LETTERS[key] ?? (/^[a-z0-9]{1,4}$/.test(key) ? key : '')
    if (typeof part !== 'string' || !part) return ''
    code += part
  }
  return code.length === 8 ? code.toUpperCase() : ''
}

export function pcPairingCode(raw) {
  const text = raw.trim().replace(LEAD, '')
  const standalone = CODE_ONLY.exec(text)
  return standalone ? dictatedCode(text.slice(standalone[0].length)) : null
}

export function pcPairingCommand(raw) {
  const text = raw.trim().replace(LEAD, '')
  if (!COMMAND.test(text) || !TOPIC.test(text)) {
    const code = pcPairingCode(raw)
    return code ? { name: '', address: '', code } : null
  }
  const extracted = dictatedAddress(text)
  const marker = CODE.exec(extracted.text)
  const head = marker ? extracted.text.slice(0, marker.index) : extracted.text
  const nameText = PC.exec(head.trim())?.[1]?.trim() ?? ''
  let name = ''
  try { name = pcName(nameText) } catch { /* ask for a supported name */ }
  return {
    name,
    address: extracted.address,
    code: marker ? dictatedCode(extracted.text.slice(marker.index + marker[0].length).split(/[,;\n]/u, 1)[0]) : '',
  }
}

// Captions and voice diagnostics should never show the code from a pairing request.
export function pairingPreview(raw) {
  const text = raw.trim().replace(LEAD, '')
  if ((COMMAND.test(text) && TOPIC.test(text)) || CODE_ONLY.test(text)) return '•••'
  return raw
}
