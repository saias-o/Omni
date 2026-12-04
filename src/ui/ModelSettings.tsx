import { useRef, useState } from 'react'
import { IS_FRENCH } from '../config'
import { chooseSaiasModel } from '../lib/bridge'
import { desktopPairingAvailable } from '../lib/devicePairingClient'
import { useStore } from '../store'
import { DevicePairingSettings } from './DevicePairingSettings'
import { ForesightSettings } from './ForesightSettings'
import './model-settings.css'

export function ModelSettings() {
  const inventory = useStore(state => state.saiasModels)
  const choice = useStore(state => state.saiasModelChoice)
  const dialog = useRef<HTMLDialogElement>(null)
  const [open, setOpen] = useState(false)
  const canPair = desktopPairingAvailable()
  if (!inventory && !canPair) return null

  const { models, defaultModel } = inventory ?? { models: [], defaultModel: '' }
  const defaultProfile = models.find(model => model.id === defaultModel)
  const settings = IS_FRENCH ? 'Paramètres' : 'Settings'
  const mark = (model: (typeof models)[number]) => model.cloud
    ? IS_FRENCH ? 'Cloud, compte Claude Code' : 'Cloud, Claude Code login'
    : model.vision ? 'Vision' : IS_FRENCH ? 'Texte seul' : 'Text only'
  const label = (model: (typeof models)[number]) => `${model.id} · ${model.name} · ${mark(model)}`

  return (
    <>
      <button className="model-settings-toggle" type="button" aria-label={settings} title={settings}
        onClick={() => { dialog.current?.showModal(); setOpen(true) }}>
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden="true">
          <path d="M4 6h16M4 12h16M4 18h16M8 3v6m8 0v6m-6 0v6" />
        </svg>
      </button>
      <dialog ref={dialog} className="model-settings" aria-labelledby="model-settings-title" onClose={() => setOpen(false)}>
        <h2 id="model-settings-title">{settings}</h2>
        {inventory && <>
          <label htmlFor="omni-saias-model">{IS_FRENCH ? 'Modèle' : 'Model'}</label>
          <select id="omni-saias-model" value={choice} onChange={event => chooseSaiasModel(event.target.value)}>
            <option value="">{IS_FRENCH ? 'Par défaut' : 'Default'} · {defaultProfile
              ? label(defaultProfile)
              : `${defaultModel} (${IS_FRENCH ? 'à installer' : 'install required'})`}</option>
            {models.filter(model => model.id !== defaultModel || model.id === choice).map(model => (
              <option key={model.id} value={model.id}>{label(model)}</option>
            ))}
          </select>
          <p>{IS_FRENCH ? 'Ce choix s’applique au prochain message et reste enregistré dans ce navigateur.' : 'Applies to your next message and is saved in this browser.'}</p>
          {!defaultProfile && <p>{IS_FRENCH
            ? `Choisis un profil installé ou ajoute ${defaultModel} dans l’installateur SAIAS, puis redémarre SAIAS et Omni.`
            : `Choose an installed profile or add ${defaultModel} in the SAIAS installer, then restart SAIAS and Omni.`}</p>}
        </>}
        {canPair && open && <DevicePairingSettings />}
        {canPair && open && <ForesightSettings />}
        <form method="dialog">
          <button type="submit">{IS_FRENCH ? 'Fermer' : 'Close'}</button>
        </form>
      </dialog>
    </>
  )
}
