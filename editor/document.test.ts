import { assert, test } from 'orca/testing'
import {
  applyBadgeAppearanceEdit,
  applyCardLayoutEdit,
  applyCopyEdit,
  applyTextAppearanceEdit,
  describeSelectionTarget,
  findElement,
  findNode,
  listSelectionAncestors,
  navigate,
  parseDesignDocument,
  serializeDesignDocument,
  validateDesignDocument
} from './document'
import { threeScreenDocument, twoScreenDocument } from './fixture'

test('parses the synthetic two-screen document', () => {
  const document = twoScreenDocument()
  assert.deepEqual(validateDesignDocument(document), document)
  assert.deepEqual(parseDesignDocument(serializeDesignDocument(document)), document)
})

test('rejects a dangling jump', () => {
  const document = twoScreenDocument()
  document.screens[0].elements[2].targetScreenId = 'missing-screen'
  assert.throws(() => validateDesignDocument(document), /jumps to missing screen missing-screen/)
})

test('rejects unknown element kinds and extra fields', () => {
  assert.throws(
    () => parseDesignDocument(JSON.stringify({ ...twoScreenDocument(), extra: true })),
    /unknown field extra/
  )
  const invalidKind = serializeDesignDocument(twoScreenDocument()).replace('"kind": "text"', '"kind": "image"')
  assert.throws(() => parseDesignDocument(invalidKind), /not a built-in element/)
})

test('copy edit changes only the chosen text', () => {
  const before = twoScreenDocument()
  const after = applyCopyEdit(before, 'list-open-alpha', '查看 Alpha')
  const edited = findElement(after, 'list-open-alpha')
  const original = findElement(before, 'list-open-alpha')
  assert.equal(edited?.element.text, '查看 Alpha')
  assert.equal(edited?.element.id, original?.element.id)
  assert.equal(edited?.element.kind, original?.element.kind)
  assert.equal(edited?.element.targetScreenId, original?.element.targetScreenId)
  assert.equal(after.documentId, before.documentId)
  assert.equal(after.entryScreenId, before.entryScreenId)
  assert.deepEqual(
    after.screens.map((screen) => screen.id),
    before.screens.map((screen) => screen.id)
  )
  assert.equal(findElement(after, 'list-title')?.element.text, '项目列表')
})

test('navigation does not mutate the document', () => {
  const document = twoScreenDocument()
  const snapshot = serializeDesignDocument(document)
  const toDetail = navigate(document, 'list-open-alpha')
  const toList = navigate(document, 'detail-back')
  assert.deepEqual(toDetail, { ok: true, screenId: 'screen-detail' })
  assert.deepEqual(toList, { ok: true, screenId: 'screen-list' })
  assert.equal(serializeDesignDocument(document), snapshot)
  assert.deepEqual(navigate(document, 'list-title'), { ok: false, code: 'not_a_jump' })
})

test('three-screen sample validates and round-trips', () => {
  const document = threeScreenDocument()
  assert.deepEqual(validateDesignDocument(document), document)
  assert.deepEqual(navigate(document, 'detail-edit'), { ok: true, screenId: 'screen-edit' })
  assert.deepEqual(navigate(document, 'edit-back'), { ok: true, screenId: 'screen-detail' })
})

test('semantic two-column layout validates, preserves legacy v1, and survives copy edits', () => {
  const doc = threeScreenDocument()
  doc.screens[1] = {
    id: 'screen-detail',
    name: '项目详情',
    layout: 'two-column',
    elements: [
      { id: 'detail-title', kind: 'heading', text: '项目 Alpha', column: 'left' },
      { id: 'detail-body', kind: 'text', text: 'Alpha 是合成样例项目。', column: 'left' },
      { id: 'detail-edit', kind: 'button', text: '编辑项目', targetScreenId: 'screen-edit', column: 'right' },
      { id: 'detail-back', kind: 'button', text: '返回列表', targetScreenId: 'screen-list', column: 'right' }
    ]
  }
  const serialized = serializeDesignDocument(doc)
  const parsed = parseDesignDocument(serialized)
  assert.deepEqual(parsed, doc)
  assert.equal(parsed.screens[0].layout, undefined)
  assert.equal(parsed.screens[1].layout, 'two-column')

  const edited = applyCopyEdit(parsed, 'detail-edit', '修改项目')
  assert.equal(edited.screens[1].layout, 'two-column')
  assert.equal(findElement(edited, 'detail-edit')?.element.column, 'right')
  assert.equal(findElement(edited, 'detail-edit')?.element.text, '修改项目')
  assert.equal(findElement(edited, 'detail-edit')?.element.targetScreenId, 'screen-edit')
})

test('rejects invalid layout values, missing or unbalanced columns, arbitrary CSS fields, and duplicate keys', () => {
  const doc = threeScreenDocument()
  assert.throws(
    () => validateDesignDocument({ ...doc, screens: [{ ...doc.screens[0], layout: 'grid-template-columns: 1fr 2fr' }, doc.screens[1], doc.screens[2]] }),
    /must be one of stack, two-column/
  )
  assert.throws(
    () => validateDesignDocument({
      ...doc,
      screens: [
        doc.screens[0],
        { ...doc.screens[1], layout: 'two-column' },
        doc.screens[2]
      ]
    }),
    /column is required/
  )
  assert.throws(
    () => validateDesignDocument({
      ...doc,
      screens: [
        doc.screens[0],
        {
          ...doc.screens[1],
          layout: 'two-column',
          elements: doc.screens[1].elements.map((el) => ({ ...el, column: 'left' }))
        },
        doc.screens[2]
      ]
    }),
    /at least one left and one right/
  )
  assert.throws(
    () => validateDesignDocument({
      ...doc,
      screens: [
        {
          ...doc.screens[0],
          elements: doc.screens[0].elements.map((el, i) => (i === 0 ? { ...el, column: 'left' } : el))
        },
        doc.screens[1],
        doc.screens[2]
      ]
    }),
    /only allowed on two-column/
  )
  assert.throws(
    () => validateDesignDocument({
      ...doc,
      screens: [{ ...doc.screens[0], style: 'display:flex' }, doc.screens[1], doc.screens[2]]
    }),
    /unknown field style/
  )
  const raw = serializeDesignDocument(twoScreenDocument()).replace('"name": "Projects"', '"name": "A", "name": "Projects"')
  assert.throws(() => parseDesignDocument(raw), /duplicate JSON key/)
})

test('v2 token-driven composable document validates, navigates, edits copy, and rejects unsafe fields', async () => {
  const { syntheticProjectWorkspaceV2, syntheticReleaseReviewV2 } = await import('../scripts/synthetic-high-fidelity')
  const doc = syntheticProjectWorkspaceV2()
  const serialized = serializeDesignDocument(doc)
  const parsed = parseDesignDocument(serialized)
  assert.deepEqual(parsed, doc)

  // Both button and nav-item jumps work without mutating document
  assert.deepEqual(navigate(parsed, 'list-open-alpha'), { ok: true, screenId: 'screen-detail' })
  assert.deepEqual(navigate(parsed, 'list-nav-edit'), { ok: true, screenId: 'screen-edit' })
  assert.deepEqual(navigate(parsed, 'detail-edit'), { ok: true, screenId: 'screen-edit' })
  assert.deepEqual(navigate(parsed, 'edit-back'), { ok: true, screenId: 'screen-detail' })
  assert.deepEqual(navigate(parsed, 'detail-status-card'), { ok: false, code: 'not_a_jump' })

  // Copy edit works cleanly on v2 heading & button nodes without altering tokens or sibling nodes
  const edited = applyCopyEdit(parsed, 'detail-title', 'Alpha 平台架构升级')
  assert.equal(findElement(edited, 'detail-title')?.element.text, 'Alpha 平台架构升级')
  assert.equal(findElement(edited, 'list-title')?.element.text, '项目列表')

  // Distinct second v2 document also validates cleanly
  const releaseDoc = syntheticReleaseReviewV2()
  assert.deepEqual(parseDesignDocument(serializeDesignDocument(releaseDoc)), releaseDoc)

  // Rejects invalid hex tokens, out-of-range numeric tokens, unknown CSS/script fields, and dangling jumps
  const badColor = JSON.parse(serialized)
  badColor.tokens.colors.accent = 'url(javascript:alert(1))'
  assert.throws(() => validateDesignDocument(badColor), /#RRGGBB/)

  const badRadius = JSON.parse(serialized)
  badRadius.tokens.radius.lg = 999
  assert.throws(() => validateDesignDocument(badRadius), /integer between 0 and 28/)

  const badStyle = JSON.parse(serialized)
  badStyle.screens[0].root.style = 'background: red'
  assert.throws(() => validateDesignDocument(badStyle), /unknown field style/)

  const badJump = JSON.parse(serialized)
  badJump.screens[0].root.children[0].children[0].children[2].children[0].targetScreenId = 'screen-missing'
  assert.throws(() => validateDesignDocument(badJump), /jumps to missing screen/)
})

test('applyCardLayoutEdit updates only target v2 card density/padding/gap and describeSelectionTarget hides internal IDs', async () => {
  const { syntheticProjectWorkspaceV2 } = await import('../scripts/synthetic-high-fidelity')
  const doc = syntheticProjectWorkspaceV2()
  const updated = applyCardLayoutEdit(doc, 'detail-status-card', {
    density: 'compact',
    padding: 'sm',
    gap: 'xs'
  })
  const card = findNode(updated, 'detail-status-card')?.node
  assert.ok(card && card.kind === 'card')
  assert.equal(card.density, 'compact')
  assert.equal(card.padding, 'sm')
  assert.equal(card.gap, 'xs')
  assert.equal(card.surface, undefined)
  assert.equal(card.border, undefined)
  // Unrelated screens remain identical
  assert.deepEqual(updated.screens[0], doc.screens[0])
  assert.deepEqual(updated.screens[2], doc.screens[2])

  // Clearing explicit padding/gap removes overrides cleanly
  const cleared = applyCardLayoutEdit(updated, 'detail-status-card', { padding: null, gap: null })
  const clearedCard = findNode(cleared, 'detail-status-card')?.node
  assert.ok(clearedCard && clearedCard.kind === 'card')
  assert.equal(clearedCard.density, 'compact')
  assert.equal(clearedCard.padding, undefined)
  assert.equal(clearedCard.gap, undefined)

  const surfaceOnly = applyCardLayoutEdit(doc, 'detail-status-card', { surface: 'accent-soft' })
  const surfaceCard = findNode(surfaceOnly, 'detail-status-card')?.node
  assert.ok(surfaceCard && surfaceCard.kind === 'card')
  assert.equal(surfaceCard.surface, 'accent-soft')
  assert.equal(surfaceCard.border, undefined)
  assert.equal(surfaceCard.density, 'spacious')
  assert.equal(surfaceCard.padding, 'lg')
  assert.equal(surfaceCard.gap, 'md')

  const visual = applyCardLayoutEdit(doc, 'detail-status-card', {
    surface: 'accent-soft',
    border: 'default'
  })
  const visualCard = findNode(visual, 'detail-status-card')?.node
  assert.ok(visualCard && visualCard.kind === 'card')
  assert.equal(visualCard.surface, 'accent-soft')
  assert.equal(visualCard.border, 'default')
  assert.equal(visualCard.density, 'spacious')
  assert.equal(visualCard.padding, 'lg')
  assert.equal(visualCard.gap, 'md')

  const combined = applyCardLayoutEdit(doc, 'detail-status-card', {
    density: 'compact',
    padding: 'sm',
    gap: 'xs',
    surface: 'muted',
    border: 'none'
  })
  const combinedCard = findNode(combined, 'detail-status-card')?.node
  assert.ok(combinedCard && combinedCard.kind === 'card')
  assert.equal(combinedCard.density, 'compact')
  assert.equal(combinedCard.padding, 'sm')
  assert.equal(combinedCard.gap, 'xs')
  assert.equal(combinedCard.surface, 'muted')
  assert.equal(combinedCard.border, 'none')

  const clearedVisual = applyCardLayoutEdit(visual, 'detail-status-card', { surface: null, border: null })
  const clearedVisualCard = findNode(clearedVisual, 'detail-status-card')?.node
  assert.ok(clearedVisualCard && clearedVisualCard.kind === 'card')
  assert.equal(clearedVisualCard.surface, undefined)
  assert.equal(clearedVisualCard.border, undefined)
  assert.equal(clearedVisualCard.density, 'spacious')

  // Rejects non-whitelist surface/border values via existing schema validator
  assert.throws(
    () => applyCardLayoutEdit(doc, 'detail-status-card', { surface: '#ff0000' as never }),
    /surface/
  )
  assert.throws(
    () => applyCardLayoutEdit(doc, 'detail-status-card', { border: '2px solid red' as never }),
    /border/
  )

  // Rejects non-card and v1 documents
  assert.throws(() => applyCardLayoutEdit(doc, 'detail-title', { density: 'compact' }), /not a card/)
  assert.throws(() => applyCardLayoutEdit(twoScreenDocument(), 'list-title', { density: 'compact' }), /only supported on v2/)

  // Human-readable selection target has no ID or schema noise
  const descCard = describeSelectionTarget(doc, 'screen-detail', 'detail-status-card')
  assert.equal(descCard?.displayLabel, '卡片 · 项目状态卡片')
  assert.equal(descCard?.displayLabel.includes('detail-status-card'), false)
  const descBtn = describeSelectionTarget(twoScreenDocument(), 'screen-list', 'list-open-alpha')
  assert.equal(descBtn?.displayLabel, '按钮 · 打开 Alpha')
  assert.equal(descBtn?.displayLabel.includes('list-open-alpha'), false)
})

test('applyBadgeAppearanceEdit updates only target v2 badge tone/variant/dot', async () => {
  const { syntheticProjectWorkspaceV2 } = await import('../scripts/synthetic-high-fidelity')
  const doc = syntheticProjectWorkspaceV2()
  const siblingBefore = findNode(doc, 'detail-status-badge')?.node
  const updated = applyBadgeAppearanceEdit(doc, 'detail-p0-badge', {
    tone: 'success',
    variant: 'solid',
    dot: true
  })
  const badge = findNode(updated, 'detail-p0-badge')?.node
  assert.ok(badge && badge.kind === 'badge')
  assert.equal(badge.text, 'P0 · 平台主线')
  assert.equal(badge.tone, 'success')
  assert.equal(badge.variant, 'solid')
  assert.equal(badge.dot, true)
  assert.deepEqual(findNode(updated, 'detail-status-badge')?.node, siblingBefore)
  assert.deepEqual(updated.screens[0], doc.screens[0])
  assert.deepEqual(updated.screens[2], doc.screens[2])

  const toneOnly = applyBadgeAppearanceEdit(doc, 'detail-p0-badge', { tone: 'warning' })
  const toneBadge = findNode(toneOnly, 'detail-p0-badge')?.node
  assert.ok(toneBadge && toneBadge.kind === 'badge')
  assert.equal(toneBadge.tone, 'warning')
  assert.equal(toneBadge.variant, 'outline')
  assert.equal(toneBadge.dot, undefined)

  assert.throws(() => applyBadgeAppearanceEdit(doc, 'detail-status-card', { tone: 'success' }), /not a badge/)
  assert.throws(() => applyBadgeAppearanceEdit(twoScreenDocument(), 'list-title', { tone: 'success' }), /only supported on v2/)
})

test('applyTextAppearanceEdit updates only target v2 text copy/size/tone', async () => {
  const { syntheticProjectWorkspaceV2 } = await import('../scripts/synthetic-high-fidelity')
  const doc = syntheticProjectWorkspaceV2()
  const siblingBefore = findNode(doc, 'detail-title')?.node
  const weightSource = findNode(doc, 'detail-ms-1-t')?.node
  assert.ok(weightSource && weightSource.kind === 'text')

  const updated = applyTextAppearanceEdit(doc, 'detail-action-hint', {
    text: '灰度说明已改写',
    size: 'lg',
    tone: 'accent'
  })
  const text = findNode(updated, 'detail-action-hint')?.node
  assert.ok(text && text.kind === 'text')
  assert.equal(text.id, 'detail-action-hint')
  assert.equal(text.text, '灰度说明已改写')
  assert.equal(text.size, 'lg')
  assert.equal(text.tone, 'accent')
  assert.equal(text.weight, undefined)
  assert.deepEqual(findNode(updated, 'detail-title')?.node, siblingBefore)
  assert.deepEqual(updated.screens[0], doc.screens[0])
  assert.deepEqual(updated.screens[2], doc.screens[2])

  const sizeOnly = applyTextAppearanceEdit(doc, 'detail-action-hint', { size: 'lg' })
  const sizeNode = findNode(sizeOnly, 'detail-action-hint')?.node
  assert.ok(sizeNode && sizeNode.kind === 'text')
  assert.equal(sizeNode.text, '当前进入网关灰度阶段，可更新项目排期与状态配置。')
  assert.equal(sizeNode.size, 'lg')
  assert.equal(sizeNode.tone, 'muted')

  const emptied = applyTextAppearanceEdit(doc, 'detail-action-hint', { text: '' })
  const emptyNode = findNode(emptied, 'detail-action-hint')?.node
  assert.ok(emptyNode && emptyNode.kind === 'text')
  assert.equal(emptyNode.text, '')
  assert.equal(emptyNode.size, 'sm')
  assert.equal(emptyNode.tone, 'muted')

  const textOnly = applyTextAppearanceEdit(doc, 'detail-ms-1-t', { text: 'M1 已改写' })
  const textOnlyNode = findNode(textOnly, 'detail-ms-1-t')?.node
  assert.ok(textOnlyNode && textOnlyNode.kind === 'text')
  assert.equal(textOnlyNode.text, 'M1 已改写')
  assert.equal(textOnlyNode.size, 'sm')
  assert.equal(textOnlyNode.weight, 'semibold')
  assert.equal(textOnlyNode.tone, undefined)

  const cleared = applyTextAppearanceEdit(doc, 'detail-action-hint', { size: null, tone: null })
  const clearedNode = findNode(cleared, 'detail-action-hint')?.node
  assert.ok(clearedNode && clearedNode.kind === 'text')
  assert.equal(clearedNode.size, undefined)
  assert.equal(clearedNode.tone, undefined)
  assert.equal(clearedNode.text, '当前进入网关灰度阶段，可更新项目排期与状态配置。')

  assert.throws(() => applyTextAppearanceEdit(doc, 'detail-title', { text: 'x' }), /not text/)
  assert.throws(() => applyTextAppearanceEdit(twoScreenDocument(), 'list-title', { text: 'x' }), /only supported on v2/)
  assert.throws(() => applyCopyEdit(doc, 'detail-action-hint', 'x'), /not a heading or button/)
})

test('describeSelectionTarget keeps the full legal name instead of a 26-char display ellipsis', () => {
  const longTitle = 'Rinse the camping kettle after the harbor weekend'
  const doc = applyCopyEdit(twoScreenDocument(), 'list-title', longTitle)
  const desc = describeSelectionTarget(doc, 'screen-list', 'list-title')
  assert.equal(desc?.name, longTitle)
  assert.equal(desc?.displayLabel, `标题 · ${longTitle}`)
  assert.equal(desc?.displayLabel.includes('…'), false)
  assert.equal(desc?.displayLabel.includes('list-title'), false)
})


test('listSelectionAncestors walks design-document containers, ignores v1, and does not confuse duplicate labels', async () => {
  const { syntheticProjectWorkspaceV2 } = await import('../scripts/synthetic-high-fidelity')
  const doc = syntheticProjectWorkspaceV2()
  const nested = listSelectionAncestors(doc, 'screen-detail', 'detail-action-hint')
  assert.deepEqual(
    nested.map((item) => item.id),
    [
      'detail-shell',
      'detail-main',
      'detail-workspace-grid',
      'detail-primary-col',
      'detail-status-card',
      'detail-action-row'
    ]
  )
  assert.equal(
    nested.find((item) => item.id === 'detail-status-card')?.displayLabel,
    '卡片 · 项目状态卡片'
  )
  assert.equal(
    nested.every((item) => !item.displayLabel.includes(item.id) && !item.displayLabel.includes('schema')),
    true
  )
  assert.deepEqual(listSelectionAncestors(doc, 'screen-detail', 'detail-shell'), [])
  assert.deepEqual(listSelectionAncestors(doc, 'screen-detail', 'missing-node'), [])

  const dup = validateDesignDocument({
    schemaVersion: 2,
    documentId: 'layer-dup',
    name: '重名容器',
    entryScreenId: 'screen-a',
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
        id: 'screen-a',
        name: 'A',
        root: {
          id: 'root-a',
          kind: 'stack',
          children: [
            {
              id: 'card-a',
              kind: 'card',
              label: '同名卡片',
              children: [{ id: 'copy-a', kind: 'text', text: '甲' }]
            },
            {
              id: 'card-b',
              kind: 'card',
              label: '同名卡片',
              children: [{ id: 'copy-b', kind: 'text', text: '乙' }]
            }
          ]
        }
      }
    ]
  })
  const pathA = listSelectionAncestors(dup, 'screen-a', 'copy-a')
  const pathB = listSelectionAncestors(dup, 'screen-a', 'copy-b')
  assert.deepEqual(
    pathA.map((item) => item.id),
    ['root-a', 'card-a']
  )
  assert.deepEqual(
    pathB.map((item) => item.id),
    ['root-a', 'card-b']
  )
  assert.equal(pathA[1]?.displayLabel, '卡片 · 同名卡片')
  assert.equal(pathB[1]?.displayLabel, '卡片 · 同名卡片')
  assert.deepEqual(listSelectionAncestors(twoScreenDocument(), 'screen-list', 'list-open-alpha'), [])
})

test('v2 image node validates real embedded PNG, rejects spoofed/invalid images, and keeps v1 unchanged', async () => {
  const { buildSyntheticPng } = await import('../scripts/synthetic-png')
  const { encodePngBase64 } = await import('./png')
  const { pngBase64, info } = encodePngBase64(buildSyntheticPng(64, 40, [63, 111, 106, 255]))

  const doc = validateDesignDocument({
    schemaVersion: 2,
    documentId: 'img-doc-test',
    name: '含截图设计稿',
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
        name: '主画板',
        root: {
          id: 'main-root',
          kind: 'stack',
          children: [
            {
              id: 'main-shot',
              kind: 'image',
              alt: 'TodoMVC Harbor 截图',
              width: info.width,
              height: info.height,
              pngBase64,
              fit: 'contain',
              maxHeight: 'md',
              radius: 'sm',
              border: 'subtle',
              caption: '合成截图'
            }
          ]
        }
      }
    ]
  })
  assert.deepEqual(parseDesignDocument(serializeDesignDocument(doc)), doc)
  assert.equal(describeSelectionTarget(doc, 'screen-main', 'main-shot')?.displayLabel, '图片 · TodoMVC Harbor 截图')
  assert.deepEqual(navigate(doc, 'main-shot'), { ok: false, code: 'not_a_jump' })

  // Empty alt, dimension mismatch, pngRef/src/style unknown fields all rejected
  const raw = JSON.parse(serializeDesignDocument(doc))
  raw.screens[0].root.children[0].alt = '   '
  assert.throws(() => validateDesignDocument(raw), /must not be empty/)

  const mismatch = JSON.parse(serializeDesignDocument(doc))
  mismatch.screens[0].root.children[0].width = 128
  assert.throws(() => validateDesignDocument(mismatch), /do not match actual PNG/)

  const withSrc = JSON.parse(serializeDesignDocument(doc))
  withSrc.screens[0].root.children[0].src = 'https://example.invalid/a.png'
  assert.throws(() => validateDesignDocument(withSrc), /unknown field src/)

  const withRef = JSON.parse(serializeDesignDocument(doc))
  withRef.screens[0].root.children[0].pngRef = 'hero'
  assert.throws(() => validateDesignDocument(withRef), /unknown field pngRef/)

  // Async document verification accepts valid PNG and rejects valid-container / corrupt-IDAT PNG
  const { DesignDocumentError, parseAndVerifyDesignDocument } = await import('./document')
  const { buildCorruptIdatPng } = await import('../scripts/synthetic-png')
  const { encodeBytesToBase64 } = await import('./png')
  assert.deepEqual(await parseAndVerifyDesignDocument(serializeDesignDocument(doc)), doc)

  const corruptDoc = JSON.parse(serializeDesignDocument(doc))
  corruptDoc.screens[0].root.children[0].width = 32
  corruptDoc.screens[0].root.children[0].height = 24
  corruptDoc.screens[0].root.children[0].pngBase64 = encodeBytesToBase64(buildCorruptIdatPng(32, 24))
  await assert.rejects(
    () => parseAndVerifyDesignDocument(JSON.stringify(corruptDoc)),
    (err: unknown) => err instanceof DesignDocumentError && err.code === 'invalid_png_pixel_stream'
  )
})
