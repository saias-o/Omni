import { BACKEND, BRIDGE_HTTP_URL, BRIDGE_IS_HOST } from '../config'
import { pcPairingCode, pcPairingCommand } from '../../shared/pc-pairing-command.mjs'
import { pcAddress, withPairedPc } from '../../shared/pc-pairing.mjs'
import { submitCode } from './access'
import { isAndroid } from './android'
import { bridgeFetch, forgetPcAccess } from './bridgeAuth'
import { androidPairedPcs, readDeviceSettings, saveDeviceSettings } from './deviceSettings'
import { detect, spoken } from './language'

export type PairedPC = { name: string; address: string }
type Pairing = { pcs: PairedPC[]; allowWrites: boolean }

export const desktopPairingAvailable = () => !isAndroid && BACKEND === 'bridge' && !BRIDGE_IS_HOST &&
  ['localhost', '127.0.0.1', '[::1]'].includes(window.location.hostname)

export async function desktopPairing(init: RequestInit = {}, address?: string): Promise<Pairing> {
  const url = new URL('/paired-pc', BRIDGE_HTTP_URL)
  if (address) url.searchParams.set('address', address)
  const response = await fetch(url, {
    ...init, cache: 'no-store', redirect: 'error', signal: AbortSignal.timeout(25_000),
  }).catch(() => { throw new Error('Le service de jumelage de cet Omni est indisponible.') })
  const data = await response.json().catch(() => null)
  if (!response.ok || !Array.isArray(data?.pcs) || typeof data?.allowWrites !== 'boolean') {
    throw new Error(data?.error ?? 'Le service de jumelage de cet Omni est indisponible.')
  }
  return data
}

export async function pairDesktopPc({ address, name, code }: PairedPC & { code: string }) {
  return desktopPairing({
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ address: pcAddress(address), name, code }),
  })
}

async function pairAndroidPc(peer: PairedPC, code: string) {
  const settings = readDeviceSettings()
  const previous = androidPairedPcs(settings)
  const next = withPairedPc(previous, peer)
  const response = await bridgeFetch(`${peer.address}/auth`, { redirect: 'error', signal: AbortSignal.timeout(6000) }, peer.address)
    .catch(() => { throw new Error('Le PC distant est injoignable. Vérifiez Omni et Tailscale.') })
  if (!response.ok) throw new Error('Le PC distant refuse le jumelage. Vérifiez son accès dans Tailscale.')
  const state = await response.json().catch(() => null)
  if (typeof state?.required !== 'boolean') throw new Error('Aucun service de jumelage Omni à cette adresse.')
  if (state.required && !state.ok) {
    const verdict = await submitCode(code, peer.address)
    if (verdict !== 'ok') throw new Error(verdict === 'wrong' ? 'Code d’accès incorrect.' : verdict === 'locked'
      ? 'Trop de tentatives. Réessayez dans quelques minutes.' : 'PC distant injoignable.')
  }
  // Renaming a PC keeps its position in Android's list of inference hosts.
  const pcs = settings.pcs.filter(address => next.some(item => item.address === address))
  if (!pcs.includes(peer.address)) pcs.push(peer.address)
  saveDeviceSettings({ ...settings, pcs, pcNames: Object.fromEntries(next.map(item => [item.address, item.name])) })
  for (const item of previous) if (!pcs.includes(item.address)) forgetPcAccess(item.address)
}

export function createPrivatePcTurn() {
  let pending: (PairedPC & { until: number }) | undefined
  return (text: string) => {
    if (pending && Date.now() >= pending.until) pending = undefined
    const code = pending ? pcPairingCode(text) : null
    const request = pending && code !== null ? { name: pending.name, address: pending.address, code } : pcPairingCommand(text)
    if (!request) return null
    const french = (detect(text) ?? spoken()) === 'fr'
    pending = undefined
    return {
      label: french ? 'Associer un PC distant' : 'Pair a remote PC',
      async run() {
        if (!isAndroid && !desktopPairingAvailable()) return french
          ? 'Pour mémoriser ce PC, ouvre l’Omni local et redis la demande.'
          : 'Open your local Omni and repeat the request to remember this PC.'
        if (!request.address || !request.name) return french
          ? 'Donne-moi le nom du PC, son adresse Tailscale et son code.'
          : 'Give me the PC name, its Tailscale address and its code.'
        try {
          const peer = { address: pcAddress(request.address), name: request.name }
          if (!request.code) {
            pending = { ...peer, until: Date.now() + 90_000 }
            return french ? 'J’ai le nom et l’adresse. Dis « le code est », puis épelle les huit caractères.'
              : 'I have the name and address. Say “the code is” and spell the eight characters.'
          }
          if (isAndroid) await pairAndroidPc(peer, request.code)
          else await pairDesktopPc({ ...peer, code: request.code })
          return french
            ? `Le PC « ${peer.name} » est associé. Je m’en souviendrai après redémarrage.`
            : `“${peer.name}” is paired. I’ll remember it after a restart.`
        } catch (error) {
          return error instanceof Error ? error.message : 'Le jumelage a échoué.'
        }
      },
    }
  }
}
