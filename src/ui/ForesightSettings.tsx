import { useEffect, useState } from 'react'
import { IS_FRENCH } from '../config'
import { describeDays, type ForesightAction, type Source } from '../../shared/foresight.mjs'
import { foresightBackend, type ForesightState } from '../lib/foresight'
import './foresight.css'

const t = (fr: string, en: string) => (IS_FRENCH ? fr : en)
const time = (at: number) => new Date(at).toLocaleString(IS_FRENCH ? 'fr-FR' : 'en-GB', { dateStyle: 'short', timeStyle: 'short' })

const SOURCE_LABELS: Record<Source, [string, string]> = {
  habits: ['Habitudes d’utilisation : ce que vous demandez à Omni, et quand', 'Usage habits: what you ask Omni to do, and when'],
  calendar: ['Agenda', 'Calendar'],
  location: ['Position du téléphone, toutes les 15 minutes', 'Phone location, every 15 minutes'],
}

const STATUS: Record<string, [string, string]> = {
  scheduled: ['prévue', 'scheduled'], delivered: ['dite', 'said'], dismissed: ['écartée', 'dismissed'],
  expired: ['expirée', 'expired'], cancelled: ['annulée', 'cancelled'],
}

/**
 * Thinks ahead in Settings: a switch per source, quiet hours, and the whole log
 * — every routine and suggestion with the facts behind it — with a delete on
 * each entry and one for everything. The same screen on the PC and the phone.
 */
export function ForesightSettings() {
  const backend = foresightBackend()
  const [state, setState] = useState<ForesightState | null>(null)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [quiet, setQuiet] = useState({ from: '22:00', to: '07:00' })

  useEffect(() => {
    if (!backend) return
    let live = true
    backend.load().then((next) => { if (live) { setState(next); setQuiet(next.quiet) } }, (e) => { if (live) setError(String(e?.message ?? e)) })
    return () => { live = false }
  }, [backend])

  if (!backend) return null
  const act = async (action: ForesightAction) => {
    setBusy(true); setError('')
    try { setState(await backend.act(action)) } catch (e) { setError(e instanceof Error ? e.message : String(e)) } finally { setBusy(false) }
  }
  const remove = (kind: 'signal' | 'routine' | 'suggestion', id: string) =>
    <button type="button" disabled={busy} onClick={() => void act({ action: 'delete', kind, id })} aria-label={t('Supprimer', 'Delete')}>{t('Supprimer', 'Delete')}</button>
  const facts = (list: ForesightState['signals']) => list.length > 0 && <details>
    <summary>{t(`${list.length} fait(s)`, `${list.length} fact(s)`)}</summary>
    <ul>{list.map((fact) => <li key={fact.id}>{time(fact.at)} · {fact.label} {remove('signal', fact.id)}</li>)}</ul>
  </details>
  const available = (source: Source) => source === 'habits' || (source === 'calendar' ? state?.calendar : state?.location)

  return (
    <section className="foresight" aria-labelledby="foresight-title">
      <h3 id="foresight-title">{t('Anticipation', 'Thinks ahead')}</h3>
      <p>{t(
        'Omni apprend vos habitudes et vous propose de l’aide avant que vous ne la demandiez. Tout reste sur cet appareil ; les suggestions sont préparées par son modèle local. Désactiver une source efface ce qu’elle a appris.',
        'Omni learns your routines and offers help before you ask. Everything stays on this device; suggestions are prepared by its local model. Turning a source off deletes what it taught.',
      )}</p>
      {error && <p role="alert">{error}</p>}
      {state && <>
        {(['habits', 'calendar', 'location'] as Source[]).map((source) => available(source)
          ? <label key={source} className="foresight-switch">
            <input type="checkbox" checked={state.sources[source]} disabled={busy}
              onChange={(e) => void act({ action: 'source', source, on: e.target.checked })} />
            {t(...SOURCE_LABELS[source])} {state.counts[source] > 0 && `(${state.counts[source]})`}
          </label>
          : <p key={source} className="foresight-note">{source === 'calendar'
            ? t('Agenda : indiquez un fichier ou une adresse iCalendar dans OMNI_CALENDAR_ICS.', 'Calendar: name an iCalendar file or address in OMNI_CALENDAR_ICS.')
            : t('La position n’est apprise que sur le téléphone.', 'Location is learned on the phone only.')}</p>)}
        {state.permissions && Object.entries(state.permissions).some(([, value]) => value !== 'granted') && <p className="foresight-note">
          {t('Autorisations Android manquantes : ', 'Android permissions missing: ')}
          {Object.entries(state.permissions).filter(([, value]) => value !== 'granted').map(([name]) => name).join(', ')}.
          {t(' Pour la position en arrière-plan, choisissez « Toujours autoriser ».', ' For background location, choose “Allow all the time”.')}
        </p>}
        <div className="foresight-quiet">
          <span>{t('Silence entre', 'Quiet between')}</span>
          <input type="time" value={quiet.from} onChange={(e) => setQuiet({ ...quiet, from: e.target.value })} aria-label={t('Début du silence', 'Quiet from')} />
          <span>{t('et', 'and')}</span>
          <input type="time" value={quiet.to} onChange={(e) => setQuiet({ ...quiet, to: e.target.value })} aria-label={t('Fin du silence', 'Quiet until')} />
          <button type="button" disabled={busy || (quiet.from === state.quiet.from && quiet.to === state.quiet.to)}
            onClick={() => void act({ action: 'quiet', ...quiet })}>{t('Appliquer', 'Apply')}</button>
        </div>

        <h4>{t('Habitudes apprises', 'Learned routines')}</h4>
        {state.routines.length === 0 && <p>{t('Aucune pour l’instant : il faut la même chose vers la même heure trois jours différents.', 'None yet: it takes the same thing at about the same time on three different days.')}</p>}
        <ul className="foresight-log">{state.routines.map((routine) => <li key={routine.id}>
          <strong>{routine.label}</strong> · {describeDays(routine.days)} {t('vers', 'around')} {routine.time} · {t(`${routine.count} jours`, `${routine.count} days`)}
          {routine.silenced && ` · ${t('en sourdine', 'silenced')}`}
          <div className="foresight-actions">
            <button type="button" disabled={busy} onClick={() => void act({ action: 'silence', id: routine.id, silenced: !routine.silenced })}>
              {routine.silenced ? t('Réactiver', 'Unsilence') : t('Ne plus suggérer', 'Don’t suggest')}
            </button>
            {remove('routine', routine.id)}
          </div>
          {facts(routine.facts)}
        </li>)}</ul>

        <h4>{t('Suggestions', 'Suggestions')}</h4>
        {state.suggestions.length === 0 && <p>{t('Aucune suggestion.', 'No suggestion yet.')}</p>}
        <ul className="foresight-log">{state.suggestions.map((s) => <li key={s.id}>
          «&nbsp;{s.text}&nbsp;» · {time(s.due)} · {t(...(STATUS[s.status] ?? [s.status, s.status]))}
          {s.because && <div className="foresight-because">{t('Pourquoi : ', 'Why: ')}{s.because}</div>}
          <div className="foresight-actions">{remove('suggestion', s.id)}</div>
          {facts(s.facts)}
        </li>)}</ul>

        {state.signals.length > 0 && <>
          <h4>{t('Faits observés', 'Observed facts')}</h4>
          {facts(state.signals)}
        </>}
        <button type="button" className="foresight-clear" disabled={busy} onClick={() => {
          if (window.confirm(t('Effacer tout ce qu’Omni a appris et suggéré ?', 'Delete everything Omni learned and suggested?'))) void act({ action: 'clear' })
        }}>{t('Tout effacer', 'Delete everything')}</button>
      </>}
    </section>
  )
}
