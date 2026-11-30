import { BACKEND, BRIDGE_HTTP_URL, BRIDGE_IS_HOST } from '../config'
import { createDevicePairing } from '../../shared/device-pairing-command.mjs'
import { deviceAddress, withPairedDevice } from '../../shared/device-pairing.mjs'
import { submitCode } from './access'
import { isAndroid } from './android'
import { bridgeFetch, forgetDeviceAccess } from './bridgeAuth'
import { androidPairedDevices, readDeviceSettings, saveDeviceSettings } from './deviceSettings'

export type PairedDevice = { name: string; address: string }
type Pairing = { devices: PairedDevice[]; allowWrites: boolean }

export const desktopPairingAvailable = () => !isAndroid && BACKEND === 'bridge' && !BRIDGE_IS_HOST &&
  ['localhost', '127.0.0.1', '[::1]'].includes(window.location.hostname)

export async function desktopPairing(init: RequestInit = {}, address?: string): Promise<Pairing> {
  const url = new URL('/paired-devices', BRIDGE_HTTP_URL)
  if (address) url.searchParams.set('address', address)
  const timeout = AbortSignal.timeout(25_000)
  const response = await fetch(url, {
    ...init, cache: 'no-store', redirect: 'error', signal: init.signal ? AbortSignal.any([timeout, init.signal]) : timeout,
  }).catch(() => { throw new Error('Le service de jumelage de cet Omni est indisponible.') })
  const data = await response.json().catch(() => null)
  if (!response.ok || !Array.isArray(data?.devices) || typeof data?.allowWrites !== 'boolean') {
    throw new Error(data?.error ?? 'Le service de jumelage de cet Omni est indisponible.')
  }
  return data
}

export async function pairDesktopDevice({ address, name, code }: PairedDevice & { code: string }, signal?: AbortSignal) {
  return desktopPairing({
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ address: deviceAddress(address), name, code }), signal,
  })
}

async function pairAndroidDevice(peer: PairedDevice, code: string) {
  const settings = readDeviceSettings()
  const previous = androidPairedDevices(settings)
  const next = withPairedDevice(previous, peer)
  const response = await bridgeFetch(`${peer.address}/auth`, { redirect: 'error', signal: AbortSignal.timeout(6000) }, peer.address)
    .catch(() => { throw new Error('Le device distant est injoignable. Vérifiez Omni et Tailscale.') })
  if (!response.ok) throw new Error('Le device distant refuse le jumelage. Vérifiez son accès dans Tailscale.')
  const state = await response.json().catch(() => null)
  if (typeof state?.required !== 'boolean') throw new Error('Aucun service de jumelage Omni à cette adresse.')
  if (state.required && !state.ok) {
    if (!code) throw new Error('Ce device demande son code d’accès à huit caractères.')
    const verdict = await submitCode(code, peer.address)
    if (verdict !== 'ok') throw new Error(verdict === 'wrong' ? 'Code d’accès incorrect.' : verdict === 'locked'
      ? 'Trop de tentatives. Réessayez dans quelques minutes.' : 'device distant injoignable.')
  }
  // Renaming a device keeps its position in Android's list of inference hosts.
  const devices = settings.devices.filter(address => next.some(item => item.address === address))
  if (!devices.includes(peer.address)) devices.push(peer.address)
  saveDeviceSettings({ ...settings, devices, deviceNames: Object.fromEntries(next.map(item => [item.address, item.name])) })
  for (const item of previous) if (!devices.includes(item.address)) forgetDeviceAccess(item.address)
}

export const devicePairing = () => createDevicePairing(async (peer, signal) => {
  if (isAndroid) return pairAndroidDevice(peer, peer.code)
  if (!desktopPairingAvailable()) throw new Error('Ouvrez l’Omni local pour associer un device.')
  return pairDesktopDevice(peer, signal)
})
