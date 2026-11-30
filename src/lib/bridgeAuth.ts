import { BRIDGE_HTTP_URL } from '../config'
import { isAndroid } from './android'

const sessionKey = (bridge: string) => `omni-access:${bridge}`
const pairingKey = (bridge: string) => `omni-device-pairing:${bridge}`

export function accessToken(bridge = BRIDGE_HTTP_URL): string {
  try { return (isAndroid ? localStorage.getItem(pairingKey(bridge)) : null) ?? sessionStorage.getItem(sessionKey(bridge)) ?? '' }
  catch { return '' }
}

export function saveAccessToken(token: string, bridge = BRIDGE_HTTP_URL): void {
  if (isAndroid) localStorage.setItem(pairingKey(bridge), token)
  else sessionStorage.setItem(sessionKey(bridge), token)
}

export function forgetDeviceAccess(bridge: string): void {
  if (isAndroid) localStorage.removeItem(pairingKey(bridge))
  sessionStorage.removeItem(sessionKey(bridge))
}

export function bridgeFetch(input: string, init: RequestInit = {}, bridge = BRIDGE_HTTP_URL): Promise<Response> {
  const headers = new Headers(init.headers)
  const token = accessToken(bridge)
  if (token && new URL(input).origin === new URL(bridge).origin) headers.set('authorization', `Bearer ${token}`)
  return fetch(input, { ...init, headers })
}
