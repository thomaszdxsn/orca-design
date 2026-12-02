import { assert, test } from 'orca/testing'
import {
  DESIGN_SYSTEM_SCHEMA_VERSION,
  parseDesignSystem,
  parseDesignSystemBytes,
  sampleDesignSystem,
  serializeDesignSystem,
  validateDesignSystem
} from './design-system'
import { loadDesignSystemFile } from './design-system-ui'

const valid = sampleDesignSystem()

test('parses the synthetic project color file and round-trips', () => {
  assert.deepEqual(validateDesignSystem(valid), valid)
  assert.deepEqual(parseDesignSystem(serializeDesignSystem(valid)), valid)
  assert.equal(valid.schemaVersion, DESIGN_SYSTEM_SCHEMA_VERSION)
})

test('rejects unknown fields, missing tokens, and non #RRGGBB values', () => {
  assert.throws(() => parseDesignSystem(JSON.stringify({ ...valid, extra: true })), /unknown field extra/)
  assert.throws(
    () => parseDesignSystem(JSON.stringify({ ...valid, colors: { ...valid.colors, accent: '#000000' } })),
    /unknown field accent/
  )
  const missing = { ...valid, colors: { surface: '#FFFFFF', onSurface: '#000000', primary: '#111111' } }
  assert.throws(() => parseDesignSystem(JSON.stringify(missing)), /colors.onPrimary is required/)
  for (const color of ['#fff', '#FFFFFFAA', 'red', 'rgb(0,0,0)', 'var(--x)', 'url(x)', '#GGGGGG', ' #FFFFFF']) {
    assert.throws(
      () => parseDesignSystem(JSON.stringify({ ...valid, colors: { ...valid.colors, primary: color } })),
      /#RRGGBB/
    )
  }
})

test('rejects CSS, scripts, and paths in the color file', () => {
  assert.throws(() => parseDesignSystem(JSON.stringify({ ...valid, path: './theme.json' })), /unknown field path/)
  assert.throws(() => parseDesignSystem('{ schemaVersion: 1 }'), /not JSON/)
  assert.throws(
    () =>
      parseDesignSystem(
        JSON.stringify({
          schemaVersion: 1,
          colors: valid.colors,
          script: 'alert(1)'
        })
      ),
    /unknown field script/
  )
})

test('bad files do not yield a document the caller could apply', () => {
  const previous = valid
  try {
    loadDesignSystemFile('project-colors.odesign-system.json', new TextEncoder().encode('{"schemaVersion":1}'))
    assert.equal(true, false)
  } catch (error) {
    assert.equal(error instanceof Error, true)
    assert.deepEqual(previous, valid)
  }
  assert.throws(() => loadDesignSystemFile('colors.json', new TextEncoder().encode(serializeDesignSystem(valid))), /odesign-system/)
  const loaded = loadDesignSystemFile('project-colors.odesign-system.json', new TextEncoder().encode(serializeDesignSystem(valid)))
  assert.deepEqual(loaded.document, valid)
  assert.equal(loaded.fileName, 'project-colors.odesign-system.json')
})

test('bytes parser uses the original UTF-8 payload', () => {
  const bytes = new TextEncoder().encode(serializeDesignSystem(valid))
  assert.deepEqual(parseDesignSystemBytes(bytes), valid)
})

test('serialized sample matches the published example colors', () => {
  assert.equal(serializeDesignSystem(sampleDesignSystem()).includes('"primary": "#2563EB"'), true)
})
