/**
 * /foresight: the Thinks ahead settings and log of this PC, for its own interface only.
 *
 * GET returns every source switch, routine, suggestion and fact (journalView).
 * POST applies one action and returns the new view. Like /paired-devices it is
 * refused on the remote port and to any page not served from this machine:
 * what the journal holds is not for another device to read.
 */
import { applyForesightAction, journalView } from '../../shared/foresight.mjs'
import { localPairingClient } from './pairing.mjs'
import { UNHANDLED } from './unhandled.mjs'

export function foresightRoute({ foresight }) {
  return async (req, res, cors, viaRemote) => {
    if (viaRemote || req.url?.split('?', 1)[0] !== '/foresight') return UNHANDLED
    const json = (status, data) => {
      res.writeHead(status, { ...cors, 'content-type': 'application/json', 'cache-control': 'no-store' })
      res.end(JSON.stringify(data))
    }
    if (!localPairingClient(req)) return json(403, { error: 'Settings of this device only.' })
    const view = async () => ({ ...journalView(await foresight.store.read()), calendar: Boolean(foresight.calendar), location: false })
    if (req.method === 'GET') return json(200, await view())
    if (req.method !== 'POST') return json(405, { error: 'Method not allowed.' })
    if (!String(req.headers['content-type'] ?? '').startsWith('application/json')) return json(415, { error: 'Expected JSON.' })
    let body = ''
    for await (const chunk of req.iterator({ destroyOnReturn: false })) {
      body += chunk
      if (body.length > 2048) {
        req.resume()
        return json(413, { error: 'Request too long.' })
      }
    }
    let action
    try { action = JSON.parse(body) } catch { return json(400, { error: 'Invalid JSON.' }) }
    try {
      await foresight.store.change((journal) => applyForesightAction(journal, action))
    } catch (err) {
      return json(400, { error: String(err?.message ?? err) })
    }
    return json(200, await view())
  }
}
