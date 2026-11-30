import { agentTurn } from '../shared/agent-loop.mjs'
import { fitContext } from '../shared/context-window.mjs'

/** Reuse the SAIAS profile through its native API, without SDK prompt overhead. */
export function saiasCompactTurn(endpoint, model, text, options, pairing) {
  const signal = AbortSignal.any([options.signal, AbortSignal.timeout(240_000)])
  return agentTurn(text, {
    ...options,
    signal,
    maxSteps: pairing ? 3 : undefined,
    system: pairing
      ? 'Tu es Omni. Interprète la demande de jumelage de l’utilisateur. Utilise pair_device pour associer un appareil. Le code masqué est fourni directement à l’outil. Le nom est facultatif. Ne confirme le jumelage que si l’outil a réussi. Réponds brièvement dans la langue de l’utilisateur.'
      : options.system,
    history: pairing ? options.history.slice(-2).map(({ user, omni }) => ({
      user: user.slice(0, 1000), omni: (omni ?? '').slice(0, 300),
    })) : options.history,
    async *chat(messages, available, abort) {
      if (messages.some(message => message.images?.length)) {
        throw new Error('Le mode compact ne peut pas vérifier le nombre de tokens d’un résultat image.')
      }
      const tools = options.offer?.(available) ?? available
      for (const budget of [24000, 16000, 10000]) {
        const fitted = fitContext(messages, tools, budget)
        const response = await complete(endpoint, model, fitted, tools, abort, pairing)
        if (response.status === 413) {
          await response.body?.cancel()
          continue
        }
        if (!response.ok) throw new Error(`SAIAS a répondu HTTP ${response.status}.`)
        yield* streamMessages(response.body)
        return
      }
      throw new Error('La demande dépasse la limite de 10 000 tokens du mode compact.')
    },
  })
}

function complete(endpoint, model, messages, tools, signal, pairing) {
  const request = []
  let pending = []
  for (const { role, content, tool_calls } of messages) {
    if (role === 'assistant' && tool_calls?.length) {
      const calls = tool_calls.map((call, index) => ({
        id: call.id || `call_${request.length}_${index}`, type: 'function',
        function: { name: call.function.name,
          arguments: typeof call.function.arguments === 'string' ? call.function.arguments : JSON.stringify(call.function.arguments ?? {}) },
      }))
      pending = calls.map(call => call.id)
      request.push({ role, content, tool_calls: calls })
    } else if (role === 'tool') {
      if (pending.length) request.push({ role, content, tool_call_id: pending.shift() })
    } else {
      request.push({ role, content })
    }
  }
  return fetch(endpoint, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ model, messages: request, ...(tools.length ? { tools } : {}), stream: true,
      max_tokens: pairing ? 192 : 1200, reasoning_effort: 'none' }),
    signal,
  })
}

async function* streamMessages(body) {
  const chunks = new TextDecoder()
  const calls = []
  let pending = ''
  for await (const chunk of body) {
    pending += chunks.decode(chunk, { stream: true })
    const lines = pending.split('\n')
    pending = lines.pop()
    for (const line of lines) {
      if (!line.startsWith('data:')) continue
      const data = line.slice(5).trim()
      if (data === '[DONE]') {
        if (calls.length) yield { message: { tool_calls: calls } }
        return
      }
      const event = JSON.parse(data)
      if (event.error) throw new Error(event.error.message ?? 'Le flux SAIAS a échoué.')
      const delta = event.choices?.[0]?.delta
      if (delta?.content) yield { message: { content: delta.content } }
      for (const part of delta?.tool_calls ?? []) {
        const call = calls[part.index] ??= { type: 'function', function: { name: '', arguments: '' } }
        if (part.id) call.id = part.id
        call.function.name += part.function?.name ?? ''
        call.function.arguments += part.function?.arguments ?? ''
      }
    }
  }
  throw new Error('Le flux SAIAS s’est interrompu avant la fin de la réponse.')
}
