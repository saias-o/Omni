import { useEffect, useState, type FormEvent } from 'react'
import { BRIDGE_HTTP_URL, IS_FRENCH } from '../config'
import { pcAddress } from '../lib/deviceSettings'

type Pairing = { address: string | null; allowWrites: boolean }

const T = IS_FRENCH ? {
  title: 'PC distant',
  address: 'Adresse Tailscale',
  code: 'Code d’accès',
  pair: 'Associer',
  forget: 'Oublier ce PC',
  loading: 'Lecture du jumelage…',
  working: 'Veuillez patienter…',
  paired: 'PC associé',
  pairError: 'Le service de jumelage de cet Omni est indisponible.',
  readOnly: 'L’envoi de fichiers est disponible en mode PC complet.',
  example: 'Joins un fichier, puis demande « Envoie ce fichier au PC distant ». Tu peux aussi indiquer son chemin.',
} : {
  title: 'Remote PC',
  address: 'Tailscale address',
  code: 'Access code',
  pair: 'Pair',
  forget: 'Forget this PC',
  loading: 'Loading pairing…',
  working: 'Please wait…',
  paired: 'Paired PC',
  pairError: 'This Omni instance could not reach its pairing service.',
  readOnly: 'File transfers are available in full PC mode.',
  example: 'Attach a file and ask “Send this file to the remote PC.” You can also give Omni its path.',
}

async function pairingRequest(init: RequestInit = {}): Promise<Pairing> {
  const res = await fetch(`${BRIDGE_HTTP_URL}/paired-pc`, {
    ...init, cache: 'no-store', redirect: 'error', signal: AbortSignal.timeout(25_000),
  }).catch(() => { throw new Error(T.pairError) })
  const data = await res.json().catch(() => null)
  if (!res.ok) throw new Error(data?.error ?? T.pairError)
  if (typeof data?.allowWrites !== 'boolean') throw new Error(T.pairError)
  return data
}

export function PcPairingSettings() {
  const [pairing, setPairing] = useState<Pairing | null>(null)
  const [address, setAddress] = useState('')
  const [code, setCode] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  useEffect(() => {
    let active = true
    void pairingRequest().then((saved) => {
      if (!active) return
      setPairing(saved)
      setAddress(saved.address ?? '')
    }).catch((err) => { if (active) setError(err.message) })
    return () => { active = false }
  }, [])

  const change = async (method: 'POST' | 'DELETE') => {
    setBusy(true)
    setError('')
    try {
      const saved = await pairingRequest(method === 'DELETE' ? { method } : {
        method, headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ address: pcAddress(address), code }),
      })
      setPairing(saved)
      setAddress(saved.address ?? '')
    } catch (err) {
      setError(err instanceof Error ? err.message : T.pairError)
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
      {pairing.address && <p role="status">{T.paired} <strong>{pairing.address}</strong></p>}
      <label htmlFor="omni-pc-address">{T.address}</label>
      <input id="omni-pc-address" type="url" required autoComplete="url" placeholder="https://pc.nom.ts.net"
        value={address} disabled={busy} onChange={(event) => setAddress(event.target.value)} />
      <label htmlFor="omni-pc-code">{T.code}</label>
      <input id="omni-pc-code" type="password" autoComplete="off" placeholder="XXXX-XXXX" maxLength={9}
        value={code} disabled={busy} onChange={(event) => setCode(event.target.value)} />
      <div className="pc-pairing-actions">
        <button type="submit" disabled={busy}>{T.pair}</button>
        {pairing.address && <button type="button" disabled={busy} onClick={() => void change('DELETE')}>{T.forget}</button>}
      </div>
      {busy && <p role="status">{T.working}</p>}
      <p>{pairing.allowWrites ? T.example : T.readOnly}</p>
    </form>}
    {error && <p role="alert">{error}</p>}
  </section>
}
