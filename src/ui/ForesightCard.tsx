import { IS_FRENCH } from '../config'
import { foresightAction } from '../lib/bridge'
import { useStore } from '../store'
import './foresight.css'

/**
 * A Thinks ahead suggestion on the PC, until the user answers it. Easy to
 * leave: dismiss it, or tell Omni never to suggest anything for that routine.
 * (The phone shows its own as notifications with the same two actions.)
 */
export function ForesightCard() {
  const suggestion = useStore((state) => state.foresight)
  const setForesight = useStore((state) => state.setForesight)
  if (!suggestion) return null
  const answer = (silence: boolean) => {
    foresightAction({ action: 'dismiss', id: suggestion.id, silence })
    setForesight(null)
  }
  return (
    <aside className="foresight-card" role="status" aria-live="polite">
      <p>{suggestion.text}</p>
      {suggestion.because && <p className="foresight-because">{suggestion.because}</p>}
      <div className="foresight-actions">
        <button type="button" onClick={() => answer(false)}>{IS_FRENCH ? 'OK' : 'Dismiss'}</button>
        {suggestion.routine && <button type="button" onClick={() => answer(true)}>
          {IS_FRENCH ? 'Ne plus suggérer' : 'Don’t suggest this again'}
        </button>}
      </div>
    </aside>
  )
}
