import type { Tool } from './agent-loop.mjs'
export type Peer = { name: string; address: string }
type Connection = { name: string; fetch(path: string, init?: RequestInit): Promise<Response> }
export function deviceScope(text: string, peers: Peer[], previous?: Peer[] | null): Peer[] | null
export function scopePrompt(scope: Peer[] | null): string
export function resolveDevice(peers: Peer[], scope: Peer[] | null, name?: string): Peer
export function deviceCaption(peer: Peer): string
export function fetchDeviceFile(request: Connection['fetch'], path: string, signal?: AbortSignal): Promise<{ response: Response; name: string }>
export function downloadDeviceTool(download: (path: string, device?: string, signal?: AbortSignal) =>
  Promise<{ path: string; name: string; size: number; device: string }>): Tool
export function isDeviceAction(name: string): boolean
export function routeDeviceActions(tools: Tool[], scope: () => Peer[] | null,
  execute: ReturnType<typeof deviceLink>['execute'], remoteName?: (name: string) => string | undefined): Tool[]
export function deviceLink(options: { connect(name?: string): Promise<Connection>;
  allowWrites?: boolean;
  showImages?: (images: { data: string; mimeType: string }[], device: string, signal?: AbortSignal) => Promise<number>;
  trace?: () => Record<string, string> | undefined }): {
    tool: Tool
    execute(input: { device?: string; tool?: string; args?: Record<string, unknown> }, options?: { signal?: AbortSignal }): Promise<string>
  }
