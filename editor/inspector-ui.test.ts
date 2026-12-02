import { assert, test } from 'orca/testing'
import {
  applyBadgeAppearanceEdit,
  applyCardLayoutEdit,
  applyCopyEdit,
  applyTextAppearanceEdit,
  findNode,
  parseDesignDocument,
  validateDesignDocument,
  type BadgeNode,
  type CardNode,
  type DesignDocumentV2,
  type DesignNode,
  type TextNode
} from './document'
import { twoScreenDocument } from './fixture'
import {
  SAVED_CHANGE_REQUEST_STATUS,
  assessInlineDraftRecovery,
  badgePatchFromDraft,
  cardPatchFromDraft,
  isInlineDraftModified,
  isSavedChangeRequestStatusCurrent,
  rebaseInlineDraftForRecovery,
  textPatchFromDraft,
  type InlineDraft,
  type SavedChangeRequestContext
} from './inspector-ui'

const SHA_A = 'a'.repeat(64)
const SHA_B = 'b'.repeat(64)

const saved: SavedChangeRequestContext = {
  documentId: 'doc-a',
  screenId: 'screen-all',
  elementId: 'all-row-kettle',
  intent: '把这行任务卡片调得更紧凑',
  sha256: SHA_A
}

function current(overrides: Partial<{
  documentId: string
  screenId: string
  elementId: string
  intent: string
  sha256: string | null
  bufferDirty: boolean
  stale: boolean
}> = {}) {
  return {
    documentId: saved.documentId,
    screenId: saved.screenId,
    elementId: saved.elementId,
    intent: saved.intent,
    sha256: saved.sha256,
    bufferDirty: false,
    stale: false,
    ...overrides
  }
}

test('saved request success stays current for the same version, selection, and intent', () => {
  assert.equal(isSavedChangeRequestStatusCurrent(saved, current()), true)
  assert.match(SAVED_CHANGE_REQUEST_STATUS, /仅存本地/)
  assert.match(SAVED_CHANGE_REQUEST_STATUS, /尚未发送/)
  assert.match(SAVED_CHANGE_REQUEST_STATUS, /不会自动投递/)
  assert.match(SAVED_CHANGE_REQUEST_STATUS, /同事/)
  assert.match(SAVED_CHANGE_REQUEST_STATUS, /Bot 对话/)
  assert.match(SAVED_CHANGE_REQUEST_STATUS, /\.odesign/)
})

test('dirty buffer, stale document, intent, selection, or version withdraw saved request success', () => {
  assert.equal(isSavedChangeRequestStatusCurrent(saved, current({ bufferDirty: true })), false)
  assert.equal(isSavedChangeRequestStatusCurrent(saved, current({ stale: true })), false)
  assert.equal(isSavedChangeRequestStatusCurrent(saved, current({ intent: '改成另一句话' })), false)
  assert.equal(isSavedChangeRequestStatusCurrent(saved, current({ elementId: 'all-row-atlas' })), false)
  assert.equal(isSavedChangeRequestStatusCurrent(saved, current({ screenId: 'screen-active' })), false)
  assert.equal(isSavedChangeRequestStatusCurrent(saved, current({ sha256: SHA_B })), false)
  assert.equal(isSavedChangeRequestStatusCurrent(saved, current({ sha256: null })), false)
  assert.equal(isSavedChangeRequestStatusCurrent(saved, null), false)
  assert.equal(isSavedChangeRequestStatusCurrent(null, current()), false)
})

test('cardPatchFromDraft emits only changed surface/border fields and combines with density/padding/gap', () => {
  const base: Extract<InlineDraft, { kind: 'card' }> = {
    kind: 'card',
    documentId: 'doc-a',
    screenId: 'screen-all',
    cardId: 'all-row-kettle',
    baseVersion: 1,
    original: {
      density: 'compact',
      padding: 'sm',
      gap: 'sm',
      surface: 'muted',
      border: 'subtle'
    },
    current: {
      density: 'compact',
      padding: 'sm',
      gap: 'sm',
      surface: 'muted',
      border: 'subtle'
    }
  }
  assert.equal(isInlineDraftModified(base), false)
  assert.deepEqual(cardPatchFromDraft(base), {})

  const surfaceOnly: Extract<InlineDraft, { kind: 'card' }> = {
    ...base,
    current: { ...base.current, surface: 'accent-soft' }
  }
  assert.equal(isInlineDraftModified(surfaceOnly), true)
  assert.deepEqual(cardPatchFromDraft(surfaceOnly), { surface: 'accent-soft' })

  const clearBorder: Extract<InlineDraft, { kind: 'card' }> = {
    ...base,
    current: { ...base.current, border: null }
  }
  assert.equal(isInlineDraftModified(clearBorder), true)
  assert.deepEqual(cardPatchFromDraft(clearBorder), { border: null })

  const combined: Extract<InlineDraft, { kind: 'card' }> = {
    ...base,
    current: {
      density: 'spacious',
      padding: 'lg',
      gap: 'sm',
      surface: 'accent-soft',
      border: 'default'
    }
  }
  assert.equal(isInlineDraftModified(combined), true)
  assert.deepEqual(cardPatchFromDraft(combined), {
    density: 'spacious',
    padding: 'lg',
    surface: 'accent-soft',
    border: 'default'
  })
})

test('textPatchFromDraft emits only changed copy/size/tone fields and handles clear-to-default', () => {
  const base: Extract<InlineDraft, { kind: 'text' }> = {
    kind: 'text',
    documentId: 'doc-a',
    screenId: 'screen-all',
    textId: 'all-row-kettle-copy',
    baseVersion: 1,
    original: {
      text: 'Rinse the camping kettle',
      size: 'md',
      tone: 'muted'
    },
    current: {
      text: 'Rinse the camping kettle',
      size: 'md',
      tone: 'muted'
    }
  }
  assert.equal(isInlineDraftModified(base), false)
  assert.deepEqual(textPatchFromDraft(base), {})

  const sizeOnly: Extract<InlineDraft, { kind: 'text' }> = {
    ...base,
    current: { ...base.current, size: 'lg' }
  }
  assert.equal(isInlineDraftModified(sizeOnly), true)
  assert.deepEqual(textPatchFromDraft(sizeOnly), { size: 'lg' })

  const clearTone: Extract<InlineDraft, { kind: 'text' }> = {
    ...base,
    current: { ...base.current, tone: null }
  }
  assert.equal(isInlineDraftModified(clearTone), true)
  assert.deepEqual(textPatchFromDraft(clearTone), { tone: null })

  const combined: Extract<InlineDraft, { kind: 'text' }> = {
    ...base,
    current: {
      text: 'Rinse the harbor kettle',
      size: 'lg',
      tone: 'accent'
    }
  }
  assert.equal(isInlineDraftModified(combined), true)
  assert.deepEqual(textPatchFromDraft(combined), {
    text: 'Rinse the harbor kettle',
    size: 'lg',
    tone: 'accent'
  })
})

function sampleV2Doc(): DesignDocumentV2 {
  return parseDesignDocument(
    JSON.stringify({
      schemaVersion: 2,
      documentId: 'doc-recovery',
      name: 'Recovery Test',
      entryScreenId: 'screen-all',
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
        },
        typography: { fontFamily: 'sans', scale: 'default' },
        spacing: { unit: 4, xs: 4, sm: 8, md: 16, lg: 24, xl: 40 },
        radius: { sm: 6, md: 10, lg: 16 },
        borders: { width: 1, style: 'solid' },
        elevation: 'subtle',
        artboardWidth: 720
      },
      screens: [
        {
          id: 'screen-all',
          name: 'All',
          root: {
            id: 'all-root',
            kind: 'stack',
            children: [
              { id: 'all-title', kind: 'heading', text: 'todos' },
              {
                id: 'all-row-kettle',
                kind: 'card',
                label: 'Kettle Row',
                padding: 'sm',
                gap: 'sm',
                surface: 'muted',
                border: 'subtle',
                children: [
                  {
                    id: 'all-row-kettle-copy',
                    kind: 'text',
                    text: 'Rinse the camping kettle',
                    size: 'md',
                    weight: 'regular',
                    tone: 'muted'
                  },
                  {
                    id: 'all-row-kettle-mark',
                    kind: 'badge',
                    text: 'Done'
                  }
                ]
              },
              {
                id: 'all-row-atlas',
                kind: 'card',
                label: 'Atlas Row',
                density: 'compact',
                children: [
                  {
                    id: 'all-row-atlas-copy',
                    kind: 'text',
                    text: 'Return the library atlas'
                  }
                ]
              }
            ]
          }
        },
        {
          id: 'screen-active',
          name: 'Active',
          root: {
            id: 'active-root',
            kind: 'stack',
            children: [{ id: 'active-title', kind: 'heading', text: 'Active' }]
          }
        }
      ]
    })
  ) as DesignDocumentV2
}

function mapNodes(node: DesignNode, fn: (n: DesignNode) => DesignNode | null): DesignNode | null {
  const mapped = fn(node)
  if (!mapped) return null
  if (mapped.kind === 'stack' || mapped.kind === 'grid' || mapped.kind === 'card') {
    const children: DesignNode[] = []
    for (const child of mapped.children) {
      const next = mapNodes(child, fn)
      if (next) children.push(next)
    }
    return { ...mapped, children }
  }
  return mapped
}

test('evaluateInlineDraftRecovery allows non-conflicting same-target card rebase and preserves external fields', () => {
  const v1 = sampleV2Doc()
  const kettle = findNode(v1, 'all-row-kettle')!.node as CardNode
  assert.equal(kettle.density, undefined)

  const draft: Extract<InlineDraft, { kind: 'card' }> = {
    kind: 'card',
    documentId: v1.documentId,
    screenId: 'screen-all',
    cardId: 'all-row-kettle',
    baseVersion: 1,
    baseline: { density: kettle.density },
    original: {
      density: 'comfortable',
      padding: kettle.padding ?? null,
      gap: kettle.gap ?? null,
      surface: kettle.surface ?? null,
      border: kettle.border ?? null
    },
    current: {
      density: 'spacious',
      padding: kettle.padding ?? null,
      gap: kettle.gap ?? null,
      surface: kettle.surface ?? null,
      border: kettle.border ?? null
    }
  }

  // External changes surface & border on the SAME card, leaving density unset
  const v2 = applyCardLayoutEdit(v1, 'all-row-kettle', { surface: 'accent-soft', border: 'default' })
  const statusOnly = assessInlineDraftRecovery(draft, {
    document: v2,
    version: 2,
    valid: true,
    readOnly: false
  })
  assert.deepEqual(statusOnly, { status: 'recoverable' })
  const assessment = rebaseInlineDraftForRecovery(draft, {
    document: v2,
    version: 2,
    valid: true,
    readOnly: false
  })
  assert.equal(assessment.status, 'recoverable')
  if (assessment.status === 'recoverable') {
    assert.equal(assessment.rebasedDraft.kind, 'card')
    assert.equal(assessment.rebasedDraft.baseVersion, 2)
    if (assessment.rebasedDraft.kind === 'card') {
      assert.equal(assessment.rebasedDraft.baseline?.density, undefined)
      assert.equal(assessment.rebasedDraft.original.surface, 'accent-soft')
      assert.equal(assessment.rebasedDraft.current.surface, 'accent-soft')
      assert.equal(assessment.rebasedDraft.original.border, 'default')
      assert.equal(assessment.rebasedDraft.current.border, 'default')
      assert.deepEqual(cardPatchFromDraft(assessment.rebasedDraft), { density: 'spacious' })
      const applied = applyCardLayoutEdit(v2, 'all-row-kettle', cardPatchFromDraft(assessment.rebasedDraft))
      const after = findNode(applied, 'all-row-kettle')!.node as CardNode
      assert.equal(after.density, 'spacious')
      assert.equal(after.surface, 'accent-soft')
      assert.equal(after.border, 'default')
    }
  }

  // External explicitly sets density='comfortable' when baseline was unset -> true conflict!
  const v2ExplicitDefault = applyCardLayoutEdit(v1, 'all-row-kettle', { density: 'comfortable' })
  const blocked = assessInlineDraftRecovery(draft, {
    document: v2ExplicitDefault,
    version: 2,
    valid: true,
    readOnly: false
  })
  assert.equal(blocked.status, 'blocked')
  if (blocked.status === 'blocked') {
    assert.equal(blocked.reason, 'field_conflict')
    assert.deepEqual(blocked.conflictingFields, ['density'])
  }
})

test('evaluateInlineDraftRecovery handles v2 text clear-to-null and unset vs explicit default', () => {
  const v1 = sampleV2Doc()
  const kettleCopy = findNode(v1, 'all-row-kettle-copy')!.node as TextNode
  const atlasCopy = findNode(v1, 'all-row-atlas-copy')!.node as TextNode
  assert.equal(kettleCopy.tone, 'muted')
  assert.equal(atlasCopy.tone, undefined)

  // Clear tone ('muted' -> null) while external edits size on the same text node -> recoverable
  const clearToneDraft: Extract<InlineDraft, { kind: 'text' }> = {
    kind: 'text',
    documentId: v1.documentId,
    screenId: 'screen-all',
    textId: 'all-row-kettle-copy',
    baseVersion: 1,
    original: { text: kettleCopy.text, size: kettleCopy.size ?? null, tone: kettleCopy.tone ?? null },
    current: { text: kettleCopy.text, size: kettleCopy.size ?? null, tone: null }
  }
  const v2Size = applyTextAppearanceEdit(v1, 'all-row-kettle-copy', { size: 'lg' })
  const ok = rebaseInlineDraftForRecovery(clearToneDraft, {
    document: v2Size,
    version: 2,
    valid: true,
    readOnly: false
  })
  assert.equal(ok.status, 'recoverable')
  if (ok.status === 'recoverable' && ok.rebasedDraft.kind === 'text') {
    assert.equal(ok.rebasedDraft.baseVersion, 2)
    assert.deepEqual(textPatchFromDraft(ok.rebasedDraft), { tone: null })
    const applied = applyTextAppearanceEdit(v2Size, 'all-row-kettle-copy', textPatchFromDraft(ok.rebasedDraft))
    const after = findNode(applied, 'all-row-kettle-copy')!.node as TextNode
    assert.equal(after.tone, undefined)
    assert.equal(after.size, 'lg')
    assert.equal(after.weight, 'regular')
  }

  // External also clears tone to undefined -> baseline was 'muted', latest is undefined -> conflict!
  const v2Cleared = applyTextAppearanceEdit(v1, 'all-row-kettle-copy', { tone: null })
  const conflictClear = assessInlineDraftRecovery(clearToneDraft, {
    document: v2Cleared,
    version: 2,
    valid: true,
    readOnly: false
  })
  assert.equal(conflictClear.status, 'blocked')
  if (conflictClear.status === 'blocked') {
    assert.equal(conflictClear.reason, 'field_conflict')
    assert.deepEqual(conflictClear.conflictingFields, ['tone'])
  }

  // Unset tone (null) draft setting tone='accent' conflicts if external sets explicit tone='default'
  const unsetToneDraft: Extract<InlineDraft, { kind: 'text' }> = {
    kind: 'text',
    documentId: v1.documentId,
    screenId: 'screen-all',
    textId: 'all-row-atlas-copy',
    baseVersion: 1,
    original: { text: atlasCopy.text, size: null, tone: null },
    current: { text: atlasCopy.text, size: null, tone: 'accent' }
  }
  const v2ExplicitTone = applyTextAppearanceEdit(v1, 'all-row-atlas-copy', { tone: 'default' })
  const conflictDefault = assessInlineDraftRecovery(unsetToneDraft, {
    document: v2ExplicitTone,
    version: 2,
    valid: true,
    readOnly: false
  })
  assert.equal(conflictDefault.status, 'blocked')
  if (conflictDefault.status === 'blocked') {
    assert.equal(conflictDefault.reason, 'field_conflict')
    assert.deepEqual(conflictDefault.conflictingFields, ['tone'])
  }

  // Explicit tone='default' cleared to null while external changes text -> recoverable
  const clearExplicitDefaultDraft: Extract<InlineDraft, { kind: 'text' }> = {
    kind: 'text',
    documentId: v1.documentId,
    screenId: 'screen-all',
    textId: 'all-row-atlas-copy',
    baseVersion: 2,
    original: { text: atlasCopy.text, size: null, tone: 'default' },
    current: { text: atlasCopy.text, size: null, tone: null }
  }
  const v3Text = applyTextAppearanceEdit(v2ExplicitTone, 'all-row-atlas-copy', { text: 'Return atlas · v3' })
  const clearDefaultOk = rebaseInlineDraftForRecovery(clearExplicitDefaultDraft, {
    document: v3Text,
    version: 3,
    valid: true,
    readOnly: false
  })
  assert.equal(clearDefaultOk.status, 'recoverable')
  if (clearDefaultOk.status === 'recoverable' && clearDefaultOk.rebasedDraft.kind === 'text') {
    assert.deepEqual(textPatchFromDraft(clearDefaultOk.rebasedDraft), { tone: null })
    const applied = applyTextAppearanceEdit(v3Text, 'all-row-atlas-copy', textPatchFromDraft(clearDefaultOk.rebasedDraft))
    const after = findNode(applied, 'all-row-atlas-copy')!.node as TextNode
    assert.equal(after.text, 'Return atlas · v3')
    assert.equal(after.tone, undefined)
  }
})

test('evaluateInlineDraftRecovery distinguishes unset vs explicit defaults on badge fields', () => {
  const v1 = sampleV2Doc()
  const badge = findNode(v1, 'all-row-kettle-mark')!.node as BadgeNode
  assert.equal(badge.tone, undefined)
  assert.equal(badge.variant, undefined)
  assert.equal(badge.dot, undefined)

  const toneDraft: Extract<InlineDraft, { kind: 'badge' }> = {
    kind: 'badge',
    documentId: v1.documentId,
    screenId: 'screen-all',
    badgeId: 'all-row-kettle-mark',
    baseVersion: 1,
    baseline: { tone: undefined, variant: undefined, dot: undefined },
    original: { tone: 'neutral', variant: 'soft', dot: false },
    current: { tone: 'success', variant: 'soft', dot: false }
  }

  // External changes variant & dot on same badge -> recoverable, keeps external variant & dot
  const v2Other = applyBadgeAppearanceEdit(v1, 'all-row-kettle-mark', { variant: 'solid', dot: true })
  const ok = rebaseInlineDraftForRecovery(toneDraft, { document: v2Other, version: 2, valid: true, readOnly: false })
  assert.equal(ok.status, 'recoverable')
  if (ok.status === 'recoverable' && ok.rebasedDraft.kind === 'badge') {
    assert.deepEqual(badgePatchFromDraft(ok.rebasedDraft), { tone: 'success' })
    const applied = applyBadgeAppearanceEdit(v2Other, 'all-row-kettle-mark', badgePatchFromDraft(ok.rebasedDraft))
    const after = findNode(applied, 'all-row-kettle-mark')!.node as BadgeNode
    assert.equal(after.tone, 'success')
    assert.equal(after.variant, 'solid')
    assert.equal(after.dot, true)
  }

  // External explicitly sets tone='neutral' (was undefined) -> conflict
  const v2ExplicitNeutral = applyBadgeAppearanceEdit(v1, 'all-row-kettle-mark', { tone: 'neutral' })
  const blockedTone = assessInlineDraftRecovery(toneDraft, {
    document: v2ExplicitNeutral,
    version: 2,
    valid: true,
    readOnly: false
  })
  assert.equal(blockedTone.status, 'blocked')
  if (blockedTone.status === 'blocked') {
    assert.equal(blockedTone.reason, 'field_conflict')
  }

  // Draft sets dot=true from undefined; external sets explicit dot=false -> conflict
  const dotDraft: Extract<InlineDraft, { kind: 'badge' }> = {
    ...toneDraft,
    current: { tone: 'neutral', variant: 'soft', dot: true }
  }
  const v2ExplicitFalse = applyBadgeAppearanceEdit(v1, 'all-row-kettle-mark', { dot: false })
  const blockedDot = assessInlineDraftRecovery(dotDraft, {
    document: v2ExplicitFalse,
    version: 2,
    valid: true,
    readOnly: false
  })
  assert.equal(blockedDot.status, 'blocked')
  if (blockedDot.status === 'blocked') {
    assert.equal(blockedDot.reason, 'field_conflict')
    assert.deepEqual(blockedDot.conflictingFields, ['dot'])
  }
})

test('evaluateInlineDraftRecovery blocks deleted, moved, kind-changed, replaced-doc, unverified, and read-only states without rebinding by name', () => {
  const v1 = sampleV2Doc()
  const copyDraft: Extract<InlineDraft, { kind: 'copy' }> = {
    kind: 'copy',
    documentId: v1.documentId,
    screenId: 'screen-all',
    elementId: 'all-title',
    elementKind: 'heading',
    baseVersion: 1,
    originalText: 'todos',
    text: 'harbor todos'
  }

  // Unverified / invalid
  const unverified = assessInlineDraftRecovery(copyDraft, { document: v1, version: 2, valid: false, readOnly: false })
  assert.equal(unverified.status, 'blocked')
  if (unverified.status === 'blocked') assert.equal(unverified.reason, 'unverified')

  // Read-only
  const ro = assessInlineDraftRecovery(copyDraft, { document: v1, version: 2, valid: true, readOnly: true })
  assert.equal(ro.status, 'blocked')
  if (ro.status === 'blocked') assert.equal(ro.reason, 'read_only')

  // Replaced document (different documentId, even with same element id & text)
  const replacedDoc = validateDesignDocument({ ...v1, documentId: 'doc-other' })
  const docChanged = assessInlineDraftRecovery(copyDraft, { document: replacedDoc, version: 2, valid: true, readOnly: false })
  assert.equal(docChanged.status, 'blocked')
  if (docChanged.status === 'blocked') assert.equal(docChanged.reason, 'document_changed')

  // Target deleted & replaced by a same-name node with a DIFFERENT id -> must NOT rebind
  const deletedWithSameName = validateDesignDocument({
    ...v1,
    screens: v1.screens.map((screen) =>
      screen.id === 'screen-all'
        ? {
            ...screen,
            root: mapNodes(screen.root, (node) =>
              node.id === 'all-title' ? { id: 'all-title-reborn', kind: 'heading', text: 'todos' } : node
            )! as DesignDocumentV2['screens'][number]['root']
          }
        : screen
    )
  })
  const deleted = assessInlineDraftRecovery(copyDraft, {
    document: deletedWithSameName,
    version: 2,
    valid: true,
    readOnly: false
  })
  assert.equal(deleted.status, 'blocked')
  if (deleted.status === 'blocked') assert.equal(deleted.reason, 'target_deleted')

  // Target moved to another screen (same id)
  const movedDoc = validateDesignDocument({
    ...v1,
    screens: v1.screens.map((screen) => {
      if (screen.id === 'screen-all') {
        return {
          ...screen,
          root: mapNodes(screen.root, (node) => (node.id === 'all-title' ? null : node))! as DesignDocumentV2['screens'][number]['root']
        }
      }
      return {
        ...screen,
        root: {
          ...screen.root,
          children: [...screen.root.children, { id: 'all-title', kind: 'heading', text: 'todos' }]
        }
      }
    })
  })
  const moved = assessInlineDraftRecovery(copyDraft, { document: movedDoc, version: 2, valid: true, readOnly: false })
  assert.equal(moved.status, 'blocked')
  if (moved.status === 'blocked') assert.equal(moved.reason, 'screen_changed')

  // Same id changed kind from heading -> button
  const kindChangedDoc = validateDesignDocument({
    ...v1,
    screens: v1.screens.map((screen) =>
      screen.id === 'screen-all'
        ? {
            ...screen,
            root: mapNodes(screen.root, (node) =>
              node.id === 'all-title' ? { id: 'all-title', kind: 'button', text: 'todos' } : node
            )! as DesignDocumentV2['screens'][number]['root']
          }
        : screen
    )
  })
  const kindChanged = assessInlineDraftRecovery(copyDraft, {
    document: kindChangedDoc,
    version: 2,
    valid: true,
    readOnly: false
  })
  assert.equal(kindChanged.status, 'blocked')
  if (kindChanged.status === 'blocked') assert.equal(kindChanged.reason, 'kind_changed')

  // v1 copy draft: unrelated change on detail screen is recoverable
  const v1Flat = twoScreenDocument()
  const v1Draft: Extract<InlineDraft, { kind: 'copy' }> = {
    kind: 'copy',
    documentId: v1Flat.documentId,
    screenId: 'screen-list',
    elementId: 'list-title',
    elementKind: 'heading',
    baseVersion: 1,
    originalText: '项目列表',
    text: '项目总览'
  }
  const v1External = applyCopyEdit(v1Flat, 'detail-title', '外部详情标题')
  const v1Ok = rebaseInlineDraftForRecovery(v1Draft, { document: v1External, version: 2, valid: true, readOnly: false })
  assert.equal(v1Ok.status, 'recoverable')
  if (v1Ok.status === 'recoverable' && v1Ok.rebasedDraft.kind === 'copy') {
    assert.equal(v1Ok.rebasedDraft.baseVersion, 2)
    assert.equal(v1Ok.rebasedDraft.text, '项目总览')
  }
})
