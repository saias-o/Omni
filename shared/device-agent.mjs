import { validatedTool } from './tool-validation.mjs'
import { uploadToDevice } from './device-pairing.mjs'
import { callDeviceTool } from './device-link.mjs'

/** Discover the connected device's real tools, independently of the model provider. */
export async function remoteDeviceTools(fetcher, url, files, token, signal, trace, smallContext = () => false, sendFile) {
  const response = await fetcher(`${url}/device-tools`, { signal })
  // Older bridges remain usable for Android-only tasks.
  if (response.status === 404) return { tools: [], system: 'Ce device ne fournit pas encore ses outils de fichiers : mettez à jour le serveur pour agir dessus.' }
  if (!response.ok) throw new Error(`Outils device indisponibles (${response.status}).`)
  const manifest = await response.json()
  if (!Array.isArray(manifest.tools) || !Array.isArray(manifest.roots)) throw new Error('Capacités device invalides.')
  const tools = manifest.tools.map(({ name, description, parameters }) => ({
    name: `device_${name}`, description: `ON THE device: ${description}`, parameters,
    async run(args, { signal } = {}) {
      signal?.throwIfAborted()
      const result = await callDeviceTool((path, init) => fetcher(url + path, init), name, args,
        { signal, trace, compact: smallContext() })
      // A picture (a browser screenshot) cannot be read by the phone's models.
      if (result && typeof result === 'object' && Array.isArray(result.images)) {
        return `${result.text ?? ''}\n[${result.images.length} image(s) taken on the device; this model cannot read images. Use device_chrome_page_text or device_chrome_read_page for the content.]`.trim()
      }
      return result
    },
  }))
  tools.push(uploadToDevice(sendFile ?? ((path, { device }) => {
    if (device) throw new Error('Choisissez un device enregistré dans les réglages Android.')
    return files.upload({ path, url, token: token() })
  })))
  // Facts only: the schemas already name each tool, and every byte here is
  // taken from on-device Gemma's small window.
  // Plain paths, not JSON: a Windows backslash would otherwise be escaped twice
  // over once the prompt itself is serialised.
  const named = Object.entries(manifest.folders ?? {})
  const label = (path) => named.filter(([, folder]) => folder === path).map(([name]) => name).join(', ')
  const roots = manifest.roots.map((root) => label(root) ? `${root} (${label(root)})` : root)
  const others = named.filter(([, folder]) => !manifest.roots.includes(folder)).map(([name, folder]) => `${name} = ${folder}`)
  const facts = [
    `device connecté (${manifest.platform}). Dossier utilisateur : ${manifest.home}. Dossiers device autorisés : ${roots.join(' ; ')}.`,
    others.length ? `Dossiers device connus : ${others.join(' ; ')}.` : '',
    `Écritures device : ${manifest.allowWrites ? 'autorisées' : 'désactivées'}. show(image=chemin_appareil) affiche sur le téléphone.`,
    manifest.tools.some((tool) => tool.name === 'run_command')
      ? `device_run_command utilise le shell du compte device (${manifest.platform === 'win32' ? 'PowerShell et .NET' : 'shell système'}), notamment pour capturer l’écran du device.` : '',
  ].filter(Boolean)
  return { tools: tools.map(validatedTool), system: facts.join('\n') }
}
