import type { EditorDocument, EditorDocumentApi, EditorEdit } from 'orca/frame'
import { assert, test } from 'orca/testing'
import {
  applyLayoutToScreen,
  buildCandidateFile,
  buildPatchCandidateFile,
  CandidateError,
  commitCandidate,
  inspectCandidateAgainstEditor,
  parseCandidateBytes,
  prepareCandidatePreview
} from './candidate'
import { applyCopyEdit, findNodeInScreen, isV2Document, serializeDesignDocument, type DesignDocument } from './document'
import { sha256Hex } from './export'
import { threeScreenDocument, twoScreenDocument } from './fixture'
import { syntheticProjectWorkspaceV2 } from '../scripts/synthetic-high-fidelity'

const encode = (text: string) => new TextEncoder().encode(text)

function createMockEditorHost(initial: DesignDocument, options?: { readOnly?: boolean; failApplyCode?: string }) {
  let text = serializeDesignDocument(initial)
  let version = 1
  let readOnly = options?.readOnly ?? false
  let failApplyCode = options?.failApplyCode
  const edits: EditorEdit[] = []

  const api: EditorDocumentApi = {
    async get(): Promise<EditorDocument> {
      return { version, readOnly, content: { kind: 'text', text } }
    },
    onDidChange() {
      return { dispose() {} }
    },
    async applyEdit(edit: EditorEdit) {
      if (readOnly) {
        throw Object.assign(new Error('read only'), { code: 'not_permitted' })
      }
      if (failApplyCode) {
        throw Object.assign(new Error(failApplyCode), { code: failApplyCode })
      }
      if (edit.baseVersion !== version) {
        throw Object.assign(new Error('conflict'), { code: 'conflict' })
      }
      edits.push(edit)
      if (edit.content.kind === 'text') {
        text = edit.content.text
      }
      return null
    },
    async session() {
      throw new Error('not used in unit test')
    }
  }

  return {
    api,
    edits,
    getText: () => text,
    replaceExternally(next: DesignDocument) {
      version++
      text = serializeDesignDocument(next)
    },
    mutateBufferInPlace(next: DesignDocument) {
      // Simulates an accepted edit at the same Orca version (dirty buffer).
      text = serializeDesignDocument(next)
    },
    setFailApplyCode(code?: string) {
      failApplyCode = code
    },
    setReadOnly(value: boolean) {
      readOnly = value
    }
  }
}

test('builds, previews, and applies a two-column detail candidate while keeping other screens and jumps intact', async () => {
  const source = threeScreenDocument()
  const sourceBytes = encode(serializeDesignDocument(source))
  const twoColDetail = applyLayoutToScreen(source, 'screen-detail', 'two-column', {
    left: ['detail-title', 'detail-body'],
    right: ['detail-edit', 'detail-back']
  })
  const built = await buildCandidateFile(sourceBytes, twoColDetail, '详情页改为左右双栏')
  const candidateBytes = encode(built.json)

  const host = createMockEditorHost(source)
  const inspected = await inspectCandidateAgainstEditor(host.api, candidateBytes)
  assert.equal(host.edits.length, 0)
  assert.equal(inspected.prepared.targetScreenName, '项目详情')
  assert.equal(inspected.prepared.targetLayout, 'two-column')
  assert.equal(inspected.prepared.summary, '详情页改为左右双栏')

  const applied = await commitCandidate(host.api, inspected.prepared, inspected.version)
  assert.equal(applied.status, 'applied')
  if (applied.status !== 'applied') throw new Error('expected applied')
  assert.equal(host.edits.length, 1)
  assert.equal(applied.targetScreenId, 'screen-detail')
  assert.equal(applied.document.screens[1].layout, 'two-column')
  assert.deepEqual(applied.document.screens[0], source.screens[0])
  assert.deepEqual(applied.document.screens[2], source.screens[2])
  assert.equal(applied.document.screens[1].elements[2].targetScreenId, 'screen-edit')
  assert.equal(applied.document.screens[1].elements[3].targetScreenId, 'screen-list')

  // Re-applying the same candidate against the now-modified buffer must fail version binding.
  const replay = await commitCandidate(host.api, inspected.prepared, inspected.version)
  assert.equal(replay.status, 'stale')
  assert.equal(host.edits.length, 1)
})

test('rejects stale buffer, external version change, wrong document, missing screen, corrupt JSON, and host refusal without writing', async () => {
  const source = threeScreenDocument()
  const sourceText = serializeDesignDocument(source)
  const sourceBytes = encode(sourceText)
  const sourceSha = await sha256Hex(sourceBytes)
  const twoColDetail = applyLayoutToScreen(source, 'screen-detail', 'two-column', {
    left: ['detail-title', 'detail-body'],
    right: ['detail-edit', 'detail-back']
  })
  const built = await buildCandidateFile(sourceBytes, twoColDetail)
  const candidateBytes = encode(built.json)

  // 1. Same documentId, different bytes in dirty buffer -> rejected by baseSha256!
  const dirtyHost = createMockEditorHost(source)
  dirtyHost.mutateBufferInPlace(applyCopyEdit(source, 'list-title', '已修改的列表标题'))
  await assert.rejects(
    () => inspectCandidateAgainstEditor(dirtyHost.api, candidateBytes),
    (error: unknown) => {
      assert.ok(error instanceof CandidateError)
      assert.equal(error.code, 'stale_version')
      assert.equal(error.userMessage.includes(sourceSha), false)
      assert.equal(error.userMessage.includes('proto-projects-edit'), false)
      return true
    }
  )
  assert.equal(dirtyHost.edits.length, 0)

  // 2. Preview valid, then buffer edited before apply -> commit refuses without writing!
  const raceHost = createMockEditorHost(source)
  const preview = await inspectCandidateAgainstEditor(raceHost.api, candidateBytes)
  raceHost.mutateBufferInPlace(applyCopyEdit(source, 'list-open-alpha', '查看 Alpha'))
  const staleBufferResult = await commitCandidate(raceHost.api, preview.prepared, preview.version)
  assert.equal(staleBufferResult.status, 'stale')
  assert.equal(raceHost.edits.length, 0)

  // 3. Preview valid, then external replacement -> commit refuses without writing!
  const extHost = createMockEditorHost(source)
  const preview2 = await inspectCandidateAgainstEditor(extHost.api, candidateBytes)
  extHost.replaceExternally(applyCopyEdit(source, 'edit-title', '外部更新'))
  const externalResult = await commitCandidate(extHost.api, preview2.prepared, preview2.version)
  assert.equal(externalResult.status, 'stale')
  assert.equal(extHost.edits.length, 0)

  // 4. Host conflict during applyEdit -> returns stale without crashing
  const conflictHost = createMockEditorHost(source, { failApplyCode: 'conflict' })
  const preview3 = await inspectCandidateAgainstEditor(conflictHost.api, candidateBytes)
  const conflictResult = await commitCandidate(conflictHost.api, preview3.prepared, preview3.version)
  assert.equal(conflictResult.status, 'stale')
  assert.equal(conflictHost.edits.length, 0)

  // 5. Read-only / not_permitted refusal -> rejected cleanly without writing
  const roHost = createMockEditorHost(source, { readOnly: true })
  const preview4 = await inspectCandidateAgainstEditor(roHost.api, candidateBytes)
  assert.equal(preview4.readOnly, true)
  const roResult = await commitCandidate(roHost.api, preview4.prepared, preview4.version)
  assert.equal(roResult.status, 'rejected')
  assert.equal(roHost.edits.length, 0)

  // 6. Wrong document -> rejected
  const otherDoc = twoScreenDocument()
  const otherSha = await sha256Hex(encode(serializeDesignDocument(otherDoc)))
  assert.throws(
    () => prepareCandidatePreview(otherDoc, otherSha, candidateBytes),
    (error: unknown) => {
      assert.ok(error instanceof CandidateError)
      assert.equal(error.code, 'wrong_document')
      assert.equal(error.userMessage.includes('proto-projects'), false)
      return true
    }
  )

  // 7. Candidate targeting a missing screen (even with valid sha256) -> rejected
  const missingScreenCandidate = JSON.stringify({
    ...built.candidate,
    targetScreenId: 'screen-ghost',
    screen: { ...twoColDetail, id: 'screen-ghost' }
  })
  assert.throws(
    () => prepareCandidatePreview(source, sourceSha, encode(missingScreenCandidate)),
    (error: unknown) => error instanceof CandidateError && error.code === 'missing_screen'
  )

  // 8. Corrupt JSON, BOM, duplicate keys, unknown fields, and HTML/CSS fields -> rejected
  const invalidPayloads = [
    '{',
    `\uFEFF${built.json}`,
    built.json.replace('"schemaVersion": 1', '"schemaVersion": 2'),
    built.json.replace('"schemaVersion": 1', '"schemaVersion": 1, "schemaVersion": 1'),
    built.json.replace('"targetScreenId":', '"script": "alert(1)", "targetScreenId":'),
    JSON.stringify({ ...built.candidate, extra: true })
  ]
  for (const bad of invalidPayloads) {
    assert.throws(
      () => parseCandidateBytes(encode(bad)),
      (error: unknown) => {
        assert.ok(error instanceof CandidateError)
        // User-facing message must not leak hashes, IDs, or JSON field names.
        assert.equal(/baseSha256|documentId|schemaVersion|proto-projects/.test(error.userMessage), false)
        return true
      }
    )
  }
})

test('localized v2 patch candidate compacts status card and moves primary action without touching unrelated screens', async () => {
  const { syntheticDetailCompactPatch, syntheticProjectWorkspaceV2 } = await import('../scripts/synthetic-high-fidelity')
  const source = syntheticProjectWorkspaceV2()
  const sourceBytes = encode(serializeDesignDocument(source))
  const patch = syntheticDetailCompactPatch()

  const built = await buildPatchCandidateFile(sourceBytes, patch.targetScreenId, patch.operations, patch.summary)
  const candidateBytes = encode(built.json)

  const host = createMockEditorHost(source)
  const inspected = await inspectCandidateAgainstEditor(host.api, candidateBytes)
  assert.equal(host.edits.length, 0)
  assert.equal(inspected.prepared.mode, 'patch')
  assert.equal(inspected.prepared.targetScreenName, '项目详情')
  assert.ok(inspected.prepared.affectedNodeIds.includes('detail-status-card'))
  assert.ok(inspected.prepared.affectedNodeIds.includes('detail-edit'))
  assert.ok(inspected.prepared.changeDescriptions.length >= 2)
  // Human-readable diff descriptions must not leak raw node IDs or hashes
  for (const desc of inspected.prepared.changeDescriptions) {
    assert.doesNotMatch(desc, /detail-status-card|detail-edit|detail-header-actions|baseSha256|[a-f0-9]{32}/)
  }

  const applied = await commitCandidate(host.api, inspected.prepared, inspected.version)
  assert.equal(applied.status, 'applied')
  if (applied.status !== 'applied') throw new Error('expected applied')
  assert.equal(isV2Document(applied.document), true)
  if (!isV2Document(applied.document)) throw new Error('expected v2')

  // Unrelated screens remain identical
  assert.deepEqual(applied.document.screens[0], source.screens[0])
  assert.deepEqual(applied.document.screens[2], source.screens[2])
  // Detail status card is now compact
  const card = findNodeInScreen(applied.document.screens[1], 'detail-status-card')
  assert.equal(card?.node.kind, 'card')
  if (card?.node.kind === 'card') {
    assert.equal(card.node.density, 'compact')
    assert.equal(card.node.padding, 'sm')
    assert.equal(card.node.gap, 'xs')
  }
  // Primary action moved into detail-header-actions at index 0 and kept its jump
  const movedEdit = findNodeInScreen(applied.document.screens[1], 'detail-edit')
  assert.equal(movedEdit?.parent?.id, 'detail-header-actions')
  assert.equal(movedEdit?.index, 0)
  assert.equal(movedEdit?.node.kind === 'button' && movedEdit.node.targetScreenId, 'screen-edit')

  // Rejects cross-screen target, cyclic move, unknown CSS props, and stale buffer
  const sourceSha = await sha256Hex(sourceBytes)
  const crossScreenPatch = encode(JSON.stringify({
    schemaVersion: 1,
    documentId: source.documentId,
    baseSha256: sourceSha,
    targetScreenId: 'screen-detail',
    operations: [{ op: 'update', targetId: 'list-title', props: { text: '偷改列表页' } }]
  }))
  assert.throws(
    () => prepareCandidatePreview(source, sourceSha, crossScreenPatch),
    (err: unknown) => err instanceof CandidateError && err.code === 'missing_target'
  )

  const badCssPatch = encode(JSON.stringify({
    schemaVersion: 1,
    documentId: source.documentId,
    baseSha256: sourceSha,
    targetScreenId: 'screen-detail',
    operations: [{ op: 'update', targetId: 'detail-status-card', props: { style: 'padding:0' } }]
  }))
  assert.throws(
    () => prepareCandidatePreview(source, sourceSha, badCssPatch),
    (err: unknown) => err instanceof CandidateError && err.code === 'unknown_field'
  )

  const cyclicPatch = encode(JSON.stringify({
    schemaVersion: 1,
    documentId: source.documentId,
    baseSha256: sourceSha,
    targetScreenId: 'screen-detail',
    operations: [{ op: 'move', targetId: 'detail-status-card', parentId: 'detail-action-row' }]
  }))
  assert.throws(
    () => prepareCandidatePreview(source, sourceSha, cyclicPatch),
    (err: unknown) => err instanceof CandidateError && err.code === 'cyclic_move'
  )
})

test('localized patch candidate inserts and replaces embedded PNG images without printing base64 into diff descriptions', async () => {
  const { syntheticProjectWorkspaceV2 } = await import('../scripts/synthetic-high-fidelity')
  const { buildSyntheticPng } = await import('../scripts/synthetic-png')
  const { encodePngBase64 } = await import('./png')

  const shotA = encodePngBase64(buildSyntheticPng(40, 24, [63, 111, 106, 255]))
  const shotB = encodePngBase64(buildSyntheticPng(56, 30, [180, 83, 9, 255]))

  const source = syntheticProjectWorkspaceV2()
  const sourceBytes = encode(serializeDesignDocument(source))
  const insertBuilt = await buildPatchCandidateFile(
    sourceBytes,
    'screen-detail',
    [
      {
        op: 'insert',
        parentId: 'detail-primary-col',
        index: 0,
        node: {
          id: 'detail-real-shot',
          kind: 'image',
          alt: '真实列表截图 A',
          width: shotA.info.width,
          height: shotA.info.height,
          pngBase64: shotA.pngBase64,
          fit: 'contain'
        }
      }
    ],
    '插入真实组件截图'
  )
  const host = createMockEditorHost(source)
  const inspectedInsert = await inspectCandidateAgainstEditor(host.api, encode(insertBuilt.json))
  assert.equal(host.edits.length, 0)
  for (const desc of inspectedInsert.prepared.changeDescriptions) {
    assert.equal(desc.includes(shotA.pngBase64.slice(0, 16)), false)
  }
  const appliedInsert = await commitCandidate(host.api, inspectedInsert.prepared, inspectedInsert.version)
  assert.equal(appliedInsert.status, 'applied')
  assert.equal(host.edits.length, 1)
  if (appliedInsert.status !== 'applied') throw new Error('expected applied')
  // Unrelated screens remain untouched
  assert.deepEqual(appliedInsert.document.screens[0], source.screens[0])
  assert.deepEqual(appliedInsert.document.screens[2], source.screens[2])

  // Now replace the image via update op and confirm no base64 leaks into changeDescriptions
  const afterInsertBytes = encode(host.getText())
  const updateBuilt = await buildPatchCandidateFile(
    afterInsertBytes,
    'screen-detail',
    [
      {
        op: 'update',
        targetId: 'detail-real-shot',
        props: {
          alt: '真实列表截图 B',
          width: shotB.info.width,
          height: shotB.info.height,
          pngBase64: shotB.pngBase64
        }
      }
    ],
    '替换为新版截图'
  )
  const inspectedUpdate = await inspectCandidateAgainstEditor(host.api, encode(updateBuilt.json))
  assert.ok(inspectedUpdate.prepared.changeDescriptions.some((line) => line.includes('替换本地 PNG 截图')))
  for (const desc of inspectedUpdate.prepared.changeDescriptions) {
    assert.equal(desc.includes(shotA.pngBase64.slice(0, 16)), false)
    assert.equal(desc.includes(shotB.pngBase64.slice(0, 16)), false)
  }
  const appliedUpdate = await commitCandidate(host.api, inspectedUpdate.prepared, inspectedUpdate.version)
  assert.equal(appliedUpdate.status, 'applied')
  assert.equal(host.edits.length, 2)

  // Valid-container / truncated-IDAT PNG in a candidate is rejected during build, inspect, and commit with zero writes
  const { buildTruncatedIdatPng } = await import('../scripts/synthetic-png')
  const { encodeBytesToBase64 } = await import('./png')
  const { sha256Hex } = await import('./export')
  const truncatedB64 = encodeBytesToBase64(buildTruncatedIdatPng(32, 24))
  const currentBytes = encode(host.getText())
  const currentSha = await sha256Hex(currentBytes)

  await assert.rejects(
    () =>
      buildPatchCandidateFile(
        currentBytes,
        'screen-detail',
        [
          {
            op: 'update',
            targetId: 'detail-real-shot',
            props: { width: 32, height: 24, pngBase64: truncatedB64 }
          }
        ],
        '损坏截图候选'
      ),
    (err: unknown) => err instanceof CandidateError && err.code === 'invalid_png_pixel_stream'
  )

  const rawBadCandidate = JSON.stringify({
    schemaVersion: 1,
    documentId: source.documentId,
    baseSha256: currentSha,
    targetScreenId: 'screen-detail',
    summary: '伪造损坏像素流候选',
    operations: [
      {
        op: 'update',
        targetId: 'detail-real-shot',
        props: { width: 32, height: 24, pngBase64: truncatedB64 }
      }
    ]
  })
  await assert.rejects(
    () => inspectCandidateAgainstEditor(host.api, encode(rawBadCandidate)),
    (err: unknown) => err instanceof CandidateError && err.code === 'invalid_png_pixel_stream'
  )
  assert.equal(host.edits.length, 2)
})

function patchBytes(doc: DesignDocument, sourceSha: string, targetScreenId: string, operations: unknown[]) {
  return encode(JSON.stringify({
    schemaVersion: 1,
    documentId: doc.documentId,
    baseSha256: sourceSha,
    targetScreenId,
    operations
  }))
}

test('variant summaries use validated node kind: badge 徽标外观, button 按钮样式, shared value labels', async () => {
  const source = syntheticProjectWorkspaceV2()
  const sourceBytes = encode(serializeDesignDocument(source))
  const sourceSha = await sha256Hex(sourceBytes)

  const badgePrepared = prepareCandidatePreview(
    source,
    sourceSha,
    patchBytes(source, sourceSha, 'screen-list', [
      { op: 'update', targetId: 'alpha-priority', props: { variant: 'solid' } }
    ])
  )
  assert.deepEqual(badgePrepared.changeDescriptions, ['调整「P0 主线」：徽标外观 描边 → 实心'])

  const badgeSoftToOutline = prepareCandidatePreview(
    source,
    sourceSha,
    patchBytes(source, sourceSha, 'screen-list', [
      { op: 'update', targetId: 'alpha-status', props: { variant: 'outline' } }
    ])
  )
  assert.deepEqual(badgeSoftToOutline.changeDescriptions, ['调整「进行中」：徽标外观 柔和 → 描边'])

  const badgeOutlineToSoft = prepareCandidatePreview(
    source,
    sourceSha,
    patchBytes(source, sourceSha, 'screen-list', [
      { op: 'update', targetId: 'alpha-priority', props: { variant: 'soft' } }
    ])
  )
  assert.deepEqual(badgeOutlineToSoft.changeDescriptions, ['调整「P0 主线」：徽标外观 描边 → 柔和'])

  const buttonPrimary = prepareCandidatePreview(
    source,
    sourceSha,
    patchBytes(source, sourceSha, 'screen-list', [
      { op: 'update', targetId: 'list-open-alpha', props: { variant: 'outline' } }
    ])
  )
  assert.deepEqual(buttonPrimary.changeDescriptions, ['调整「查看详情」：按钮样式 主操作 → 描边'])

  const buttonGhost = prepareCandidatePreview(
    source,
    sourceSha,
    patchBytes(source, sourceSha, 'screen-list', [
      { op: 'update', targetId: 'list-edit-alpha', props: { variant: 'danger' } }
    ])
  )
  assert.deepEqual(buttonGhost.changeDescriptions, ['调整「编辑」：按钮样式 轻量 → 警示'])

  const buttonSecondary = prepareCandidatePreview(
    source,
    sourceSha,
    patchBytes(source, sourceSha, 'screen-list', [
      { op: 'update', targetId: 'list-open-alpha', props: { variant: 'secondary' } }
    ])
  )
  assert.deepEqual(buttonSecondary.changeDescriptions, ['调整「查看详情」：按钮样式 主操作 → 次操作'])
})
