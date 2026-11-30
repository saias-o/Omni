import { useEffect, useState, type FormEvent } from 'react'
import { IS_FRENCH } from '../config'
import { desktopPairing, pairDesktopPc } from '../lib/pcPairing'

type Pairing = Awaited<ReturnType<typeof desktopPairing>>

const T = IS_FRENCH ? {
  title: 'PC distant',
  name: 'Nom du PC',
  selection: 'PC associés',
  newPc: 'Nouveau PC',
  address: 'Adresse Tailscale',
  code: 'Code d’accès',
  pair: 'Associer',
  forget: 'Oublier ce PC',
  loading: 'Lecture du jumelage…',
  working: 'Veuillez patienter…',
  failed: 'Le jumelage a échoué.',
  readOnly: 'L’envoi de fichiers est disponible en mode PC complet.',
  example: 'Joins un fichier, puis demande « Envoie ce fichier au PC Bureau ». Tu peux aussi indiquer son chemin.',
} : {
  title: 'Remote PC',
  name: 'PC name',
  selection: 'Paired PCs',
  newPc: 'New PC',
  address: 'Tailscale address',
  code: 'Access code',
  pair: 'Pair',
  forget: 'Forget this PC',
  loading: 'Loading pairing…',
  working: 'Please wait…',
  failed: 'Pairing failed.',
  readOnly: 'File transfers are available in full PC mode.',
  example: 'Attach a file and ask “Send this file to the Office PC.” You can also give Omni its path.',
}

export function PcPairingSettings() {
  const [pairing, setPairing] = useState<Pairing | null>(null)
  const [selected, setSelected] = useState('')
  const [name, setName] = useState('')
  const [address, setAddress] = useState('')
  const [code, setCode] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  const select = (pcs: Pairing['pcs'], address: string) => {
    setSelected(address)
    setAddress(address)
    setName(pcs.find(pc => pc.address === address)?.name ?? '')
    setCode('')
  }

  useEffect(() => {
    let active = true
    void desktopPairing().then((saved) => {
      if (!active) return
      setPairing(saved)
      select(saved.pcs, saved.pcs.at(-1)?.address ?? '')
    }).catch((err) => { if (active) setError(err.message) })
    return () => { active = false }
  }, [])

  const change = async (method: 'POST' | 'DELETE') => {
    setBusy(true)
    setError('')
    try {
      const saved = method === 'DELETE'
        ? await desktopPairing({ method }, selected)
        : await pairDesktopPc({ address, name, code })
      setPairing(saved)
      select(saved.pcs, saved.pcs.at(-1)?.address ?? '')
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

  return <section className="pc-pairing" aria-labelledby="omni-pc-title">
    <h3 id="omni-pc-title">{T.title}</h3>
    {!pairing && !error && <p role="status">{T.loading}</p>}
    {pairing && <form onSubmit={submit}>
      {pairing.pcs.length > 0 && <>
        <label htmlFor="omni-pc-selection">{T.selection}</label>
        <select id="omni-pc-selection" value={selected} disabled={busy}
          onChange={event => select(pairing.pcs, event.target.value)}>
          <option value="">{T.newPc}</option>
          {pairing.pcs.map(pc => <option key={pc.address} value={pc.address}>{pc.name || pc.address}</option>)}
        </select>
      </>}
      <label htmlFor="omni-pc-name">{T.name}</label>
      <input id="omni-pc-name" maxLength={48} value={name} disabled={busy} onChange={(event) => setName(event.target.value)} />
      <label htmlFor="omni-pc-address">{T.address}</label>
      <input id="omni-pc-address" type="url" required autoComplete="url" placeholder="https://pc.nom.ts.net"
        value={address} disabled={busy} onChange={(event) => setAddress(event.target.value)} />
      <label htmlFor="omni-pc-code">{T.code}</label>
      <input id="omni-pc-code" type="password" autoComplete="off" placeholder="XXXX-XXXX" maxLength={9}
        value={code} disabled={busy} onChange={(event) => setCode(event.target.value)} />
      <div className="pc-pairing-actions">
        <button type="submit" disabled={busy}>{T.pair}</button>
        {selected && <button type="button" disabled={busy} onClick={() => void change('DELETE')}>{T.forget}</button>}
      </div>
      {busy && <p role="status">{T.working}</p>}
      <p>{pairing.allowWrites ? T.example : T.readOnly}</p>
    </form>}
    {error && <p role="alert">{error}</p>}
  </section>
}
