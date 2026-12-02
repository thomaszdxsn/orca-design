import type { EditorDocument, EditorDocumentApi, EditorEdit } from 'orca/frame'
import { assert, test } from 'orca/testing'
import {
  assertCandidateWithinSelectionScope,
  commitAbSelection,
  failedAbVerification,
  formatAbCheckLine,
  inspectAbCandidateAgainstEditor,
  normalizeAbRationale,
  passedAbVerification,
  resolveAbSelectionScope,
  unrunAbVerification
} from './ab-review'
import { buildPatchCandidateFile, CandidateError } from './candidate'
import {
  applyCopyEdit,
  findNodeInScreen,
  isV2Document,
  parseDesignDocument,
  serializeDesignDocument,
  type DesignDocument
} from './document'
import { sha256Hex } from './export'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

const encode = (text: string) => new TextEncoder().encode(text)

function loadTodoMvcHarbor(): { doc: DesignDocument; text: string; bytes: Uint8Array } {
  const path = join(process.cwd(), 'examples', 'todomvc-harbor.odesign')
  const text = readFileSync(path, 'utf8')
  const doc = parseDesignDocument(text)
  return { doc, text, bytes: encode(text) }
}

function createMockEditorHost(initialText: string, options?: { readOnly?: boolean; failApplyCode?: string }) {
  let text = initialText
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
      text = serializeDesignDocument(next)
    }
  }
}

test('resolveAbSelectionScope requires a real existing node and never invents a fake anchor', () => {
  const { doc } = loadTodoMvcHarbor()
  assert.equal(resolveAbSelectionScope(null, 'screen-all', 'all-row-kettle'), null)
  assert.equal(resolveAbSelectionScope(doc, 'screen-all', ''), null)
  assert.equal(resolveAbSelectionScope(doc, 'screen-all', 'non-existent-id'), null)
  assert.equal(resolveAbSelectionScope(doc, 'screen-active', 'all-row-kettle'), null)
  assert.equal(resolveAbSelectionScope(doc, 'screen-ghost', 'all-row-kettle'), null)

  const scope = resolveAbSelectionScope(doc, 'screen-all', 'all-row-kettle')
  assert.ok(scope)
  assert.equal(scope.documentId, 'todomvc-harbor-list')
  assert.equal(scope.screenId, 'screen-all')
  assert.equal(scope.rootNodeId, 'all-row-kettle')
  assert.equal(scope.screenName, 'All')
  assert.equal(scope.selectionLabel, '卡片 · 任务行 · Rinse the camping kettle')
})

test('accepts two independent selection-scoped candidates (root + descendant) and commits only chosen one once', async () => {
  const { doc, text, bytes } = loadTodoMvcHarbor()
  const scope = resolveAbSelectionScope(doc, 'screen-all', 'all-row-kettle')
  assert.ok(scope)

  const candA = await buildPatchCandidateFile(
    bytes,
    'screen-all',
    [{ op: 'update', targetId: 'all-row-kettle', props: { gap: 'xs', padding: 'xs' } }],
    '收紧任务行内边距与间距'
  )
  const candB = await buildPatchCandidateFile(
    bytes,
    'screen-all',
    [{ op: 'update', targetId: 'all-row-kettle-mark', props: { tone: 'success', variant: 'solid', dot: true } }],
    '强化完成徽标视觉状态'
  )

  // Commit A on host 1: only A changes applied, B badge stays outline/neutral, atlas & other screens untouched.
  const hostA = createMockEditorHost(text)
  const inspectedA1 = await inspectAbCandidateAgainstEditor(hostA.api, scope, encode(candA.json))
  const inspectedB1 = await inspectAbCandidateAgainstEditor(hostA.api, scope, encode(candB.json), {
    documentId: scope.documentId,
    version: inspectedA1.version,
    baseSha256: inspectedA1.baseSha256
  })
  assert.equal(hostA.edits.length, 0)

  const appliedA = await commitAbSelection(hostA.api, scope, inspectedA1, inspectedB1)
  assert.equal(appliedA.status, 'applied')
  if (appliedA.status !== 'applied') throw new Error('expected applied A')
  assert.equal(hostA.edits.length, 1)
  assert.equal(hostA.edits[0].baseVersion, 1)
  assert.equal(isV2Document(appliedA.document), true)
  if (!isV2Document(appliedA.document)) throw new Error('expected v2')
  const kettleAfterA = findNodeInScreen(appliedA.document.screens[0], 'all-row-kettle')
  const markAfterA = findNodeInScreen(appliedA.document.screens[0], 'all-row-kettle-mark')
  const atlasAfterA = findNodeInScreen(appliedA.document.screens[0], 'all-row-atlas')
  assert.equal(kettleAfterA?.node.kind === 'card' && kettleAfterA.node.gap, 'xs')
  assert.equal(kettleAfterA?.node.kind === 'card' && kettleAfterA.node.padding, 'xs')
  assert.equal(markAfterA?.node.kind === 'badge' && markAfterA.node.variant, 'outline')
  assert.equal(markAfterA?.node.kind === 'badge' && markAfterA.node.tone, 'neutral')
  assert.equal(atlasAfterA?.node.kind === 'card' && atlasAfterA.node.gap, 'sm')
  if (isV2Document(doc)) {
    assert.deepEqual(appliedA.document.screens[1], doc.screens[1])
    assert.deepEqual(appliedA.document.screens[2], doc.screens[2])
  }

  // Commit B on host 2: only B badge changes applied, kettle gap/padding stays sm, atlas & other screens untouched.
  const hostB = createMockEditorHost(text)
  const inspectedA2 = await inspectAbCandidateAgainstEditor(hostB.api, scope, encode(candA.json))
  const inspectedB2 = await inspectAbCandidateAgainstEditor(hostB.api, scope, encode(candB.json), {
    documentId: scope.documentId,
    version: inspectedA2.version,
    baseSha256: inspectedA2.baseSha256
  })
  assert.equal(hostB.edits.length, 0)

  const appliedB = await commitAbSelection(hostB.api, scope, inspectedB2, inspectedA2)
  assert.equal(appliedB.status, 'applied')
  if (appliedB.status !== 'applied') throw new Error('expected applied B')
  assert.equal(hostB.edits.length, 1)
  assert.equal(hostB.edits[0].baseVersion, 1)
  assert.equal(isV2Document(appliedB.document), true)
  if (!isV2Document(appliedB.document)) throw new Error('expected v2')
  const kettleAfterB = findNodeInScreen(appliedB.document.screens[0], 'all-row-kettle')
  const markAfterB = findNodeInScreen(appliedB.document.screens[0], 'all-row-kettle-mark')
  const atlasMarkAfterB = findNodeInScreen(appliedB.document.screens[0], 'all-row-atlas-mark')
  assert.equal(kettleAfterB?.node.kind === 'card' && kettleAfterB.node.gap, 'sm')
  assert.equal(kettleAfterB?.node.kind === 'card' && kettleAfterB.node.padding, 'sm')
  assert.equal(markAfterB?.node.kind === 'badge' && markAfterB.node.variant, 'solid')
  assert.equal(markAfterB?.node.kind === 'badge' && markAfterB.node.tone, 'success')
  assert.equal(markAfterB?.node.kind === 'badge' && markAfterB.node.dot, true)
  assert.equal(atlasMarkAfterB?.node.kind === 'badge' && atlasMarkAfterB.node.variant, 'outline')
})

test('rejects out-of-scope (sibling, ancestor, other screen, stolen child, root removal), wrong doc, stale, and external race', async () => {
  const { doc, text, bytes } = loadTodoMvcHarbor()
  const baseSha = await sha256Hex(bytes)
  const kettleScope = resolveAbSelectionScope(doc, 'screen-all', 'all-row-kettle')!
  const markScope = resolveAbSelectionScope(doc, 'screen-all', 'all-row-kettle-mark')!
  const host = createMockEditorHost(text)

  // 1. Sibling modification (atlas) rejected under kettle scope
  const siblingCand = await buildPatchCandidateFile(
    bytes,
    'screen-all',
    [{ op: 'update', targetId: 'all-row-atlas', props: { gap: 'xs' } }],
    '改了相邻任务行'
  )
  await assert.rejects(
    () => inspectAbCandidateAgainstEditor(host.api, kettleScope, encode(siblingCand.json)),
    (err: unknown) => err instanceof CandidateError && err.code === 'out_of_selection_scope'
  )

  // 2. Mixed in-scope + out-of-scope modification rejected
  const mixedCand = await buildPatchCandidateFile(
    bytes,
    'screen-all',
    [
      { op: 'update', targetId: 'all-row-kettle', props: { gap: 'xs' } },
      { op: 'update', targetId: 'all-row-atlas-mark', props: { variant: 'solid' } }
    ],
    '同时改动选区与外部'
  )
  await assert.rejects(
    () => inspectAbCandidateAgainstEditor(host.api, kettleScope, encode(mixedCand.json)),
    (err: unknown) => err instanceof CandidateError && err.code === 'out_of_selection_scope'
  )

  // 3. Ancestor modification rejected when child badge is selected
  const parentCand = await buildPatchCandidateFile(
    bytes,
    'screen-all',
    [{ op: 'update', targetId: 'all-row-kettle', props: { gap: 'xs', padding: 'xs' } }],
    '修改父卡片'
  )
  await assert.rejects(
    () => inspectAbCandidateAgainstEditor(host.api, markScope, encode(parentCand.json)),
    (err: unknown) => err instanceof CandidateError && err.code === 'out_of_selection_scope'
  )

  // 4. Other screen candidate rejected
  const otherScreenCand = await buildPatchCandidateFile(
    bytes,
    'screen-completed',
    [{ op: 'update', targetId: 'completed-row-kettle', props: { gap: 'xs' } }],
    '改了 Completed 画板'
  )
  await assert.rejects(
    () => inspectAbCandidateAgainstEditor(host.api, kettleScope, encode(otherScreenCand.json)),
    (err: unknown) => err instanceof CandidateError && err.code === 'wrong_screen'
  )

  // 5. Stealing a node from outside into selection root rejected
  const stealCand = await buildPatchCandidateFile(
    bytes,
    'screen-all',
    [{ op: 'move', targetId: 'all-row-atlas-mark', parentId: 'all-row-kettle' }],
    '从外部移入节点'
  )
  await assert.rejects(
    () => inspectAbCandidateAgainstEditor(host.api, kettleScope, encode(stealCand.json)),
    (err: unknown) => err instanceof CandidateError && err.code === 'out_of_selection_scope'
  )

  // 6. Removing selected root itself rejected
  const removeRootCand = await buildPatchCandidateFile(
    bytes,
    'screen-all',
    [{ op: 'remove', targetId: 'all-row-kettle' }],
    '移除选中根节点'
  )
  await assert.rejects(
    () => inspectAbCandidateAgainstEditor(host.api, kettleScope, encode(removeRootCand.json)),
    (err: unknown) => err instanceof CandidateError && err.code === 'out_of_selection_scope'
  )

  // 7. Sneaky no-op touch on sibling + real edit on kettle rejected
  const sneakyTouchCand = await buildPatchCandidateFile(
    bytes,
    'screen-all',
    [
      { op: 'update', targetId: 'all-row-atlas', props: { gap: 'sm' } },
      { op: 'update', targetId: 'all-row-kettle', props: { gap: 'xs' } }
    ],
    '夹带外部无变化操作'
  )
  await assert.rejects(
    () => inspectAbCandidateAgainstEditor(host.api, kettleScope, encode(sneakyTouchCand.json)),
    (err: unknown) => err instanceof CandidateError && err.code === 'out_of_selection_scope'
  )

  // 8. Wrong document & stale SHA rejected
  const validA = await buildPatchCandidateFile(
    bytes,
    'screen-all',
    [{ op: 'update', targetId: 'all-row-kettle', props: { gap: 'xs' } }],
    '有效方案 A'
  )
  const wrongDocBytes = encode(JSON.stringify({ ...validA.candidate, documentId: 'other-design' }))
  await assert.rejects(
    () => inspectAbCandidateAgainstEditor(host.api, kettleScope, wrongDocBytes),
    (err: unknown) => err instanceof CandidateError && err.code === 'wrong_document'
  )
  const staleBytes = encode(JSON.stringify({ ...validA.candidate, baseSha256: '0'.repeat(64) }))
  await assert.rejects(
    () => inspectAbCandidateAgainstEditor(host.api, kettleScope, staleBytes),
    (err: unknown) => err instanceof CandidateError && err.code === 'stale_version'
  )

  // 9. Dirty buffer or external update blocks commit without writing
  const validB = await buildPatchCandidateFile(
    bytes,
    'screen-all',
    [{ op: 'update', targetId: 'all-row-kettle-mark', props: { variant: 'solid' } }],
    '有效方案 B'
  )
  const dirtyHost = createMockEditorHost(text)
  const aDirty = await inspectAbCandidateAgainstEditor(dirtyHost.api, kettleScope, encode(validA.json))
  const bDirty = await inspectAbCandidateAgainstEditor(dirtyHost.api, kettleScope, encode(validB.json), {
    documentId: kettleScope.documentId,
    version: aDirty.version,
    baseSha256: baseSha
  })
  dirtyHost.mutateBufferInPlace(applyCopyEdit(doc, 'all-title', 'todos dirty'))
  const dirtyCommit = await commitAbSelection(dirtyHost.api, kettleScope, aDirty, bDirty)
  assert.equal(dirtyCommit.status, 'stale')
  assert.equal(dirtyHost.edits.length, 0)

  const extHost = createMockEditorHost(text)
  const aExt = await inspectAbCandidateAgainstEditor(extHost.api, kettleScope, encode(validA.json))
  const bExt = await inspectAbCandidateAgainstEditor(extHost.api, kettleScope, encode(validB.json))
  extHost.replaceExternally(applyCopyEdit(doc, 'all-title', 'todos external'))
  const extCommit = await commitAbSelection(extHost.api, kettleScope, bExt, aExt)
  assert.equal(extCommit.status, 'stale')
  assert.equal(extHost.edits.length, 0)

  // 10. Read-only blocks commit
  const roHost = createMockEditorHost(text, { readOnly: true })
  const aRo = await inspectAbCandidateAgainstEditor(roHost.api, kettleScope, encode(validA.json))
  const bRo = await inspectAbCandidateAgainstEditor(roHost.api, kettleScope, encode(validB.json))
  const roCommit = await commitAbSelection(roHost.api, kettleScope, aRo, bRo)
  assert.equal(roCommit.status, 'rejected')
  assert.equal(roHost.edits.length, 0)

  assert.equal(host.edits.length, 0)
  // Direct assertion check
  assert.doesNotThrow(() => assertCandidateWithinSelectionScope(aRo.prepared, kettleScope))
})

test('normalizeAbRationale trims whitespace and clamps to 200 chars', () => {
  assert.equal(normalizeAbRationale('   更紧凑，层级更清晰  '), '更紧凑，层级更清晰')
  assert.equal(normalizeAbRationale('  line1\n  line2  '), 'line1 line2')
  assert.equal(normalizeAbRationale('a'.repeat(250)).length, 200)
})

test('ab verification only marks actually-run checks as passed', () => {
  const idle = unrunAbVerification()
  assert.equal(idle.outcome, 'unrun')
  assert.equal(idle.checks.every((check) => check.state === 'unrun'), true)
  assert.equal(idle.checks.some((check) => check.state === 'passed'), false)
  assert.equal(idle.checks.some((check) => formatAbCheckLine(check).includes('通过')), false)

  const passed = passedAbVerification()
  assert.equal(passed.outcome, 'passed')
  assert.deepEqual(
    passed.checks.map((check) => formatAbCheckLine(check)),
    ['同稿：通过', '同版：通过', '同选区：通过']
  )

  const wrongDoc = failedAbVerification(
    new CandidateError('wrong_document', 'wrong doc', '此候选不属于当前打开的设计稿，未修改当前内容。')
  )
  assert.equal(wrongDoc.outcome, 'failed')
  assert.equal(wrongDoc.checks[0].state, 'failed')
  assert.equal(wrongDoc.checks[1].state, 'unrun')
  assert.equal(wrongDoc.checks[2].state, 'unrun')
  assert.equal(wrongDoc.checks.some((check) => check.state === 'passed'), false)
  assert.equal(formatAbCheckLine(wrongDoc.checks[0]), '同稿：未通过')
  assert.equal(formatAbCheckLine(wrongDoc.checks[1]), '同版：未检查')

  const stale = failedAbVerification(
    new CandidateError(
      'stale_version',
      'stale',
      '当前设计稿或编辑缓冲已变化，不是生成此候选时的版本，已阻止覆盖。'
    )
  )
  assert.equal(stale.checks[0].state, 'passed')
  assert.equal(stale.checks[1].state, 'failed')
  assert.equal(stale.checks[2].state, 'unrun')
  assert.equal(formatAbCheckLine(stale.checks[2]), '同选区：未检查')

  const outOfScope = failedAbVerification(
    new CandidateError('out_of_selection_scope', 'scope', '此候选修改了当前选区之外的内容，无法进入该选区的 A/B 比较。')
  )
  assert.equal(outOfScope.checks[0].state, 'passed')
  assert.equal(outOfScope.checks[1].state, 'passed')
  assert.equal(outOfScope.checks[2].state, 'failed')

  const parseFail = failedAbVerification(
    new CandidateError('invalid_json', 'bad json', '候选文件格式无效，未修改当前内容。')
  )
  assert.equal(parseFail.checks.every((check) => check.state === 'unrun'), true)
  assert.equal(parseFail.checks.some((check) => check.state === 'passed'), false)
})
