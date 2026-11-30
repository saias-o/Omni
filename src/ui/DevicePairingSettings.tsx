import { useEffect, useState, type FormEvent } from 'react'
import { IS_FRENCH } from '../config'
import { desktopPairing, pairDesktopDevice } from '../lib/devicePairingClient'

type Pairing = Awaited<ReturnType<typeof desktopPairing>>

const T = IS_FRENCH ? {
  title: 'device distant',
  name: 'Nom du device',
  selection: 'device associés',
  newDevice: 'Nouveau device',
  address: 'Adresse Tailscale',
  code: 'Code d’accès',
  pair: 'Associer',
  forget: 'Oublier ce device',
  loading: 'Lecture du jumelage…',
  working: 'Veuillez patienter…',
  failed: 'Le jumelage a échoué.',
  readOnly: 'L’envoi de fichiers est disponible en mode device complet.',
  example: 'Joins un fichier, puis demande « Envoie ce fichier au device Bureau ». Tu peux aussi indiquer son chemin.',
} : {
  title: 'Remote device',
  name: 'device name',
  selection: 'Paired devices',
  newDevice: 'New device',
  address: 'Tailscale address',
  code: 'Access code',
  pair: 'Pair',
  forget: 'Forget this device',
  loading: 'Loading pairing…',
  working: 'Please wait…',
  failed: 'Pairing failed.',
  readOnly: 'File transfers are available in full device mode.',
  example: 'Attach a file and ask “Send this file to the Office device.” You can also give Omni its path.',
}

export function DevicePairingSettings() {
  const [pairing, setPairing] = useState<Pairing | null>(null)
  const [selected, setSelected] = useState('')
  const [name, setName] = useState('')
  const [address, setAddress] = useState('')
  const [code, setCode] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  const select = (devices: Pairing['devices'], address: string) => {
    setSelected(address)
    setAddress(address)
    setName(devices.find(device => device.address === address)?.name ?? '')
    setCode('')
  }

  useEffect(() => {
    let active = true
    void desktopPairing().then((saved) => {
      if (!active) return
      setPairing(saved)
      select(saved.devices, saved.devices.at(-1)?.address ?? '')
    }).catch((err) => { if (active) setError(err.message) })
    return () => { active = false }
  }, [])

  const change = async (method: 'POST' | 'DELETE') => {
    setBusy(true)
    setError('')
    try {
      const saved = method === 'DELETE'
        ? await desktopPairing({ method }, selected)
        : await pairDesktopDevice({ address, name, code })
      setPairing(saved)
      select(saved.devices, saved.devices.at(-1)?.address ?? '')
    } catch (err) {
      setError(err instanceof Error ? err.message : T.failed)
    } finally {
      setCode('')
      setBusy(false)
    }
  }

  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (!busy) void change('POST')
  }

  return <section className="device-pairing" aria-labelledby="omni-device-title">
    <h3 id="omni-device-title">{T.title}</h3>
    {!pairing && !error && <p role="status">{T.loading}</p>}
    {pairing && <form onSubmit={submit}>
      {pairing.devices.length > 0 && <>
        <label htmlFor="omni-device-selection">{T.selection}</label>
        <select id="omni-device-selection" value={selected} disabled={busy}
          onChange={event => select(pairing.devices, event.target.value)}>
          <option value="">{T.newDevice}</option>
          {pairing.devices.map(device => <option key={device.address} value={device.address}>{device.name || device.address}</option>)}
        </select>
      </>}
      <label htmlFor="omni-device-name">{T.name}</label>
      <input id="omni-device-name" maxLength={48} value={name} disabled={busy} onChange={(event) => setName(event.target.value)} />
      <label htmlFor="omni-device-address">{T.address}</label>
      <input id="omni-device-address" type="url" required autoComplete="url" placeholder="https://device.nom.ts.net"
        value={address} disabled={busy} onChange={(event) => setAddress(event.target.value)} />
      <label htmlFor="omni-device-code">{T.code}</label>
      <input id="omni-device-code" type="password" autoComplete="off" placeholder="XXXX-XXXX" maxLength={9}
        value={code} disabled={busy} onChange={(event) => setCode(event.target.value)} />
      <div className="device-pairing-actions">
        <button type="submit" disabled={busy}>{T.pair}</button>
        {selected && <button type="button" disabled={busy} onClick={() => void change('DELETE')}>{T.forget}</button>}
      </div>
      {busy && <p role="status">{T.working}</p>}
      <p>{pairing.allowWrites ? T.example : T.readOnly}</p>
    </form>}
    {error && <p role="alert">{error}</p>}
  </section>
}
