import { BACKEND, BRIDGE_HTTP_URL, BRIDGE_IS_HOST } from '../config'
import { createPcPairing } from '../../shared/pc-pairing-command.mjs'
import { pcAddress, withPairedPc } from '../../shared/pc-pairing.mjs'
import { submitCode } from './access'
import { isAndroid } from './android'
import { bridgeFetch, forgetPcAccess } from './bridgeAuth'
import { androidPairedPcs, readDeviceSettings, saveDeviceSettings } from './deviceSettings'

export type PairedPC = { name: string; address: string }
type Pairing = { pcs: PairedPC[]; allowWrites: boolean }

export const desktopPairingAvailable = () => !isAndroid && BACKEND === 'bridge' && !BRIDGE_IS_HOST &&
  ['localhost', '127.0.0.1', '[::1]'].includes(window.location.hostname)

export async function desktopPairing(init: RequestInit = {}, address?: string): Promise<Pairing> {
  const url = new URL('/paired-pc', BRIDGE_HTTP_URL)
  if (address) url.searchParams.set('address', address)
  const timeout = AbortSignal.timeout(25_000)
  const response = await fetch(url, {
    ...init, cache: 'no-store', redirect: 'error', signal: init.signal ? AbortSignal.any([timeout, init.signal]) : timeout,
  }).catch(() => { throw new Error('Le service de jumelage de cet Omni est indisponible.') })
  const data = await response.json().catch(() => null)
  if (!response.ok || !Array.isArray(data?.pcs) || typeof data?.allowWrites !== 'boolean') {
    throw new Error(data?.error ?? 'Le service de jumelage de cet Omni est indisponible.')
  }
  return data
}

export async function pairDesktopPc({ address, name, code }: PairedPC & { code: string }, signal?: AbortSignal) {
  return desktopPairing({
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ address: pcAddress(address), name, code }), signal,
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
    if (!code) throw new Error('Ce PC demande son code d’accès à huit caractères.')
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

export const devicePairing = () => createPcPairing(async (peer, signal) => {
  if (isAndroid) return pairAndroidPc(peer, peer.code)
  if (!desktopPairingAvailable()) throw new Error('Ouvrez l’Omni local pour associer un PC.')
  return pairDesktopPc(peer, signal)
})
