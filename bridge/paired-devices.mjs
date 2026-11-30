import { execFile } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { mkdir, open, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { basename, join } from 'node:path'
import { deviceAddress, deviceName, selectPairedDevice, withPairedDevice } from '../shared/device-pairing.mjs'
import { ACCESS_COOKIE } from './remote.mjs'

const COOKIE_VALUE = /^[a-f0-9]{64}$/

function protectToken(token, decrypt = false) {
  if (process.platform !== 'win32' || !token) return Promise.resolve(token)
  const script = [
    "$ErrorActionPreference = 'Stop'",
    'Add-Type -AssemblyName System.Security',
    '$scope = [Security.Cryptography.DataProtectionScope]::CurrentUser',
    '$inputText = [Console]::In.ReadToEnd()',
    decrypt
      ? '$bytes = [Security.Cryptography.ProtectedData]::Unprotect([Convert]::FromBase64String($inputText), $null, $scope); [Console]::Write([Text.Encoding]::UTF8.GetString($bytes))'
      : '$bytes = [Security.Cryptography.ProtectedData]::Protect([Text.Encoding]::UTF8.GetBytes($inputText), $null, $scope); [Console]::Write([Convert]::ToBase64String($bytes))',
  ].join('\n')
  return new Promise((resolve, reject) => {
    const child = execFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script],
      { windowsHide: true, timeout: 10_000 }, (err, output) => {
        if (err || !output.trim()) reject(new Error('Impossible d’accéder au stockage protégé du jumelage.'))
        else resolve(output.trim())
      })
    child.stdin.on('error', () => {}) // The process callback reports failures.
    child.stdin.end(token)
  })
}

function pairingError(status, message) {
  return Object.assign(new Error(message), { status })
}

export function pairedDevices({ dir = join(homedir(), '.omni', 'connections'), fetcher = fetch } = {}) {
  const file = join(dir, 'device.json')

  async function read() {
    let raw
    try { raw = await readFile(file, 'utf8') }
    catch (err) {
      if (err.code === 'ENOENT') return []
      throw err
    }
    const saved = JSON.parse(raw)
    return (saved.devices ?? [saved]).map(({ name, address, token }) => {
      if (typeof token !== 'string') throw new Error('Invalid paired device settings')
      return { name: deviceName(name), address: deviceAddress(address), token }
    })
  }

  async function save(devices) {
    await mkdir(dir, { recursive: true, mode: 0o700 })
    const temporary = join(dir, `.${randomUUID()}.tmp`)
    try {
      await writeFile(temporary, JSON.stringify({ devices }), { mode: 0o600, flag: 'wx' })
      await rename(temporary, file)
    } finally { await rm(temporary, { force: true }) }
  }

  const request = async (url, options) => {
    try { return await fetcher(url, { ...options, redirect: 'error' }) }
    catch {
      if (options.signal?.aborted && options.signal.reason?.name !== 'TimeoutError') options.signal.throwIfAborted()
      throw pairingError(502, 'Le device distant est injoignable. Vérifiez son adresse, Omni et Tailscale.')
    }
  }

  async function connect(device) {
    const saved = selectPairedDevice(await read(), device)
    const token = await protectToken(saved.token, true)
    if (saved.token && !COOKIE_VALUE.test(token)) throw new Error('Jumelage invalide. Associez de nouveau le device distant.')
    return {
      name: saved.name || new URL(saved.address).hostname,
      async fetch(path, options = {}) {
        const url = new URL(path, saved.address)
        if (url.origin !== saved.address) throw new Error('Adresse hors du jumelage.')
        const response = await request(url, {
          ...options,
          headers: { ...options.headers, ...(token ? { cookie: `${ACCESS_COOKIE}=${token}` } : {}) },
        })
        if (response.status === 401) {
          await response.body?.cancel()
          throw new Error('Le device distant demande un nouveau jumelage dans Paramètres → device distant.')
        }
        return response
      },
    }
  }

  return {
    connect,
    async list() { return (await read()).map(({ name, address }) => ({ name, address })) },
    async pair(rawAddress, code, rawName) {
      let peer, next
      try {
        peer = { address: deviceAddress(rawAddress), name: deviceName(rawName), token: '' }
        const existing = await read()
        if (!peer.name) peer.name = existing.find((item) => item.address === peer.address)?.name ?? ''
        next = withPairedDevice(existing, peer)
      } catch (err) { throw pairingError(400, err.message) }
      const { address } = peer
      const signal = AbortSignal.timeout(8000)
      const response = await request(`${address}/auth`, { signal })
      if (response.status === 403) throw pairingError(403, 'Le device distant refuse ce compte Tailscale.')
      const state = response.ok ? await response.json().catch(() => null) : null
      if (typeof state?.required !== 'boolean') throw pairingError(502, 'Aucun service de jumelage Omni à cette adresse.')

      let token = ''
      if (state.required) {
        if (typeof code !== 'string' || !/^[a-z0-9]{4}-?[a-z0-9]{4}$/i.test(code.trim())) {
          throw pairingError(400, 'Saisissez le code d’accès du device distant (XXXX-XXXX).')
        }
        const paired = await request(`${address}/auth`, {
          method: 'POST', headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ code: code.trim() }), signal,
        })
        if (paired.status === 401) throw pairingError(401, 'Le code d’accès est incorrect.')
        if (paired.status === 429) throw pairingError(429, 'Trop de tentatives. Réessayez dans quelques minutes.')
        const [cookie, value] = (paired.headers.get('set-cookie') ?? '').split(';', 1)[0].split('=')
        await paired.body?.cancel()
        if (!paired.ok || cookie !== ACCESS_COOKIE || !COOKIE_VALUE.test(value ?? '')) {
          throw pairingError(502, 'Le device distant n’a pas confirmé le jumelage.')
        }
        token = value
      }
      peer.token = await protectToken(token)
      await save(next)
      return address
    },
    async forget(address) {
      const devices = await read()
      if (!devices.length) return
      if (!address && devices.length > 1) throw pairingError(400, 'Choisissez quel device oublier.')
      const rest = address ? devices.filter((peer) => peer.address !== deviceAddress(address)) : []
      if (rest.length) await save(rest)
      else await rm(file, { force: true })
    },
    async send(path, { signal, device } = {}) {
      const peer = await connect(device)
      const timeout = AbortSignal.timeout(15 * 60_000)
      const transfer = signal ? AbortSignal.any([signal, timeout]) : timeout
      transfer.throwIfAborted()

      const source = await open(path, 'r')
      let body
      try {
        const info = await source.stat()
        if (!info.isFile() || !info.size) throw new Error('Choisissez un fichier non vide.')
        body = source.createReadStream({ autoClose: false, end: info.size - 1 })
        const response = await peer.fetch(`/upload?${new URLSearchParams({ name: basename(path) })}`, {
          method: 'POST', body, duplex: 'half', signal: transfer,
          headers: {
            'content-type': 'application/octet-stream',
            'content-length': String(info.size),
          },
        })
        if (!response.ok) {
          await response.body?.cancel()
          if (response.status === 413) throw new Error('Le fichier dépasse la limite du device distant.')
          throw new Error(`Le device distant a refusé le fichier (${response.status}).`)
        }
        const receipt = await response.json()
        if (receipt?.size !== info.size) throw new Error('Le device distant n’a pas confirmé la taille du fichier.')
        return receipt
      } finally {
        body?.destroy()
        await source.close()
      }
    },
  }
}
