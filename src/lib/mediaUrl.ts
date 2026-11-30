import { diskPath } from './diskPath.ts'

const LOOPBACK = new Set(['localhost', '127.0.0.1', '[::1]'])
const MEDIA_ROUTES = new Set(['/file', '/img', '/media'])

/** Serve local PDFs through the same device that owns the file. */
export function pdfUrl(raw: string, bridge: string): string | null {
  const src = String(raw ?? '').trim()
  const base = bridge.replace(/\/$/, '')
  const path = diskPath(src)
  if (path) return `${base}/pdf?path=${encodeURIComponent(path)}`
  if (/^[\w-]{20,}$/.test(src)) return `https://drive.google.com/file/d/${src}/preview`
  let url: URL
  try {
    url = new URL(src)
  } catch {
    return null
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') return null
  if (url.hostname === 'drive.google.com' || url.hostname === 'docs.google.com') {
    const id = /\/d\/([\w-]{20,})/.exec(url.pathname)?.[1] ?? url.searchParams.get('id') ?? ''
    return /^[\w-]{20,}$/.test(id) ? `https://drive.google.com/file/d/${id}/preview` : null
  }
  return `${base}/pdf?url=${encodeURIComponent(url.href)}`
}

/** Media belongs to the device's bridge, even when the viewer is a phone. */
export function mediaUrl(raw: string, bridge: string, route: 'img' | 'media' = 'img'): string {
  const src = String(raw ?? '').trim()
  if (!src) return ''
  const base = bridge.replace(/\/$/, '')
  const path = diskPath(src)
  if (path) return `${base}/file?path=${encodeURIComponent(path)}`
  if (!/^https?:\/\//i.test(src)) return src

  let url: URL
  try {
    url = new URL(src)
  } catch {
    return ''
  }
  const target = new URL(base)
  if (url.origin === target.origin) return src

  // A tool may return the device's local /file URL. On a phone localhost is the
  // phone itself; proxying that URL through /img also fails the SSRF check.
  // Rebase only known bridge media endpoints, keeping their query intact.
  if (
    LOOPBACK.has(url.hostname) &&
    ['8787', '8788', target.port].includes(url.port) &&
    MEDIA_ROUTES.has(url.pathname)
  ) {
    return `${base}${url.pathname}${url.search}`
  }
  return `${base}/${route}?url=${encodeURIComponent(src)}`
}
