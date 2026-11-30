import type { Tool } from './agent-loop.mjs'
import type { SendPairedFile } from './device-pairing.mjs'
export function remoteDeviceTools(fetcher: (input: string, init?: RequestInit) => Promise<Response>, url: string,
  files: { upload(options: { path: string; url: string; token: string }): Promise<{ path: string }> },
  token: () => string, signal?: AbortSignal, trace?: Record<string, string>, smallContext?: () => boolean,
  sendFile?: SendPairedFile): Promise<{ tools: Tool[]; system: string }>
