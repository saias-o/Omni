import type { PairDevice } from './pc-pairing.mjs'
export function pcPairingInput(raw: string, awaitingCode?: boolean): {
  text: string; addresses: string[]; code: string; codeMentioned: boolean
}
export function pairingPreview(raw: string): string
export function createPcPairing(
  pairOnDevice: (pc: { name: string; address: string; code: string }, signal?: AbortSignal) => Promise<unknown>,
): { preview(text: string): string; prepare(text: string): { text: string; pair?: PairDevice } }
