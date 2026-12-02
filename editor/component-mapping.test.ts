import { assert, test } from 'orca/testing'
import { matchButtonMappings, parseComponentMappingBytes } from './component-mapping'
import { threeScreenDocument, twoScreenDocument } from './fixture'

const button = { elementId: 'list-open-alpha', sourcePath: 'src/ProjectButton.js', exportName: 'ProjectButton' }
const bytesFor = (buttons: unknown[], schemaVersion: unknown = 1) => new TextEncoder().encode(JSON.stringify({
  schemaVersion, documentId: 'proto-projects-edit', buttons
}))

test('mapping resolves multiple stable IDs, never labels or IDs in another document', () => {
  const second = { ...button, elementId: 'detail-back' }
  const mapping = parseComponentMappingBytes(bytesFor([button, second]))
  const document = threeScreenDocument()
  document.screens[0].elements[0].text = '打开 Alpha'
  document.screens[0].elements[2].text = '更改后的按钮文案'
  assert.deepEqual(matchButtonMappings(mapping, document), [button, second])
  assert.equal(matchButtonMappings(mapping, twoScreenDocument()), null)
})

test('same-document mapping rejects the entire list for missing, non-button and ambiguous targets', () => {
  const document = threeScreenDocument()
  for (const [elementId, message] of [['missing', /Missing mapping target/], ['list-title', /not a button/]] as const) {
    const mapping = parseComponentMappingBytes(bytesFor([button, { ...button, elementId }]))
    assert.throws(() => matchButtonMappings(mapping, document), message)
  }
  const first = document.screens[0].elements[2]
  document.screens[1].elements.push(first)
  assert.throws(() => matchButtonMappings(parseComponentMappingBytes(bytesFor([button])), document), /Ambiguous mapping target/)
  assert.throws(() => parseComponentMappingBytes(bytesFor([button, button])), /Duplicate button mapping/)
})

test('mapping accepts canonical source identifiers and rejects non-normalized or executable-looking input', () => {
  for (const sourcePath of ['ui/button.test.tsx', 'src/v2/Project_Button.mjs', 'ProjectButton.js']) {
    assert.equal(parseComponentMappingBytes(bytesFor([{ ...button, sourcePath }])).buttons[0].sourcePath, sourcePath)
  }
  for (const sourcePath of [
    'https://host/Button.ts', '//host/Button.ts', '/src/Button.ts', 'C:/src/Button.ts', 'src\\Button.ts',
    'src/../Button.ts', './src/Button.ts', 'src/./Button.ts', 'src//Button.ts', 'src/%2e%2e/Button.ts',
    'src/Button.ts?raw', 'src/Button.ts#load', 'src/Button.sh', 'bun src/Button.ts', 'src/$HOME.ts', 'src/Button.ts\n'
  ]) {
    assert.throws(() => parseComponentMappingBytes(bytesFor([{ ...button, sourcePath }])), /sourcePath/)
  }
  assert.throws(() => parseComponentMappingBytes(bytesFor([{ ...button, exportName: 'eval()' }])), /exportName/)
  assert.throws(() => parseComponentMappingBytes(bytesFor([{ ...button, script: 'other' }])), /exactly/)
  assert.throws(() => parseComponentMappingBytes(bytesFor([button], 0)), /schemaVersion/)
  const duplicateField = '{"schemaVersion":1,"documentId":"other","documentId":"proto-projects-edit","buttons":[' + JSON.stringify(button) + ']}'
  assert.throws(() => parseComponentMappingBytes(new TextEncoder().encode(duplicateField)), /Duplicate component mapping field/)
})
