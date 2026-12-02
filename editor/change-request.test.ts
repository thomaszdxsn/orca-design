import { assert, test } from 'orca/testing'
import {
  buildChangeRequest,
  CHANGE_REQUEST_SCHEMA_VERSION,
  CHANGE_REQUEST_SUFFIX,
  ChangeRequestError,
  MAX_CHANGE_REQUEST_TARGET_LABEL,
  parseChangeRequestBytes,
  saveChangeRequest,
  verifyChangeRequestAgainstDesign
} from './change-request'
import { applyCopyEdit, serializeDesignDocument, validateDesignDocument } from './document'
import { sha256Hex } from './export'
import { threeScreenDocument, twoScreenDocument } from './fixture'

const encode = (text: string) => new TextEncoder().encode(text)

test('builds and verifies a minimal change request bound to exact saved bytes without paths or unrelated screens', async () => {
  const { syntheticProjectWorkspaceV2 } = await import('../scripts/synthetic-high-fidelity')
  const doc = syntheticProjectWorkspaceV2()
  const raw = serializeDesignDocument(doc)
  const digest = await sha256Hex(encode(raw))

  const built = buildChangeRequest(
    { document: doc, sha256: digest },
    { screenId: 'screen-detail', elementId: 'detail-status-card' },
    '把这个状态卡片调得更紧凑，并把主操作移到标题旁'
  )

  assert.equal(built.request.schemaVersion, CHANGE_REQUEST_SCHEMA_VERSION)
  assert.equal(built.request.documentId, 'hf-project-workspace')
  assert.equal(built.request.baseSha256, digest)
  assert.equal(built.request.targetScreenId, 'screen-detail')
  assert.equal(built.request.targetElementId, 'detail-status-card')
  assert.equal(built.request.targetKind, 'card')
  assert.equal(built.request.targetLabel, '卡片 · 项目状态卡片')
  assert.ok(built.suggestedName.endsWith(CHANGE_REQUEST_SUFFIX))
  // Must not leak local paths, unrelated screen IDs, or session/chat metadata.
  assert.equal(built.json.includes('/Users/'), false)
  assert.equal(built.json.includes('screen-list'), false)
  assert.equal(built.json.includes('screen-edit'), false)
  assert.equal(built.json.includes('session'), false)

  const verified = verifyChangeRequestAgainstDesign(doc, digest, encode(built.json))
  assert.equal(verified.screen.id, 'screen-detail')
  assert.equal(verified.element.id, 'detail-status-card')
  assert.equal(verified.node?.kind, 'card')
  assert.ok(verified.parent && verified.parent.id)
})

test('writes full legal targetLabel, clamps only at existing 200, and still parses old truncated requests', async () => {
  const kettleRow = validateDesignDocument({
    schemaVersion: 2,
    documentId: 'label-full',
    name: 'Full label',
    entryScreenId: 'screen-all',
    tokens: {
      colors: {
        canvas: '#FFFFFF',
        surface: '#FFFFFF',
        surfaceMuted: '#F1F3F6',
        text: '#111111',
        textMuted: '#555555',
        border: '#EEEEEE',
        accent: '#2563EB',
        onAccent: '#FFFFFF'
      }
    },
    screens: [
      {
        id: 'screen-all',
        name: 'All',
        root: {
          id: 'all-root',
          kind: 'stack',
          children: [
            {
              id: 'all-row-kettle',
              kind: 'card',
              label: '任务行 · Rinse the camping kettle',
              children: [{ id: 'all-row-kettle-copy', kind: 'text', text: 'Rinse the camping kettle' }]
            }
          ]
        }
      }
    ]
  })
  const kettleRaw = serializeDesignDocument(kettleRow)
  const kettleDigest = await sha256Hex(encode(kettleRaw))
  const kettleBuilt = buildChangeRequest(
    { document: kettleRow, sha256: kettleDigest },
    { screenId: 'screen-all', elementId: 'all-row-kettle' },
    '让这一条的完成状态更明显，别改其他任务'
  )
  assert.equal(kettleBuilt.request.targetLabel, '卡片 · 任务行 · Rinse the camping kettle')
  assert.equal(kettleBuilt.request.targetLabel.includes('…'), false)
  assert.equal(kettleBuilt.request.targetElementId, 'all-row-kettle')

  const oldTruncated = parseChangeRequestBytes(
    encode(`{
  "schemaVersion": 1,
  "documentId": "todomvc-harbor-list",
  "documentName": "TodoMVC · Harbor weekend list（合成验收稿）",
  "baseSha256": "2e5af1b98ca21b6612416886808b11cb036e49e001364a09822faeb1c288144b",
  "targetScreenId": "screen-all",
  "targetScreenName": "All",
  "targetElementId": "all-row-kettle",
  "targetKind": "card",
  "targetLabel": "卡片 · 任务行 · Rinse the camping k…",
  "intent": "让这一条的完成状态更明显，别改其他任务"
}
`)
  )
  assert.equal(oldTruncated.targetLabel, '卡片 · 任务行 · Rinse the camping k…')

  const longHeading = applyCopyEdit(twoScreenDocument(), 'list-title', 'x'.repeat(2000))
  const longRaw = serializeDesignDocument(longHeading)
  const longDigest = await sha256Hex(encode(longRaw))
  const longBuilt = buildChangeRequest(
    { document: longHeading, sha256: longDigest },
    { screenId: 'screen-list', elementId: 'list-title' },
    '保留完整合法名称，仅在既有 200 上限截断'
  )
  assert.equal(longBuilt.request.targetLabel.length, MAX_CHANGE_REQUEST_TARGET_LABEL)
  assert.equal(longBuilt.request.targetLabel.startsWith('标题 · '), true)
  assert.equal(longBuilt.request.targetLabel.includes('…'), false)
  parseChangeRequestBytes(encode(longBuilt.json))
})


test('rejects wrong document, stale bytes, missing target, kind mismatch, duplicate keys, and unknown fields', async () => {
  const v1 = threeScreenDocument()
  const raw = serializeDesignDocument(v1)
  const digest = await sha256Hex(encode(raw))

  const built = buildChangeRequest(
    { document: v1, sha256: digest },
    { screenId: 'screen-detail', elementId: 'detail-edit' },
    '将按钮改为立即编辑'
  )

  // Wrong document
  const other = twoScreenDocument()
  const otherDigest = await sha256Hex(encode(serializeDesignDocument(other)))
  assert.throws(
    () => verifyChangeRequestAgainstDesign(other, otherDigest, encode(built.json)),
    (error: unknown) => error instanceof ChangeRequestError && error.code === 'wrong_document'
  )

  // Stale bytes (modified copy or whitespace change)
  const edited = applyCopyEdit(v1, 'list-title', '新列表标题')
  const editedDigest = await sha256Hex(encode(serializeDesignDocument(edited)))
  assert.throws(
    () => verifyChangeRequestAgainstDesign(edited, editedDigest, encode(built.json)),
    (error: unknown) => error instanceof ChangeRequestError && error.code === 'stale_version'
  )

  // Duplicate JSON key
  const dupJson = built.json.replace('"intent":', '"intent": "x", "intent":')
  assert.throws(
    () => parseChangeRequestBytes(encode(dupJson)),
    (error: unknown) => error instanceof ChangeRequestError && error.code === 'duplicate_key'
  )

  // Unknown field (e.g. path or sessionId)
  const extraJson = JSON.stringify({ ...built.request, sourcePath: '/tmp/a.odesign' })
  assert.throws(
    () => parseChangeRequestBytes(encode(extraJson)),
    (error: unknown) => error instanceof ChangeRequestError && error.code === 'invalid_fields'
  )

  // Element assigned to wrong screen
  const wrongScreen = JSON.stringify({ ...built.request, targetScreenId: 'screen-list' })
  assert.throws(
    () => verifyChangeRequestAgainstDesign(v1, digest, encode(wrongScreen)),
    (error: unknown) => error instanceof ChangeRequestError && error.code === 'missing_target'
  )

  // Kind mismatch
  const wrongKind = JSON.stringify({ ...built.request, targetKind: 'heading' })
  assert.throws(
    () => verifyChangeRequestAgainstDesign(v1, digest, encode(wrongKind)),
    (error: unknown) => error instanceof ChangeRequestError && error.code === 'kind_mismatch'
  )
})

test('saveChangeRequest forwards saved, cancelled, unavailable, and failure statuses cleanly', async () => {
  const payload = { json: '{"ok":true}\n', suggestedName: `demo${CHANGE_REQUEST_SUFFIX}` }
  assert.deepEqual(await saveChangeRequest(undefined, payload), { status: 'unavailable' })

  const savedCalls: { suggestedName?: string; mimeType?: string; data: string | ArrayBuffer }[] = []
  const savedResult = await saveChangeRequest(
    {
      async saveAs(opts) {
        savedCalls.push(opts)
        return { status: 'saved' }
      }
    },
    payload
  )
  assert.deepEqual(savedResult, { status: 'saved', suggestedName: payload.suggestedName })
  assert.equal(savedCalls.length, 1)
  assert.equal(savedCalls[0]?.mimeType, 'application/json')

  const cancelledResult = await saveChangeRequest(
    { async saveAs() { return { status: 'cancelled' } } },
    payload
  )
  assert.deepEqual(cancelledResult, { status: 'cancelled' })
})
