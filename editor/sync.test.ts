import { assert, mockEditorHost, test } from 'orca/testing'
import {
  applyCopyEdit,
  findElement,
  findNode,
  navigate,
  parseDesignDocument,
  serializeDesignDocument,
  validateDesignDocument,
  type DesignDocument
} from './document'
import { twoScreenDocument } from './fixture'
import { commitBadgeAppearanceEdit, commitCardLayoutEdit, commitCopyEdit, commitTextAppearanceEdit, encodeDocument, start } from './sync'

function successfulEdits(host: { edits: readonly { refused?: string }[] }) {
  return host.edits.filter((edit) => edit.refused === undefined)
}

function withoutElement(document: DesignDocument, elementId: string): DesignDocument {
  return validateDesignDocument({
    schemaVersion: document.schemaVersion,
    documentId: document.documentId,
    name: document.name,
    entryScreenId: document.entryScreenId,
    screens: document.screens.map((screen) => ({
      id: screen.id,
      name: screen.name,
      elements: screen.elements.filter((element) => element.id !== elementId)
    }))
  })
}

test('preview navigation does not write the document', async () => {
  const fixture = serializeDesignDocument(twoScreenDocument())
  const host = mockEditorHost({ text: fixture })
  const session = await start()
  const toDetail = navigate(session.value, 'list-open-alpha')
  const toList = navigate(session.value, 'detail-back')
  assert.deepEqual(toDetail, { ok: true, screenId: 'screen-detail' })
  assert.deepEqual(toList, { ok: true, screenId: 'screen-list' })
  assert.equal(host.edits.length, 0)
  assert.equal(host.text, fixture)
  session.dispose()
  host.dispose()
})

test('copy edit writes only text through versioned applyEdit', async () => {
  const host = mockEditorHost({ text: serializeDesignDocument(twoScreenDocument()) })
  const session = await start()
  const api = orca.document
  assert.ok(api)
  const before = await api.get()
  const result = await commitCopyEdit(api, {
    baseVersion: before.version,
    elementId: 'list-title',
    text: '项目清单'
  })
  assert.equal(result.status, 'applied')
  if (result.status === 'applied') {
    assert.equal(findElement(result.document, 'list-title')?.element.text, '项目清单')
    assert.equal(findElement(result.document, 'list-open-alpha')?.element.targetScreenId, 'screen-detail')
  }
  assert.equal(successfulEdits(host).length, 1)
  assert.equal(host.edits[0]?.baseVersion, 1)
  session.dispose()
  host.dispose()
})

test('save then reopen keeps copy and jumps', async () => {
  const host = mockEditorHost({ text: serializeDesignDocument(twoScreenDocument()) })
  const session = await start()
  const api = orca.document
  assert.ok(api)
  const before = await api.get()
  const result = await commitCopyEdit(api, {
    baseVersion: before.version,
    elementId: 'list-open-alpha',
    text: '进入 Alpha'
  })
  assert.equal(result.status, 'applied')
  await host.flush()
  const saved = host.text ?? ''
  session.dispose()
  host.dispose()

  const reopened = mockEditorHost({ text: saved })
  const again = await start()
  assert.equal(findElement(again.value, 'list-open-alpha')?.element.text, '进入 Alpha')
  assert.equal(findElement(again.value, 'list-open-alpha')?.element.targetScreenId, 'screen-detail')
  assert.equal(findElement(again.value, 'detail-back')?.element.targetScreenId, 'screen-list')
  again.dispose()
  reopened.dispose()
})

test('stale applyEdit is refused and does not overwrite the outside document', async () => {
  const original = twoScreenDocument()
  const host = mockEditorHost({ text: serializeDesignDocument(original) })
  const session = await start()
  const api = orca.document
  assert.ok(api)
  const before = await api.get()
  const mine = applyCopyEdit(original, 'list-title', '我的标题')
  const outside = applyCopyEdit(original, 'detail-title', '外部标题')
  host.replace(serializeDesignDocument(outside))
  let refused = ''
  try {
    await api.applyEdit({ baseVersion: before.version, content: encodeDocument(mine) })
  } catch (error) {
    refused = error && typeof error === 'object' && 'code' in error ? String(error.code) : 'unknown'
  }
  assert.equal(refused, 'conflict')
  const parsed = parseDesignDocument(host.text ?? '')
  assert.equal(findElement(parsed, 'detail-title')?.element.text, '外部标题')
  assert.equal(findElement(parsed, 'list-title')?.element.text, '项目列表')
  assert.ok(host.edits.some((edit) => edit.refused === 'conflict'))

  host.conflictNext(serializeDesignDocument(outside))
  const result = await commitCopyEdit(api, {
    baseVersion: before.version,
    elementId: 'list-title',
    text: '我的标题'
  })
  assert.equal(result.status, 'conflict')
  if (result.status === 'conflict') {
    assert.equal(result.pendingText, '我的标题')
    assert.equal(findElement(result.outside, 'detail-title')?.element.text, '外部标题')
  }
  session.dispose()
  host.dispose()
})

test('does not rebase a draft onto an outside change of the same title', async () => {
  const original = twoScreenDocument()
  const host = mockEditorHost({ text: serializeDesignDocument(original) })
  const session = await start()
  const api = orca.document
  assert.ok(api)
  const before = await api.get()
  const outside = applyCopyEdit(original, 'list-title', '外部标题')
  host.replace(serializeDesignDocument(outside))
  const result = await commitCopyEdit(api, {
    baseVersion: before.version,
    elementId: 'list-title',
    text: '我的标题'
  })
  assert.equal(result.status, 'conflict')
  if (result.status === 'conflict') {
    assert.equal(result.pendingText, '我的标题')
    assert.equal(findElement(result.outside, 'list-title')?.element.text, '外部标题')
  }
  assert.equal(successfulEdits(host).length, 0)
  assert.equal(findElement(parseDesignDocument(host.text ?? ''), 'list-title')?.element.text, '外部标题')
  session.dispose()
  host.dispose()
})

test('does not apply a deleted element draft to another element', async () => {
  const original = twoScreenDocument()
  const host = mockEditorHost({ text: serializeDesignDocument(original) })
  const session = await start()
  const api = orca.document
  assert.ok(api)
  const before = await api.get()
  host.replace(serializeDesignDocument(withoutElement(original, 'list-title')))
  const stale = await commitCopyEdit(api, {
    baseVersion: before.version,
    elementId: 'list-title',
    text: '我的标题'
  })
  assert.equal(stale.status, 'conflict')
  const current = await api.get()
  const retarget = await commitCopyEdit(api, {
    baseVersion: current.version,
    elementId: 'list-title',
    text: '我的标题'
  })
  assert.equal(retarget.status, 'invalid')
  if (retarget.status === 'invalid') {
    assert.equal(retarget.pendingText, '我的标题')
  }
  assert.equal(successfulEdits(host).length, 0)
  const parsed = parseDesignDocument(host.text ?? '')
  assert.equal(findElement(parsed, 'list-title'), undefined)
  assert.equal(findElement(parsed, 'list-open-alpha')?.element.text, '打开 Alpha')
  session.dispose()
  host.dispose()
})

test('commitCardLayoutEdit writes versioned card density/padding/gap and protects against conflicts, readOnly, and screen mismatch', async () => {
  const { syntheticProjectWorkspaceV2 } = await import('../scripts/synthetic-high-fidelity')
  const v2 = syntheticProjectWorkspaceV2()
  const host = mockEditorHost({ text: serializeDesignDocument(v2) })
  const session = await start()
  const api = orca.document
  assert.ok(api)
  const before = await api.get()

  // Wrong screen is refused without writing
  const wrongScreen = await commitCardLayoutEdit(api, {
    baseVersion: before.version,
    documentId: v2.documentId,
    screenId: 'screen-list',
    cardId: 'detail-status-card',
    patch: { density: 'compact' }
  })
  assert.equal(wrongScreen.status, 'invalid')
  assert.equal(successfulEdits(host).length, 0)

  const surfaceOnly = await commitCardLayoutEdit(api, {
    baseVersion: before.version,
    documentId: v2.documentId,
    screenId: 'screen-detail',
    cardId: 'detail-status-card',
    patch: { surface: 'accent-soft', border: 'default' }
  })
  assert.equal(surfaceOnly.status, 'applied')
  assert.equal(successfulEdits(host).length, 1)
  const afterSurface = parseDesignDocument(host.text ?? '')
  const surfaceCard = findNode(afterSurface, 'detail-status-card')?.node
  assert.ok(surfaceCard && surfaceCard.kind === 'card')
  assert.equal(surfaceCard.surface, 'accent-soft')
  assert.equal(surfaceCard.border, 'default')
  assert.equal(surfaceCard.density, 'spacious')
  assert.equal(surfaceCard.padding, 'lg')
  assert.equal(surfaceCard.gap, 'md')

  const afterSurfaceGet = await api.get()
  const densityCombo = await commitCardLayoutEdit(api, {
    baseVersion: afterSurfaceGet.version,
    documentId: v2.documentId,
    screenId: 'screen-detail',
    cardId: 'detail-status-card',
    patch: { density: 'compact', padding: 'sm', gap: 'xs' }
  })
  assert.equal(densityCombo.status, 'applied')
  assert.equal(successfulEdits(host).length, 2)
  const afterCombo = parseDesignDocument(host.text ?? '')
  const comboCard = findNode(afterCombo, 'detail-status-card')?.node
  assert.ok(comboCard && comboCard.kind === 'card')
  assert.equal(comboCard.density, 'compact')
  assert.equal(comboCard.padding, 'sm')
  assert.equal(comboCard.gap, 'xs')
  assert.equal(comboCard.surface, 'accent-soft')
  assert.equal(comboCard.border, 'default')

  // External replacement causes conflict and refuses to overwrite outside change
  const outside = applyCopyEdit(v2, 'detail-title', '外部修改的标题')
  host.replace(serializeDesignDocument(outside))
  const conflict = await commitCardLayoutEdit(api, {
    baseVersion: before.version,
    documentId: v2.documentId,
    screenId: 'screen-detail',
    cardId: 'detail-status-card',
    patch: { density: 'spacious' }
  })
  assert.equal(conflict.status, 'conflict')
  assert.equal(findElement(parseDesignDocument(host.text ?? ''), 'detail-title')?.element.text, '外部修改的标题')

  session.dispose()
  host.dispose()
})

test('commitBadgeAppearanceEdit writes versioned badge tone/variant/dot and protects against conflicts and screen mismatch', async () => {
  const { syntheticProjectWorkspaceV2 } = await import('../scripts/synthetic-high-fidelity')
  const v2 = syntheticProjectWorkspaceV2()
  const host = mockEditorHost({ text: serializeDesignDocument(v2) })
  const session = await start()
  const api = orca.document
  assert.ok(api)
  const before = await api.get()
  const siblingBefore = findNode(v2, 'detail-status-badge')?.node

  const wrongScreen = await commitBadgeAppearanceEdit(api, {
    baseVersion: before.version,
    documentId: v2.documentId,
    screenId: 'screen-list',
    badgeId: 'detail-p0-badge',
    patch: { tone: 'success', variant: 'solid', dot: true }
  })
  assert.equal(wrongScreen.status, 'invalid')
  assert.equal(successfulEdits(host).length, 0)

  const applied = await commitBadgeAppearanceEdit(api, {
    baseVersion: before.version,
    documentId: v2.documentId,
    screenId: 'screen-detail',
    badgeId: 'detail-p0-badge',
    patch: { tone: 'success', variant: 'solid', dot: true }
  })
  assert.equal(applied.status, 'applied')
  assert.equal(successfulEdits(host).length, 1)
  const written = parseDesignDocument(host.text ?? '')
  const badge = findNode(written, 'detail-p0-badge')?.node
  assert.ok(badge && badge.kind === 'badge')
  assert.equal(badge.tone, 'success')
  assert.equal(badge.variant, 'solid')
  assert.equal(badge.dot, true)
  assert.deepEqual(findNode(written, 'detail-status-badge')?.node, siblingBefore)

  const outside = applyCopyEdit(v2, 'detail-title', '外部修改的标题')
  host.replace(serializeDesignDocument(outside))
  const conflict = await commitBadgeAppearanceEdit(api, {
    baseVersion: before.version,
    documentId: v2.documentId,
    screenId: 'screen-detail',
    badgeId: 'detail-p0-badge',
    patch: { tone: 'danger' }
  })
  assert.equal(conflict.status, 'conflict')
  assert.equal(findElement(parseDesignDocument(host.text ?? ''), 'detail-title')?.element.text, '外部修改的标题')

  session.dispose()
  host.dispose()
})

test('commitTextAppearanceEdit writes versioned text copy/size/tone and protects against conflicts and screen mismatch', async () => {
  const { syntheticProjectWorkspaceV2 } = await import('../scripts/synthetic-high-fidelity')
  const v2 = syntheticProjectWorkspaceV2()
  const host = mockEditorHost({ text: serializeDesignDocument(v2) })
  const session = await start()
  const api = orca.document
  assert.ok(api)
  const before = await api.get()
  const siblingBefore = findNode(v2, 'detail-title')?.node

  const wrongScreen = await commitTextAppearanceEdit(api, {
    baseVersion: before.version,
    documentId: v2.documentId,
    screenId: 'screen-list',
    textId: 'detail-action-hint',
    patch: { text: '灰度说明已改写', size: 'lg', tone: 'accent' }
  })
  assert.equal(wrongScreen.status, 'invalid')
  assert.equal(successfulEdits(host).length, 0)

  const applied = await commitTextAppearanceEdit(api, {
    baseVersion: before.version,
    documentId: v2.documentId,
    screenId: 'screen-detail',
    textId: 'detail-action-hint',
    patch: { text: '灰度说明已改写', size: 'lg', tone: 'accent' }
  })
  assert.equal(applied.status, 'applied')
  assert.equal(successfulEdits(host).length, 1)
  const written = parseDesignDocument(host.text ?? '')
  const text = findNode(written, 'detail-action-hint')?.node
  assert.ok(text && text.kind === 'text')
  assert.equal(text.text, '灰度说明已改写')
  assert.equal(text.size, 'lg')
  assert.equal(text.tone, 'accent')
  assert.deepEqual(findNode(written, 'detail-title')?.node, siblingBefore)

  const outside = applyCopyEdit(v2, 'detail-title', '外部修改的标题')
  host.replace(serializeDesignDocument(outside))
  const conflict = await commitTextAppearanceEdit(api, {
    baseVersion: before.version,
    documentId: v2.documentId,
    screenId: 'screen-detail',
    textId: 'detail-action-hint',
    patch: { tone: 'danger' }
  })
  assert.equal(conflict.status, 'conflict')
  if (conflict.status === 'conflict') {
    assert.equal(conflict.readOnly, false)
  }
  assert.equal(findElement(parseDesignDocument(host.text ?? ''), 'detail-title')?.element.text, '外部修改的标题')

  session.dispose()
  host.dispose()
})

test('commitCopyEdit refuses elementKind mismatch without writing', async () => {
  const original = twoScreenDocument()
  const host = mockEditorHost({ text: serializeDesignDocument(original) })
  const session = await start()
  const api = orca.document
  assert.ok(api)
  const before = await api.get()
  const mismatch = await commitCopyEdit(api, {
    baseVersion: before.version,
    documentId: original.documentId,
    screenId: 'screen-list',
    elementId: 'list-title',
    elementKind: 'button',
    text: '错类型写入'
  })
  assert.equal(mismatch.status, 'invalid')
  assert.equal(successfulEdits(host).length, 0)
  assert.equal(findElement(parseDesignDocument(host.text ?? ''), 'list-title')?.element.text, '项目列表')
  session.dispose()
  host.dispose()
})

test('all four commit functions reject fresh readOnly without calling applyEdit and keep host gate', async () => {
  const { syntheticProjectWorkspaceV2 } = await import('../scripts/synthetic-high-fidelity')
  const v2 = syntheticProjectWorkspaceV2()
  const text = serializeDesignDocument(v2)
  let applyCalls = 0
  let getReadOnly = true
  let failApplyNotPermitted = false
  const fakeApi: NonNullable<typeof orca.document> = {
    session: async () => {
      throw new Error('unused')
    },
    get: async () => ({ content: { kind: 'text', text }, version: 2, readOnly: getReadOnly }),
    onDidChange: () => ({ dispose() {} }),
    applyEdit: async () => {
      applyCalls += 1
      if (failApplyNotPermitted) {
        const err = new Error('read only') as Error & { code?: string }
        err.code = 'not_permitted'
        throw err
      }
      return null
    }
  }

  const copyRes = await commitCopyEdit(fakeApi, {
    baseVersion: 2,
    documentId: v2.documentId,
    screenId: 'screen-detail',
    elementId: 'detail-title',
    elementKind: 'heading',
    text: '只读不写'
  })
  assert.deepEqual(copyRes, { status: 'rejected', pendingText: '只读不写', code: 'not_permitted' })

  const cardRes = await commitCardLayoutEdit(fakeApi, {
    baseVersion: 2,
    documentId: v2.documentId,
    screenId: 'screen-detail',
    cardId: 'detail-status-card',
    patch: { density: 'compact' }
  })
  assert.deepEqual(cardRes, { status: 'rejected', patch: { density: 'compact' }, code: 'not_permitted' })

  const badgeRes = await commitBadgeAppearanceEdit(fakeApi, {
    baseVersion: 2,
    documentId: v2.documentId,
    screenId: 'screen-detail',
    badgeId: 'detail-p0-badge',
    patch: { tone: 'success' }
  })
  assert.deepEqual(badgeRes, { status: 'rejected', patch: { tone: 'success' }, code: 'not_permitted' })

  const textRes = await commitTextAppearanceEdit(fakeApi, {
    baseVersion: 2,
    documentId: v2.documentId,
    screenId: 'screen-detail',
    textId: 'detail-action-hint',
    patch: { tone: null }
  })
  assert.deepEqual(textRes, { status: 'rejected', patch: { tone: null }, code: 'not_permitted' })
  assert.equal(applyCalls, 0, 'fresh readOnly must not actively call applyEdit')

  // Host final write gate still handles not_permitted if readOnly flips after get()
  getReadOnly = false
  failApplyNotPermitted = true
  const lateGate = await commitCardLayoutEdit(fakeApi, {
    baseVersion: 2,
    documentId: v2.documentId,
    screenId: 'screen-detail',
    cardId: 'detail-status-card',
    patch: { density: 'compact' }
  })
  assert.deepEqual(lateGate, { status: 'rejected', patch: { density: 'compact' }, code: 'not_permitted' })
  assert.equal(applyCalls, 1)
})
