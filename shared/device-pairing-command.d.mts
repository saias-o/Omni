import type { PairDevice } from './device-pairing.mjs'
export function devicePairingInput(raw: string, awaitingCode?: boolean): {
  text: string; addresses: string[]; code: string; codeMentioned: boolean
}
export function pairingPreview(raw: string): string
export function createDevicePairing(
  pairOnDevice: (device: { name: string; address: string; code: string }, signal?: AbortSignal) => Promise<unknown>,
): { preview(text: string): string; prepare(text: string): { text: string; pair?: PairDevice } }
