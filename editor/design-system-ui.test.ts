import { assert, test } from 'orca/testing'
import { sampleDesignSystem, serializeDesignSystem } from './design-system'
import { designSystemStyleText, loadDesignSystemFile } from './design-system-ui'
import { designSystemOverrideCss } from './render'

test('applied style text matches export override CSS and restore clears it', () => {
  const loaded = loadDesignSystemFile(
    'project-colors.odesign-system.json',
    new TextEncoder().encode(serializeDesignSystem(sampleDesignSystem()))
  )
  assert.equal(designSystemStyleText(loaded), designSystemOverrideCss(loaded.document.colors))
  assert.equal(designSystemStyleText(null), '')
})
