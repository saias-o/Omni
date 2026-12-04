import { useEffect, useState } from 'react'
import { isAndroid, OmniFiles, OmniLlm, OmniModels } from '../lib/android'
import { readDeviceSettings, saveDeviceSettings, deviceAddress } from '../lib/deviceSettings'
import { submitCode } from '../lib/access'
import { bridgeFetch, forgetDeviceAccess } from '../lib/bridgeAuth'
import { ForesightSettings } from './ForesightSettings'
import './android-settings.css'

export function AndroidSettings() {
  const [open, setOpen] = useState(false)
  const [settings, setSettings] = useState(readDeviceSettings)
  const [devices, setDevices] = useState(settings.devices.join('\n'))
  const [code, setCode] = useState('')
  const [codeDevice, setCodeDevice] = useState<string | null>(null)
  const [model, setModel] = useState('')
  const [status, setStatus] = useState('')
  const [busy, setBusy] = useState(false)
  const [progress, setProgress] = useState<number | null>(null)
  const [granted, setGranted] = useState(false)

  useEffect(() => {
    if (!isAndroid) return
    let stopped = false
    const refresh = () => {
      void OmniModels.status().then((s) => { if (!stopped) { setModel(s.path); setBusy(s.downloading) } })
      void OmniFiles.status().then((s) => { if (!stopped) setGranted(s.granted) })
    }
    refresh()
    window.addEventListener('focus', refresh)
    const listener = OmniModels.addListener('progress', (e) => {
      if (!stopped && e.total > 0) setProgress(Math.min(100, e.received / e.total * 100))
    })
    return () => { stopped = true; window.removeEventListener('focus', refresh); void listener.then((l) => l.remove()) }
  }, [])

  useEffect(() => {
    setCodeDevice(null)
    if (!isAndroid || !open || !devices.trim()) return
    const abort = new AbortController()
    let device: string
    try { device = deviceAddress(devices.split('\n')[0]) } catch { return }
    void bridgeFetch(`${device}/auth`, { signal: AbortSignal.any([abort.signal, AbortSignal.timeout(2500)]) }, device)
      .then(async (res) => {
        if (!res.ok) return
        const access = await res.json()
        if (!abort.signal.aborted && access.required && !access.ok) setCodeDevice(device)
      }).catch(() => {})
    return () => abort.abort()
  }, [open, devices])

  if (!isAndroid) return null

  const run = async (action: () => Promise<void>) => {
    setStatus(''); setBusy(true)
    try { await action() }
    catch (e) { setStatus(e instanceof Error ? e.message : String(e)) }
    finally { setBusy(false) }
  }

  const addresses = () => devices.split('\n').map((s) => s.trim()).filter(Boolean).map(deviceAddress)
  const save = (next: string[]) => {
    const previous = readDeviceSettings().devices
    saveDeviceSettings({ ...settings, devices: next })
    for (const address of previous) {
      if (!next.includes(address)) forgetDeviceAccess(address)
    }
  }

  return <>
    <button className="android-settings-toggle" aria-label="Réglages Android" title="Réglages Android" onClick={() => {
      const saved = readDeviceSettings()
      setSettings(saved)
      setDevices(saved.devices.join('\n'))
      setOpen(true)
    }}>
      <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="1.6" aria-hidden="true"><path d="m9 3-1 3-3 1-2 4 2 2v3l4 3 3-1 3 1 4-3v-3l2-2-2-4-3-1-1-3Z" /><circle cx="12" cy="11" r="3" /></svg>
    </button>
    {open && <div className="android-settings-backdrop">
      <section className="android-settings" role="dialog" aria-modal="true" aria-labelledby="android-title">
        <button className="android-settings-close" onClick={() => setOpen(false)} aria-label="Fermer">×</button>
        <h2 id="android-title">OMNI sur ce téléphone</h2>
        <label>Cerveau
          <select value={settings.mode} onChange={(e) => setSettings({ ...settings, mode: e.target.value as typeof settings.mode })}>
            <option value="auto">Automatique : device disponible, sinon téléphone</option>
            <option value="remote">device distant</option>
            <option value="local">Gemma sur le téléphone</option>
          </select>
        </label>
        {Object.values(settings.deviceNames).length > 0 && <p>device nommés : {Object.values(settings.deviceNames).join(', ')}</p>}
        <label>Adresses HTTPS des device Tailscale, une par ligne
          <textarea value={devices} onChange={(e) => setDevices(e.target.value)} placeholder="https://device.nom.ts.net" rows={3} />
        </label>
        <p>Si le device exige un code, saisissez-le une fois pour mémoriser le jumelage sur ce téléphone.</p>
        <label>Calcul du modèle local
          <select value={settings.backend} onChange={(e) => setSettings({ ...settings, backend: e.target.value as 'cpu' | 'gpu' })}>
            <option value="gpu">GPU, avec repli CPU</option><option value="cpu">CPU</option>
          </select>
        </label>
        <button disabled={busy} onClick={() => void run(async () => {
          save(addresses())
          window.location.reload()
        })}>Enregistrer et reconnecter</button>
        <h3>Modèle Gemma</h3>
        <p>{model ? 'Modèle présent sur le téléphone.' : 'Téléchargez le modèle une seule fois (~2,6 Go), ou importez un fichier .litertlm.'}</p>
        <label className="android-checkbox"><input type="checkbox" checked={settings.wifiOnly} onChange={(e) => setSettings({ ...settings, wifiOnly: e.target.checked })} />Télécharger uniquement sur Wi-Fi non facturé</label>
        {progress !== null && <progress aria-label="Téléchargement du modèle" max={100} value={progress} />}
        <div className="android-actions">
          <button disabled={busy} onClick={() => void run(async () => {
            await OmniLlm.unload()
            const result = await OmniModels.download({ wifiOnly: settings.wifiOnly })
            setModel(result.path); setStatus('Modèle prêt. Vous pouvez parler à OMNI.')
          })}>Télécharger / reprendre</button>
          <button disabled={busy} onClick={() => void run(async () => {
            await OmniLlm.unload()
            setModel((await OmniModels.importModel()).path); setStatus('Modèle importé.')
          })}>Importer</button>
          {busy && <button onClick={() => void OmniModels.cancel()}>Pause</button>}
        </div>
        <h3>Fichiers Android</h3>
        <p>{granted ? 'Accès au stockage accordé.' : 'Autorisez le stockage partagé pour que OMNI puisse ranger vos fichiers.'}</p>
        <button onClick={() => void run(async () => { await OmniFiles.requestAccess() })}>Autoriser les fichiers</button>
        <ForesightSettings />
        {codeDevice && <>
        <h3>Ce device demande un code supplémentaire</h3>
        <label>Code d’accès<input type="password" value={code} onChange={(e) => setCode(e.target.value)} autoComplete="off" placeholder="XXXX-XXXX" /></label>
        <button disabled={busy || !code.trim()} onClick={() => void run(async () => {
          const next = addresses()
          const verdict = await submitCode(code, codeDevice)
          setCode('')
          if (verdict === 'ok') {
            save(next)
            window.location.reload()
          } else setStatus(verdict === 'wrong' ? 'Code d’accès incorrect.' : verdict === 'locked'
            ? 'Trop de tentatives. Réessayez dans quelques minutes.' : 'device distant injoignable.')
        })}>Associer le device</button>
        </>}
        <p role="status" aria-live="polite">{status}</p>
      </section>
    </div>}
  </>
}
