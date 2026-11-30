import type { Tool } from './agent-loop.mjs'
export function pcAddress(raw: unknown): string
export function pcName(raw?: unknown): string
export function pcKey(name?: string): string
export function selectPairedPc<T extends { name: string; address: string }>(pcs: T[], name?: string): T
export function withPairedPc<T extends { name: string; address: string }>(pcs: T[], pc: T): T[]
export type PairingRequest = { name?: string; address?: string }
export type PairDevice = (args: PairingRequest, options?: { signal?: AbortSignal }) => Promise<string>
export function pairDeviceTool(pair: PairDevice): Tool
export type SendPairedFile = (path: string, options: { pc?: string; signal?: AbortSignal }) => Promise<{ path: string; name: string; size: number }>
export function uploadToPc(send: SendPairedFile): Tool
