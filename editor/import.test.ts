import { assert, mockEditorHost, test } from 'orca/testing'
import {
  navigate,
  parseDesignDocument,
  serializeDesignDocument,
  validateDesignDocument
} from './document'
import { threeScreenDocument, twoScreenDocument } from './fixture'
import {
  parseAndVerifyImportText,
  parseImportText,
  saveImportedPrototype,
  suggestedOdesignName
} from './import'
import { start } from './sync'

test('parses a synthetic three-screen document and rejects bad structure', () => {
  const valid = threeScreenDocument()
  assert.deepEqual(parseImportText(serializeDesignDocument(valid)), valid)
  assert.deepEqual(parseImportText(`\`\`\`json\n${serializeDesignDocument(valid)}\`\`\``), valid)
  assert.throws(() => parseImportText('{'), /not JSON/)
  assert.throws(() => parseImportText(''), /not JSON/)
  assert.throws(
    () => parseImportText(JSON.stringify({ ...valid, extra: true })),
    /unknown field extra/
  )
  const duplicate = structuredClone(valid)
  duplicate.screens[2].elements[0].id = 'list-title'
  assert.throws(() => parseImportText(JSON.stringify(duplicate)), /duplicate element id list-title/)
  const dangling = structuredClone(valid)
  dangling.screens[0].elements[2].targetScreenId = 'missing-screen'
  assert.throws(() => parseImportText(JSON.stringify(dangling)), /jumps to missing screen missing-screen/)
})

test('preview navigation on an import candidate does not write the open document', async () => {
  const open = serializeDesignDocument(twoScreenDocument())
  const host = mockEditorHost({ text: open })
  const session = await start()
  const candidate = threeScreenDocument()
  const snapshot = serializeDesignDocument(candidate)
  const toDetail = navigate(candidate, 'list-open-alpha')
  const toEdit = navigate(candidate, 'detail-edit')
  const toDetailAgain = navigate(candidate, 'edit-back')
  const toList = navigate(candidate, 'detail-back')
  assert.deepEqual(toDetail, { ok: true, screenId: 'screen-detail' })
  assert.deepEqual(toEdit, { ok: true, screenId: 'screen-edit' })
  assert.deepEqual(toDetailAgain, { ok: true, screenId: 'screen-detail' })
  assert.deepEqual(toList, { ok: true, screenId: 'screen-list' })
  assert.equal(serializeDesignDocument(candidate), snapshot)
  assert.equal(host.edits.length, 0)
  assert.equal(host.text, open)
  session.dispose()
  host.dispose()
})

test('save as writes a new file through files.saveAs and never applyEdit', async () => {
  const open = serializeDesignDocument(twoScreenDocument())
  const host = mockEditorHost({ text: open })
  const session = await start()
  const imported = threeScreenDocument()
  const calls: { suggestedName?: string; mimeType?: string; data: string | ArrayBuffer }[] = []
  const saved = await saveImportedPrototype(
    {
      saveAs: async (options) => {
        calls.push(options)
        return { status: 'saved' }
      }
    },
    imported
  )
  assert.equal(saved.status, 'saved')
  assert.equal(calls.length, 1)
  assert.equal(calls[0]?.suggestedName, suggestedOdesignName(imported))
  assert.equal(calls[0]?.suggestedName, 'proto-projects-edit.odesign')
  assert.equal(calls[0]?.mimeType, 'application/json')
  assert.equal(typeof calls[0]?.data, 'string')
  assert.deepEqual(parseDesignDocument(String(calls[0]?.data)), imported)
  assert.equal(host.edits.length, 0)
  assert.equal(host.text, open)
  session.dispose()
  host.dispose()
})

test('cancelled or missing saveAs leaves the open document untouched', async () => {
  const open = serializeDesignDocument(twoScreenDocument())
  const host = mockEditorHost({ text: open })
  const session = await start()
  const imported = threeScreenDocument()
  const cancelled = await saveImportedPrototype(
    {
      saveAs: async () => ({ status: 'cancelled' })
    },
    imported
  )
  assert.equal(cancelled.status, 'cancelled')
  const missing = await saveImportedPrototype(undefined, imported)
  assert.equal(missing.status, 'unavailable')
  const failed = await saveImportedPrototype(
    {
      saveAs: async () => {
        throw new Error('dialog failed')
      }
    },
    imported
  )
  assert.equal(failed.status, 'failed')
  if (failed.status === 'failed') {
    assert.equal(failed.error, 'dialog failed')
  }
  assert.equal(host.edits.length, 0)
  assert.equal(host.text, open)
  assert.deepEqual(validateDesignDocument(parseDesignDocument(open)), twoScreenDocument())
  session.dispose()
  host.dispose()
})

test('parseAndVerifyImportText rejects valid-container PNG with corrupt IDAT pixel stream', async () => {
  const { buildCorruptIdatPng } = await import('../scripts/synthetic-png')
  const { encodeBytesToBase64 } = await import('./png')
  const payload = JSON.stringify({
    schemaVersion: 2,
    documentId: 'import-corrupt-png',
    name: '导入损坏 PNG 测试',
    entryScreenId: 'screen-main',
    tokens: {
      colors: {
        canvas: '#F4F1EA',
        surface: '#FFFEFB',
        surfaceMuted: '#EFEBE3',
        text: '#2C2925',
        textMuted: '#6F6A63',
        border: '#DDD6C8',
        accent: '#3F6F6A',
        onAccent: '#FFFFFF'
      }
    },
    screens: [
      {
        id: 'screen-main',
        name: '主屏',
        root: {
          id: 'main-root',
          kind: 'stack',
          children: [
            {
              id: 'bad-shot',
              kind: 'image',
              alt: '损坏像素流截图',
              width: 32,
              height: 24,
              pngBase64: encodeBytesToBase64(buildCorruptIdatPng(32, 24))
            }
          ]
        }
      }
    ]
  })
  await assert.rejects(() => parseAndVerifyImportText(payload), /corrupt or truncated/)
})
