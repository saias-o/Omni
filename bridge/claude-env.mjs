/**
 * The environment of one Claude Code session when Omni runs inside SAIAS.
 *
 * The SAIAS launcher points every Claude Code model slot at its local hub
 * (ANTHROPIC_BASE_URL, ANTHROPIC_AUTH_TOKEN, ANTHROPIC_*MODEL …) and hands
 * over, in OMNI_CLAUDE_ENV, the values those variables had before. A SAIAS
 * profile keeps the hub and only moves the model slots to the chosen profile;
 * the Claude entry (`cloud: true`) gets the original values back, so that
 * session uses the Claude Code login exactly as Omni does on its own.
 *
 * @param {Record<string, string | undefined>} env the bridge's environment
 * @param {{ id: string, cloud?: boolean } | undefined} entry the chosen model
 * @param {string} launchModel the model the launcher put in every slot
 * @param {Record<string, string | null>} original OMNI_CLAUDE_ENV: null for a
 *   variable that was not set
 */
export function claudeSessionEnv(env, entry, launchModel, original) {
  if (entry?.cloud) {
    const restored = { ...env }
    for (const [key, value] of Object.entries(original)) {
      if (value === null) delete restored[key]
      else restored[key] = value
    }
    return restored
  }
  const model = entry?.id ?? launchModel
  return Object.fromEntries(Object.entries(env).map(([key, value]) => [
    key,
    value === launchModel && /^(ANTHROPIC_.*MODEL|CLAUDE_CODE_SUBAGENT_MODEL)$/.test(key) ? model : value,
  ]))
}

/** OMNI_CLAUDE_ENV, or nothing to restore when it is missing or malformed. */
export function originalClaudeEnv(raw) {
  if (!raw) return {}
  try {
    const parsed = JSON.parse(raw)
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {}
    return Object.fromEntries(Object.entries(parsed).filter(([, value]) => value === null || typeof value === 'string'))
  } catch {
    return {}
  }
}
