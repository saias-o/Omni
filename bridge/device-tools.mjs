import { homedir } from 'node:os'
import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync, statSync } from 'node:fs'
import { isAbsolute, join } from 'node:path'
import { localTools } from './local-tools.mjs'
import { pathProblem } from './policy.mjs'

/** XDG user directory names, with the keys Windows uses for the same folders. */
const XDG_FOLDERS = {
  DESKTOP: ['Desktop', 'Desktop'],
  DOCUMENTS: ['MyDocuments', 'Documents'],
  PICTURES: ['MyPictures', 'Pictures'],
  MUSIC: ['MyMusic', 'Music'],
  VIDEOS: ['MyVideos', 'Videos'],
  DOWNLOAD: ['Downloads', 'Downloads'],
}

/**
 * The user folders listed in an XDG user-dirs.dirs file (Linux desktops). Their
 * names are localized ("$HOME/Téléchargements"), so they are read, not guessed.
 * A folder set to $HOME itself is disabled by the spec and is left out: sharing
 * it would share the whole home directory. Without a file, the English defaults.
 */
export function xdgUserDirs(text, home) {
  const folders = Object.fromEntries(Object.values(XDG_FOLDERS).map(([key, name]) => [key, join(home, name)]))
  if (text == null) return folders
  for (const line of text.split(/\r?\n/)) {
    const match = /^\s*XDG_([A-Z]+)_DIR\s*=\s*"(.*)"\s*$/.exec(line)
    const entry = match && XDG_FOLDERS[match[1]]
    if (!entry) continue
    const value = match[2].replace(/\\(.)/g, '$1')
    const folder = value.startsWith('$HOME') ? join(home, value.slice(5)) : value
    if (!isAbsolute(folder)) continue
    if (folder.replace(/\/+$/, '') === home.replace(/\/+$/, '')) delete folders[entry[0]]
    else folders[entry[0]] = folder
  }
  return folders
}

function isDirectory(path) {
  try { return statSync(path).isDirectory() } catch { return false }
}

let userFolders
export function knownFolders() {
  if (userFolders) return userFolders
  userFolders = {}
  if (process.platform === 'linux' || process.platform === 'darwin') {
    const home = homedir()
    let folders
    if (process.platform === 'darwin') {
      folders = { Desktop: 'Desktop', MyDocuments: 'Documents', MyPictures: 'Pictures',
        MyMusic: 'Music', MyVideos: 'Movies', Downloads: 'Downloads' }
      for (const key of Object.keys(folders)) folders[key] = join(home, folders[key])
    } else {
      const file = join(process.env.XDG_CONFIG_HOME || join(home, '.config'), 'user-dirs.dirs')
      let text = null
      try { if (existsSync(file)) text = readFileSync(file, 'utf8') } catch { /* defaults below */ }
      folders = xdgUserDirs(text, home)
    }
    // Only folders that exist: the agent should not be told about missing ones.
    userFolders = Object.fromEntries(Object.entries(folders).filter(([, path]) => isDirectory(path)))
  } else if (process.platform === 'win32') {
    try {
      // Ask Windows: localized names and OneDrive redirections are not paths
      // the LLM should guess. No user input is interpolated into this command.
      userFolders = JSON.parse(execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command',
        `[Console]::OutputEncoding = [System.Text.UTF8Encoding]::new()
        $folders = @{}
        foreach ($name in @('Desktop','MyDocuments','MyPictures','MyMusic','MyVideos')) {
          $folders[$name] = [Environment]::GetFolderPath($name)
        }
        $key = 'HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Explorer\\User Shell Folders'
        $id = '{374DE290-123F-4565-9164-39C4925E467B}'
        $downloads = Get-ItemPropertyValue -LiteralPath $key -Name $id -ErrorAction SilentlyContinue
        $folders.Downloads = if ($downloads) { [Environment]::ExpandEnvironmentVariables($downloads) }
                             else { Join-Path $env:USERPROFILE 'Downloads' }
        $folders | ConvertTo-Json -Compress`,
      ], { encoding: 'utf8', timeout: 5000, windowsHide: true }))
    } catch {
      // Folder discovery is context, not a prerequisite for file tools.
    }
  }
  return userFolders
}

/** One result's size for a small model on the phone, in characters. */
const COMPACT_CHARS = 600

/**
 * Reuse the device's file tools and policy; Android keeps its own agent loop.
 *
 * @param {object} options
 * @param {Array<object>} [options.extra]  Further device capabilities served as they are,
 *   e.g. the user's Chrome (chromeTools); each keeps its own write gate.
 */
export function remoteDeviceTools({ allowWrites = false, shell = allowWrites, cwd, roots, folders = knownFolders(), extra = [] }) {
  const names = new Set(['list_files', 'read_file', 'write_file', 'move_file', 'open', 'run_command', ...extra.map((tool) => tool.name)])
  // The full desktop agent already has a shell when actions are enabled.
  // Preserve that capability for Android callers instead of reducing the device
  // to a file server. Reuse the existing executor and write gate.
  const options = { allowWrites, cwd, roots, shell }
  const tools = [...localTools(options).filter((tool) => names.has(tool.name)), ...extra]
  let smallPages
  return {
    manifest: {
      home: homedir(), platform: process.platform, roots, allowWrites,
      folders: Object.fromEntries(Object.entries(folders).filter(([, path]) =>
        typeof path === 'string' && path && !pathProblem(path, { cwd, roots }))),
      tools: tools.map(({ name, description, parameters }) => ({ name, description, parameters })),
    },
    async run({ name, args, compact }, signal) {
      signal?.throwIfAborted()
      if (!names.has(name)) throw new Error('device tool unavailable; check write access on the device')
      if (compact === true) smallPages ??= localTools({ ...options, page: COMPACT_CHARS })
      // Small pages exist for the file tools; the others answer as they are.
      const paged = compact === true && smallPages.find((tool) => tool.name === name)
      const tool = paged || tools.find((tool) => tool.name === name)
      if (!tool) throw new Error('device tool unavailable; check write access on the device')
      if (!args || typeof args !== 'object' || Array.isArray(args)) throw new Error('Invalid device tool arguments')
      const result = await tool.run(args, { signal })
      // A small model's window takes one short page; tools without their own
      // paging (the browser) are cut here, saying so, instead of overflowing it.
      if (compact === true && !paged && typeof result === 'string' && result.length > COMPACT_CHARS) {
        return `${result.slice(0, COMPACT_CHARS)}\n[${result.length - COMPACT_CHARS} more characters cut for this model; ask for less, e.g. a smaller max_chars or a narrower filter]`
      }
      return result
    },
  }
}
