import { assert, test } from 'orca/testing'
import { compareSavedDesigns } from './compare'
import { parseDesignDocument, serializeDesignDocument, type DesignDocument } from './document'
import { threeScreenDocument, twoScreenDocument } from './fixture'

function clone(document: DesignDocument): DesignDocument {
  return parseDesignDocument(serializeDesignDocument(document))
}

function bytes(document: DesignDocument): Uint8Array {
  return new TextEncoder().encode(serializeDesignDocument(document))
}

test('same-document name, entry, copy, jump, kind, and markup text are reported as text', () => {
  const baseline = threeScreenDocument()
  const next = clone(baseline)
  next.name = '项目原型'
  next.entryScreenId = 'screen-detail'
  next.screens[0].name = '列表'
  next.screens[0].elements[1].kind = 'heading'
  next.screens[0].elements[2].text = '查看 <b>Alpha</b>'
  next.screens[0].elements[2].targetScreenId = 'screen-edit'
  next.screens[1].elements[1].text = 'color: red; background: url(x)'
  const result = compareSavedDesigns(bytes(baseline), bytes(next))
  assert.deepEqual(result, {
    ok: true,
    documentId: 'proto-projects-edit',
    identical: false,
    changes: [
      { subject: '设计名称', change: 'changed', before: 'Projects', after: '项目原型' },
      { subject: '入口画板', change: 'changed', before: 'screen-list', after: 'screen-detail' },
      { subject: '画板 screen-list 名称', change: 'changed', before: '项目列表', after: '列表' },
      { subject: '元素 list-subtitle 类型', change: 'changed', before: 'text', after: 'heading' },
      { subject: '元素 list-open-alpha 文案', change: 'changed', before: '打开 Alpha', after: '查看 <b>Alpha</b>' },
      { subject: '元素 list-open-alpha 跳转', change: 'changed', before: 'screen-detail', after: 'screen-edit' },
      {
        subject: '元素 detail-body 文案',
        change: 'changed',
        before: 'Alpha 是合成样例项目。',
        after: 'color: red; background: url(x)'
      }
    ]
  })
})

test('added and removed screens and elements keep document order', () => {
  const baseline = threeScreenDocument()
  const next = clone(baseline)
  next.screens[1].elements.splice(2, 1)
  next.screens.pop()
  next.screens.push({
    id: 'screen-settings',
    name: '设置',
    elements: [{ id: 'settings-title', kind: 'heading', text: '设置' }]
  })
  const result = compareSavedDesigns(bytes(baseline), bytes(next))
  assert.equal(result.ok, true)
  if (!result.ok) throw new Error('expected a report')
  assert.deepEqual(result.changes, [
    { subject: '画板 screen-edit', change: 'removed', before: '编辑项目' },
    { subject: '画板 screen-settings', change: 'added', after: '设置' },
    { subject: '元素 detail-edit', change: 'removed', before: 'button 编辑项目 → screen-edit' },
    { subject: '元素 detail-back 顺序', change: 'changed', before: '4', after: '3' },
    { subject: '元素 edit-title', change: 'removed', before: 'heading 编辑 Alpha' },
    { subject: '元素 edit-body', change: 'removed', before: 'text 修改项目名称后返回详情。' },
    { subject: '元素 edit-back', change: 'removed', before: 'button 返回详情 → screen-detail' },
    { subject: '元素 settings-title', change: 'added', after: 'heading 设置' }
  ])
})

test('renames, moves, and reordering are not reported as add or remove', () => {
  const baseline = threeScreenDocument()
  const next = clone(baseline)
  const [subtitle] = next.screens[0].elements.splice(1, 1)
  next.screens[1].elements.push(subtitle)
  next.screens = [next.screens[2], next.screens[0], next.screens[1]]
  const result = compareSavedDesigns(bytes(baseline), bytes(next))
  assert.equal(result.ok, true)
  if (!result.ok) throw new Error('expected a report')
  assert.deepEqual(result.changes, [
    { subject: '画板 screen-list 顺序', change: 'changed', before: '1', after: '2' },
    { subject: '画板 screen-detail 顺序', change: 'changed', before: '2', after: '3' },
    { subject: '画板 screen-edit 顺序', change: 'changed', before: '3', after: '1' },
    { subject: '元素 list-subtitle 归属', change: 'changed', before: 'screen-list', after: 'screen-detail' },
    { subject: '元素 list-subtitle 顺序', change: 'changed', before: '2', after: '5' },
    { subject: '元素 list-open-alpha 顺序', change: 'changed', before: '3', after: '2' }
  ])
  assert.equal(result.changes.some((change) => change.change === 'added' || change.change === 'removed'), false)
})

test('identical saved bytes of one design report no differences', () => {
  const document = threeScreenDocument()
  const result = compareSavedDesigns(bytes(document), bytes(clone(document)))
  assert.deepEqual(result, { ok: true, documentId: 'proto-projects-edit', identical: true, changes: [] })
})

test('different designs and illegal files are refused', () => {
  const three = bytes(threeScreenDocument())
  const two = bytes(twoScreenDocument())
  assert.deepEqual(compareSavedDesigns(three, two), {
    ok: false,
    code: 'different_document',
    message: '不是同一设计（基准 proto-projects-edit，对比 proto-projects）',
    baselineDocumentId: 'proto-projects-edit',
    compareDocumentId: 'proto-projects'
  })
  const invalidBaseline = compareSavedDesigns(new TextEncoder().encode('{'), three)
  assert.equal(invalidBaseline.ok, false)
  if (invalidBaseline.ok) throw new Error('expected invalid baseline')
  assert.equal(invalidBaseline.code, 'invalid_baseline')
  const invalidCompare = compareSavedDesigns(three, new TextEncoder().encode(JSON.stringify({ ...threeScreenDocument(), extra: true })))
  assert.equal(invalidCompare.ok, false)
  if (invalidCompare.ok) throw new Error('expected invalid compare')
  assert.equal(invalidCompare.code, 'invalid_compare')
})

test('reports semantic layout and column changes on the same screen without false add/remove', () => {
  const baseline = threeScreenDocument()
  const next = clone(baseline)
  next.screens[1] = {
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
  const result = compareSavedDesigns(bytes(baseline), bytes(next))
  assert.equal(result.ok, true)
  if (!result.ok) throw new Error('expected compare report')
  assert.deepEqual(result.changes, [
    { subject: '画板 screen-detail 布局', change: 'changed', before: 'stack', after: 'two-column' },
    { subject: '元素 detail-title 分栏', change: 'changed', after: 'left' },
    { subject: '元素 detail-body 分栏', change: 'changed', after: 'left' },
    { subject: '元素 detail-edit 分栏', change: 'changed', after: 'right' },
    { subject: '元素 detail-back 分栏', change: 'changed', after: 'right' }
  ])
})

test('compares two saved versions of a v2 high-fidelity design by stable node IDs', async () => {
  const { syntheticDetailCompactPatch, syntheticProjectWorkspaceV2 } = await import('../scripts/synthetic-high-fidelity')
  const { applyPatchOperationsToScreen } = await import('./candidate')
  const baseline = syntheticProjectWorkspaceV2()
  const patch = syntheticDetailCompactPatch()
  const patchedDetail = applyPatchOperationsToScreen(baseline.screens[1], patch.operations).screen
  const next = { ...baseline, screens: [baseline.screens[0], patchedDetail, baseline.screens[2]] }

  const report = compareSavedDesigns(bytes(baseline), bytes(next))
  assert.equal(report.ok, true)
  if (!report.ok) throw new Error('expected report')
  assert.equal(report.identical, false)
  assert.ok(report.changes.some((c) => c.subject === '节点 detail-status-card density' && c.before === 'spacious' && c.after === 'compact'))
  assert.ok(report.changes.some((c) => c.subject === '节点 detail-edit 所属容器' && c.before === 'detail-action-row' && c.after === 'detail-header-actions'))
  // Moved node must not be reported as added/removed
  assert.equal(report.changes.some((c) => c.subject === '节点 detail-edit' && (c.change === 'added' || c.change === 'removed')), false)
})

test('compares embedded PNG changes concisely without printing raw base64 payloads', async () => {
  const { buildSyntheticPng } = await import('../scripts/synthetic-png')
  const { encodePngBase64 } = await import('./png')
  const { validateDesignDocument } = await import('./document')
  const shotA = encodePngBase64(buildSyntheticPng(20, 16, [63, 111, 106, 255]))
  const shotB = encodePngBase64(buildSyntheticPng(28, 18, [180, 83, 9, 255]))

  const makeDoc = (shot: typeof shotA, alt: string) =>
    validateDesignDocument({
      schemaVersion: 2,
      documentId: 'compare-img',
      name: '图片对比',
      entryScreenId: 'screen-main',
      tokens: {
        colors: {
          canvas: '#FFFFFF',
          surface: '#FFFFFF',
          surfaceMuted: '#F3F4F6',
          text: '#111827',
          textMuted: '#6B7280',
          border: '#E5E7EB',
          accent: '#2563EB',
          onAccent: '#FFFFFF'
        }
      },
      screens: [
        {
          id: 'screen-main',
          name: '主画板',
          root: {
            id: 'root',
            kind: 'stack',
            children: [
              {
                id: 'hero-shot',
                kind: 'image',
                alt,
                width: shot.info.width,
                height: shot.info.height,
                pngBase64: shot.pngBase64
              }
            ]
          }
        }
      ]
    })

  const docA = makeDoc(shotA, '旧截图')
  const docB = makeDoc(shotB, '新截图')
  const same = compareSavedDesigns(bytes(docA), bytes(clone(docA)))
  assert.equal(same.ok && same.identical, true)

  const diff = compareSavedDesigns(bytes(docA), bytes(docB))
  assert.equal(diff.ok, true)
  if (!diff.ok) throw new Error('expected diff report')
  const payloadChange = diff.changes.find((c) => c.subject === '节点 hero-shot 图片数据')
  assert.ok(payloadChange)
  assert.match(payloadChange.before ?? '', /PNG 20×16/)
  assert.match(payloadChange.after ?? '', /PNG 28×18/)
  const serializedReport = JSON.stringify(diff)
  assert.equal(serializedReport.includes(shotA.pngBase64), false)
  assert.equal(serializedReport.includes(shotB.pngBase64), false)
})
