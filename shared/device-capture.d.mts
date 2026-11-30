import type { Tool } from './agent-loop.mjs'
export function captureDeviceScreen(request: (path: string, init?: RequestInit) => Promise<Response>, signal?: AbortSignal):
  Promise<{ name: string; bytes: Uint8Array<ArrayBuffer>; width: number; height: number }>
export function captureDeviceTool(capture: (device?: string, options?: { signal?: AbortSignal }) => Promise<string>): Tool
