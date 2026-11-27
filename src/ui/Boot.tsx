import { useEffect, useState } from 'react'
import { AnimatePresence, motion, useReducedMotion } from 'framer-motion'
import { useStore } from '../store'

/** The stage boundaries, in milliseconds from power-on. */
const T = { align: 2600, circuit: 5200, reactor: 7200 }

type Stage = 'bar' | 'align' | 'circuit' | 'reactor'

function trianglePoints(radius: number) {
  const x = radius * Math.sqrt(3) / 2
  return `0,${-radius} ${x},${radius / 2} ${-x},${radius / 2}`
}

export function Boot() {
  const phase = useStore((s) => s.phase)
  const reduced = useReducedMotion()
  const [t, setT] = useState(0)

  // A single clock: elapsed milliseconds since the boot phase began. Every
  // stage reads from it, so nothing can drift out of step with anything else.
  //
  // Driven by setInterval over wall-clock time, NOT requestAnimationFrame —
  // rAF is throttled to a crawl (and paused outright) whenever the tab is not
  // the focused one, which froze the sequence on its first beat. An interval
  // reading Date.now advances by real elapsed time whatever the browser does
  // with its frame budget: throttling can cost smoothness, never correctness.
  useEffect(() => {
    if (phase !== 'boot') {
      setT(0)
      return
    }
    const start = Date.now()
    setT(0)
    const id = setInterval(() => setT(Date.now() - start), 50)
    return () => clearInterval(id)
  }, [phase])

  if (phase !== 'boot') return null

  const stage: Stage =
    t >= T.reactor ? 'reactor' : t >= T.circuit ? 'circuit' : t >= T.align ? 'align' : 'bar'

  const barPct = Math.min(1, t / (T.align - 300))

  return (
    <AnimatePresence>
      <motion.div
        className="boot"
        initial={{ opacity: 1 }}
        exit={{ opacity: 0, filter: 'blur(10px)' }}
        transition={{ duration: 0.8 }}
      >
        {/* ---- beat 1: the status bar, dimming once its work is done ---- */}
        <div className={`boot-bar ${stage !== 'bar' ? 'boot-bar-dim' : ''}`}>
          <div className="boot-bar-frame">
            <span className="boot-bar-title">
              INITIALISING<span className="boot-dots">…</span>
              <span className="boot-cursor" />
            </span>
            <div className="boot-seg">
              {Array.from({ length: 22 }, (_, i) => (
                <span
                  key={i}
                  className="boot-seg-cell"
                  data-on={i / 22 < barPct ? '1' : '0'}
                />
              ))}
            </div>
          </div>
        </div>

        {/* ---- beats 2-4: the centre stage ---- */}
        <div className="boot-stage">
          {stage === 'align' && <Alignment reduced={!!reduced} />}
          {stage === 'circuit' && <Circuit reduced={!!reduced} />}
          {stage === 'reactor' && <Reactor reduced={!!reduced} t={t - T.reactor} />}
        </div>
      </motion.div>
    </AnimatePresence>
  )
}

/* ------------------------------------------------------------------ beat 2 */

/** Nested outlines align as the name resolves. */
function Alignment({ reduced }: { reduced: boolean }) {
  const ease = 'easeOut'
  const outline = (r: number, delay: number, dash: string, w = 1) => (
    <motion.polygon
      points={trianglePoints(r)}
      className="boot-outline"
      strokeDasharray={dash}
      strokeWidth={w}
      initial={reduced ? { opacity: 1 } : { opacity: 0, rotate: -40, scale: 1.15 }}
      animate={{ opacity: 1, rotate: 0, scale: 1 }}
      transition={{ duration: 0.7, delay, ease }}
    />
  )
  return (
    <svg className="boot-alignment" viewBox="-160 -160 320 320">
      <g>
        {outline(150, 0.0, '3 6')}
        {outline(128, 0.08, '40 8 12 8', 1.4)}
        {outline(104, 0.16, '2 4')}
        {outline(84, 0.24, '30 6 6 6', 1.6)}
        {outline(60, 0.34, '1 3')}
      </g>
      <motion.text
        x="0"
        y="6"
        className="boot-name"
        initial={reduced ? { opacity: 1 } : { opacity: 0, letterSpacing: '1.4em' }}
        animate={{ opacity: 1, letterSpacing: '0.42em' }}
        transition={{ duration: 0.7, delay: 0.5, ease }}
      >
        Omni
      </motion.text>
    </svg>
  )
}

/** Signals traverse the three sides before the reactor powers on. */
function Circuit({ reduced }: { reduced: boolean }) {
  return (
    <svg className="boot-circuit" viewBox="-160 -160 320 320">
      <polygon className="boot-wire boot-wire-dim" points={trianglePoints(124)} />
      <polygon className="boot-wire boot-wire-dim" points={trianglePoints(83)} />
      {[0, 120, 240].map((angle, index) => (
        <g key={angle} transform={`rotate(${angle})`}>
          <motion.path
            className="boot-wire"
            d="M0,-124 V-78 L28,-30 H60"
            initial={reduced ? false : { pathLength: 0 }}
            animate={{ pathLength: 1 }}
            transition={{ duration: 1, delay: reduced ? 0 : index * 0.1 }}
          />
          <path className="boot-wire boot-wire-dim" d="M-50,-58 H-25 L0,-16" />
        </g>
      ))}
    </svg>
  )
}

/** The reactor outline hands off to the live scene at full glow. */
function Reactor({ reduced, t }: { reduced: boolean; t: number }) {
  const glow = reduced ? 1 : Math.min(1, Math.max(0, t / 1400))
  return (
    <svg
      className="boot-reactor"
      viewBox="-120 -120 240 240"
      style={{ ['--glow' as string]: glow }}
    >
      <polygon className="boot-r-outline" points={trianglePoints(104)} />
      <polygon className="boot-r-outline boot-r-outline-in" points={trianglePoints(80)} />
      <polygon className="boot-r-tri" points={trianglePoints(53)} />
      <polygon className="boot-r-tri boot-r-tri-in" points={trianglePoints(30)} />
    </svg>
  )
}
