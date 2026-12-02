import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { assert, test } from 'orca/testing'
import { isV2Document, parseDesignDocument } from '../editor/document'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')

test('newFiles contribution points at the TodoMVC v2 example and keeps host identity stable', () => {
  const manifest = JSON.parse(readFileSync(join(root, 'orca-plugin.json'), 'utf8')) as {
    id: string
    version: string
    capabilities: unknown[]
    contributes: {
      customEditors: Array<{ id: string; extensions: string[]; entry: string; frame?: string }>
      newFiles: Array<{ id: string; title: string; extension: string; template: string }>
    }
  }

  assert.equal(manifest.id, 'design-editor')
  assert.equal(manifest.version, '0.12.0')
  assert.deepEqual(manifest.capabilities, [])
  assert.equal(manifest.contributes.customEditors[0]?.id, 'design-editor')
  assert.deepEqual(manifest.contributes.customEditors[0]?.extensions, ['.odesign'])
  assert.equal(manifest.contributes.customEditors[0]?.entry, 'editor/main.ts')
  assert.equal(manifest.contributes.customEditors[0]?.frame, 'isolated')

  assert.equal(manifest.contributes.newFiles.length, 1)
  const newFile = manifest.contributes.newFiles[0]
  assert.equal(newFile.id, 'two-screen-prototype')
  assert.equal(newFile.title, 'Tasks example')
  assert.equal(newFile.extension, '.odesign')
  assert.equal(newFile.template, 'templates/todomvc-example.odesign')

  const templateText = readFileSync(join(root, newFile.template), 'utf8')
  const template = parseDesignDocument(templateText)
  assert.equal(isV2Document(template), true)
  if (!isV2Document(template)) throw new Error('expected v2 template')
  assert.equal(template.documentId, 'todomvc-example')
  assert.equal(template.name, 'Tasks example')
  assert.equal(template.entryScreenId, 'screen-all')
  assert.deepEqual(
    template.screens.map((screen) => screen.id),
    ['screen-all', 'screen-active', 'screen-completed']
  )

  // Keep structural/visual parity with the delivered Harbor example; only new-file identity/name differ.
  const harbor = parseDesignDocument(readFileSync(join(root, 'examples/todomvc-harbor.odesign'), 'utf8'))
  assert.equal(isV2Document(harbor), true)
  if (!isV2Document(harbor)) throw new Error('expected v2 harbor example')
  assert.notEqual(template.documentId, harbor.documentId)
  assert.notEqual(template.name, harbor.name)
  assert.equal(template.name.includes('合成验收稿'), false)
  assert.deepEqual(template.tokens, harbor.tokens)
  assert.equal(template.entryScreenId, harbor.entryScreenId)
  assert.deepEqual(template.screens, harbor.screens)

  // Retain the v1 two-screen fixture for legacy tests and docs.
  const v1Fixture = parseDesignDocument(readFileSync(join(root, 'templates/two-screen.odesign'), 'utf8'))
  assert.equal(v1Fixture.schemaVersion, 1)
  assert.equal(v1Fixture.documentId, 'proto-projects')
  assert.equal(v1Fixture.name, 'Projects')
  assert.deepEqual(
    v1Fixture.screens.map((screen) => screen.id),
    ['screen-list', 'screen-detail']
  )
})
