import { UNHANDLED } from './unhandled.mjs'

const local = new Set(['127.0.0.1', '::1', '::ffff:127.0.0.1'])
const localHosts = new Set(['localhost', '127.0.0.1', '[::1]'])

export function localPairingClient(req) {
  try { return local.has(req.socket.remoteAddress) && localHosts.has(new URL(req.headers.origin).hostname) }
  catch { return false }
}

export function pairingRoute({ device, allowWrites }) {
  let changing = false
  return async (req, res, cors, viaRemote) => {
    if (viaRemote || req.url?.split('?', 1)[0] !== '/paired-devices') return UNHANDLED
    const json = (status, data) => {
      res.writeHead(status, { ...cors, 'content-type': 'application/json', 'cache-control': 'no-store' })
      res.end(JSON.stringify(data))
    }
    if (!localPairingClient(req)) return json(403, { error: 'Réglages réservés à ce device.' })

    const current = async () => ({ devices: await device.list(), allowWrites })
    if (req.method === 'GET') {
      try { return json(200, await current()) }
      catch { return json(500, { error: 'Impossible de lire le jumelage enregistré.' }) }
    }
    if (req.method !== 'POST' && req.method !== 'DELETE') return json(405, { error: 'Méthode non autorisée.' })
    if (changing) return json(409, { error: 'Un changement de jumelage est déjà en cours.' })
    changing = true
    try {
      if (req.method === 'DELETE') {
        await device.forget(new URL(req.url, 'http://localhost').searchParams.get('address'))
        return json(200, await current())
      }
      if (req.headers['content-type'] !== 'application/json') return json(415, { error: 'Requête de jumelage invalide.' })
      let body = ''
      for await (const chunk of req.iterator({ destroyOnReturn: false })) {
        body += chunk
        if (body.length > 1024) {
          req.resume()
          return json(413, { error: 'Requête de jumelage trop longue.' })
        }
      }
      let data
      try { data = JSON.parse(body) }
      catch { return json(400, { error: 'Requête de jumelage invalide.' }) }
      await device.pair(data?.address, data?.code, data?.name)
      return json(200, await current())
    } catch (err) {
      return json(err.status ?? 500, { error: err.status ? err.message : 'Le jumelage n’a pas pu être enregistré.' })
    } finally { changing = false }
  }
}
