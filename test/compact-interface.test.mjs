// The short form of the interface, for a model SAIAS runs below its full
// context: the same ui_* tools without their guides, and the interface
// section of the prompt in three lines. Under 1,000 tokens instead of 2,200.

import test from 'node:test'
import assert from 'node:assert/strict'
import { uiTools } from '../shared/ui-tools.mjs'
import { sdkDeviceTools } from '../bridge/device-server.mjs'
import { systemPrompt } from '../bridge/prompt.mjs'

const tools = uiTools(() => {})
const base = { ALLOW_WRITES: false, DISABLED: new Set(), INBOX: { dir: '/inbox' }, SHARED_ROOTS: [] }

test('compact keeps every interface tool and its schema, and drops only the guides', () => {
  const full = sdkDeviceTools(tools)
  const compact = sdkDeviceTools(tools, { guides: false })
  assert.deepEqual(compact.map((t) => t.name), full.map((t) => t.name))
  for (const [i, entry] of tools.entries()) {
    assert.equal(compact[i].description, entry.description)
    assert.deepEqual(Object.keys(compact[i].inputSchema), Object.keys(full[i].inputSchema))
    if (entry.guide) assert.ok(full[i].description.includes(entry.guide))
  }
})

test('the compact prompt names the interface tools in a few lines instead of the full section', () => {
  const full = systemPrompt(base)
  const compact = systemPrompt({ ...base, COMPACT_INTERFACE: true })
  assert.match(full, /The interface itself:/)
  assert.doesNotMatch(compact, /The interface itself:/)
  assert.match(compact, /The interface: the ui_\* tools change it/)
  assert.ok(compact.length < full.length)
  // Turned off, neither form is sent.
  assert.doesNotMatch(systemPrompt({ ...base, DISABLED: new Set(['interface']), COMPACT_INTERFACE: true }), /ui_\* tools/)
})

test('the compact interface stays under about 1,000 tokens', () => {
  // About 3.9 characters per token with Qwen3.5's tokenizer; 907 tokens measured.
  const schemas = JSON.stringify(tools.map(({ name, description, parameters }) => ({ name: `mcp__omni_ui__${name}`, description, input_schema: parameters })))
  const section = systemPrompt({ ...base, COMPACT_INTERFACE: true }).length - systemPrompt({ ...base, DISABLED: new Set(['interface']) }).length
  assert.ok(schemas.length + section <= 3800, `${schemas.length + section} characters`)
})
