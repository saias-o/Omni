import { deviceAddress } from '../../shared/device-pairing.mjs'

export { deviceAddress }

export type DeviceSettings = { mode: 'auto' | 'remote' | 'local'; devices: string[]; deviceNames: Record<string, string>; backend: 'gpu' | 'cpu'; wifiOnly: boolean }
const KEY = 'omni-device-settings-v1'

export function readDeviceSettings(): DeviceSettings {
  try {
    const saved = JSON.parse(localStorage.getItem(KEY) ?? '{}')
    return {
      mode: ['auto', 'remote', 'local'].includes(saved.mode) ? saved.mode : 'auto',
      devices: Array.isArray(saved.devices) ? saved.devices.filter((v: unknown) => typeof v === 'string').slice(0, 8) : [],
      deviceNames: saved.deviceNames && typeof saved.deviceNames === 'object' ? saved.deviceNames : {},
      backend: saved.backend === 'cpu' ? 'cpu' : 'gpu',
      wifiOnly: saved.wifiOnly !== false,
    }
  } catch { return { mode: 'auto', devices: [], deviceNames: {}, backend: 'gpu', wifiOnly: true } }
}

export function saveDeviceSettings(settings: DeviceSettings): void {
  const devices = settings.devices.map(deviceAddress)
  const deviceNames = Object.fromEntries(devices.flatMap(address => settings.deviceNames[address] ? [[address, settings.deviceNames[address]]] : []))
  localStorage.setItem(KEY, JSON.stringify({ ...settings, devices, deviceNames }))
}

export function androidPairedDevices(settings = readDeviceSettings()) {
  return settings.devices.map(address => ({ address, name: typeof settings.deviceNames[address] === 'string' ? settings.deviceNames[address] : '' }))
}
