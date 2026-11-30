import { pcAddress } from '../../shared/pc-pairing.mjs'

export { pcAddress }

export type DeviceSettings = { mode: 'auto' | 'pc' | 'device'; pcs: string[]; pcNames: Record<string, string>; backend: 'gpu' | 'cpu'; wifiOnly: boolean }
const KEY = 'omni-device-settings-v1'

export function readDeviceSettings(): DeviceSettings {
  try {
    const saved = JSON.parse(localStorage.getItem(KEY) ?? '{}')
    return {
      mode: ['auto', 'pc', 'device'].includes(saved.mode) ? saved.mode : 'auto',
      pcs: Array.isArray(saved.pcs) ? saved.pcs.filter((v: unknown) => typeof v === 'string').slice(0, 8) : [],
      pcNames: saved.pcNames && typeof saved.pcNames === 'object' ? saved.pcNames : {},
      backend: saved.backend === 'cpu' ? 'cpu' : 'gpu',
      wifiOnly: saved.wifiOnly !== false,
    }
  } catch { return { mode: 'auto', pcs: [], pcNames: {}, backend: 'gpu', wifiOnly: true } }
}

export function saveDeviceSettings(settings: DeviceSettings): void {
  const pcs = settings.pcs.map(pcAddress)
  const pcNames = Object.fromEntries(pcs.flatMap(address => settings.pcNames[address] ? [[address, settings.pcNames[address]]] : []))
  localStorage.setItem(KEY, JSON.stringify({ ...settings, pcs, pcNames }))
}

export function androidPairedPcs(settings = readDeviceSettings()) {
  return settings.pcs.map(address => ({ address, name: typeof settings.pcNames[address] === 'string' ? settings.pcNames[address] : '' }))
}
