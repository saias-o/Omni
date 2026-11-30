import { open, realpath } from 'node:fs/promises'
import { isAbsolute } from 'node:path'
import { pipeline } from 'node:stream/promises'
import { pathProblem } from '../policy.mjs'
import { UNHANDLED } from './unhandled.mjs'

export function downloadRoute({ cwd, roots, maxBytes }) {
  return async (req, res, cors, viaRemote) => {
    const url = new URL(req.url ?? '/', 'http://localhost')
    if (url.pathname !== '/download' || !viaRemote) return UNHANDLED
    const fail = status => { res.writeHead(status, cors); res.end() }
    if (req.method !== 'GET') return fail(405)
    const asked = url.searchParams.get('path') ?? ''
    if (!isAbsolute(asked) || pathProblem(asked, { cwd, roots })) return fail(403)
    let file
    try {
      const real = await realpath(asked)
      if (pathProblem(real, { cwd, roots })) return fail(403)
      file = await open(real, 'r')
      const info = await file.stat()
      if (!info.isFile()) return fail(404)
      if (info.size > maxBytes) return fail(413)
      res.writeHead(200, { ...cors, 'content-type': 'application/octet-stream',
        'content-length': info.size, 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' })
      await pipeline(file.createReadStream(), res)
    } catch {
      if (res.destroyed) return
      if (!res.headersSent) fail(404)
      else res.destroy()
    } finally { await file?.close() }
  }
}
