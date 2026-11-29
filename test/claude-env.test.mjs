import test from 'node:test'
import assert from 'node:assert/strict'
import { claudeSessionEnv, originalClaudeEnv } from '../bridge/claude-env.mjs'

// What the SAIAS launcher gives the bridge: every slot on saias-omni, through the hub.
const launched = {
  PATH: '/usr/bin',
  ANTHROPIC_BASE_URL: 'http://127.0.0.1:8090/client/omni',
  ANTHROPIC_AUTH_TOKEN: 'saias-local',
  ANTHROPIC_MODEL: 'saias-omni',
  ANTHROPIC_DEFAULT_OPUS_MODEL: 'saias-omni',
  ANTHROPIC_SMALL_FAST_MODEL: 'saias-omni',
  CLAUDE_CODE_SUBAGENT_MODEL: 'saias-omni',
  MAX_THINKING_TOKENS: '0',
}
const original = {
  ANTHROPIC_BASE_URL: null,
  ANTHROPIC_AUTH_TOKEN: null,
  ANTHROPIC_MODEL: null,
  ANTHROPIC_DEFAULT_OPUS_MODEL: null,
  ANTHROPIC_SMALL_FAST_MODEL: null,
  CLAUDE_CODE_SUBAGENT_MODEL: null,
  MAX_THINKING_TOKENS: null,
  ANTHROPIC_API_KEY: 'sk-own',
}

test('a SAIAS profile keeps the hub and moves every model slot to that profile', () => {
  const env = claudeSessionEnv(launched, { id: 'saias-smart' }, 'saias-omni', original)
  assert.equal(env.ANTHROPIC_BASE_URL, launched.ANTHROPIC_BASE_URL)
  assert.equal(env.ANTHROPIC_AUTH_TOKEN, 'saias-local')
  assert.equal(env.ANTHROPIC_MODEL, 'saias-smart')
  assert.equal(env.ANTHROPIC_DEFAULT_OPUS_MODEL, 'saias-smart')
  assert.equal(env.CLAUDE_CODE_SUBAGENT_MODEL, 'saias-smart')
  assert.equal(env.ANTHROPIC_API_KEY, undefined)
})

test('the Claude entry gets back what the launcher replaced, so it uses the Claude Code login', () => {
  const env = claudeSessionEnv(launched, { id: 'opus', cloud: true }, 'saias-omni', original)
  for (const key of ['ANTHROPIC_BASE_URL', 'ANTHROPIC_AUTH_TOKEN', 'ANTHROPIC_MODEL', 'ANTHROPIC_DEFAULT_OPUS_MODEL',
    'ANTHROPIC_SMALL_FAST_MODEL', 'CLAUDE_CODE_SUBAGENT_MODEL', 'MAX_THINKING_TOKENS']) {
    assert.equal(key in env, false, key)
  }
  assert.equal(env.ANTHROPIC_API_KEY, 'sk-own')
  assert.equal(env.PATH, '/usr/bin')
  assert.equal(launched.ANTHROPIC_BASE_URL, 'http://127.0.0.1:8090/client/omni', 'the bridge environment is left alone')
})

test('the Claude entry keeps an endpoint the user had set before SAIAS', () => {
  const env = claudeSessionEnv(launched, { id: 'opus', cloud: true }, 'saias-omni', { ...original, ANTHROPIC_BASE_URL: 'https://proxy.example' })
  assert.equal(env.ANTHROPIC_BASE_URL, 'https://proxy.example')
})

test('OMNI_CLAUDE_ENV keeps strings and nulls, and anything malformed restores nothing', () => {
  assert.deepEqual(originalClaudeEnv(JSON.stringify({ A: 'x', B: null, C: 3 })), { A: 'x', B: null })
  assert.deepEqual(originalClaudeEnv(undefined), {})
  assert.deepEqual(originalClaudeEnv('{oops'), {})
  assert.deepEqual(originalClaudeEnv('[1]'), {})
})
