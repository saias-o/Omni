import type { Tool } from './agent-loop.mjs'
export function deviceAddress(raw: unknown): string
export function deviceName(raw?: unknown): string
export function deviceKey(name?: string): string
export function selectPairedDevice<T extends { name: string; address: string }>(devices: T[], name?: string): T
export function withPairedDevice<T extends { name: string; address: string }>(devices: T[], device: T): T[]
export type PairingRequest = { name?: string; address?: string }
export type PairDevice = (args: PairingRequest, options?: { signal?: AbortSignal }) => Promise<string>
export function pairDeviceTool(pair: PairDevice): Tool
export type SendPairedFile = (path: string, options: { device?: string; signal?: AbortSignal }) => Promise<{ path: string; name: string; size: number }>
export function uploadToDevice(send: SendPairedFile): Tool
