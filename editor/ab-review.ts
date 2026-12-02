import type { EditorDocumentApi } from 'orca/frame'
import {
  CandidateError,
  commitCandidate,
  inspectCandidateAgainstEditor,
  type CandidateCommitResult,
  type PreparedCandidate
} from './candidate'
import {
  describeSelectionTarget,
  findElement,
  findNodeInScreen,
  findScreen,
  isContainerNode,
  isV2Screen,
  selectionKindLabel,
  walkDesignNodes,
  type DesignDocument,
  type DesignNode
} from './document'

export type AbSlot = 'a' | 'b'
export type AbDecision = 'none' | 'a' | 'b' | 'neither'

export const MAX_AB_RATIONALE_LENGTH = 200

export type AbSelectionScope = {
  documentId: string
  screenId: string
  rootNodeId: string
  screenName: string
  selectionLabel: string
}

export type AbReviewAnchor = {
  documentId: string
  version: number
  baseSha256: string
}

export type InspectedAbCandidate = {
  prepared: PreparedCandidate
  version: number
  readOnly: boolean
  baseSha256: string
}

export type AbCheckId = 'same_document' | 'same_version' | 'same_selection'
export type AbCheckState = 'unrun' | 'passed' | 'failed'

export type AbCheck = {
  id: AbCheckId
  label: string
  state: AbCheckState
  detail: string
}

export type AbSlotVerification = {
  outcome: 'unrun' | 'passed' | 'failed'
  userMessage: string
  checks: AbCheck[]
}

const AB_CHECK_DEFS: ReadonlyArray<{ id: AbCheckId; label: string }> = [
  { id: 'same_document', label: '同稿' },
  { id: 'same_version', label: '同版' },
  { id: 'same_selection', label: '同选区' }
]

const DOCUMENT_FAIL_CODES: Record<string, true> = { wrong_document: true }
const VERSION_FAIL_CODES: Record<string, true> = { stale_version: true }
const SELECTION_FAIL_CODES: Record<string, true> = {
  wrong_screen: true,
  out_of_selection_scope: true,
  missing_selection_root: true,
  unchanged: true,
  missing_screen: true,
  incompatible_screen: true,
  incompatible_patch: true
}

function checksWithStates(
  documentState: AbCheckState,
  versionState: AbCheckState,
  selectionState: AbCheckState,
  failDetail: string
): AbCheck[] {
  const states: Record<AbCheckId, AbCheckState> = {
    same_document: documentState,
    same_version: versionState,
    same_selection: selectionState
  }
  const passedDetail: Record<AbCheckId, string> = {
    same_document: '与当前打开设计稿一致',
    same_version: '与当前已保存字节一致',
    same_selection: '改动限于当前选中根节点或其子树'
  }
  return AB_CHECK_DEFS.map((def) => {
    const state = states[def.id]
    const detail = state === 'passed' ? passedDetail[def.id] : state === 'failed' ? failDetail : '未检查'
    return { id: def.id, label: def.label, state, detail }
  })
}

/** Empty checklist: nothing has been run, so nothing may be shown as passed. */
export function unrunAbVerification(userMessage = ''): AbSlotVerification {
  return {
    outcome: 'unrun',
    userMessage,
    checks: checksWithStates('unrun', 'unrun', 'unrun', '')
  }
}

/** All three live inspect checks actually ran and passed. */
export function passedAbVerification(): AbSlotVerification {
  return {
    outcome: 'passed',
    userMessage: '',
    checks: checksWithStates('passed', 'passed', 'passed', '')
  }
}

/**
 * Maps a real inspect/parse failure onto only the checks that ran.
 * Later checks stay unrun and must not be painted as passed.
 */
export function failedAbVerification(error: unknown): AbSlotVerification {
  const code = error instanceof CandidateError ? error.code : 'unknown'
  const userMessage =
    error instanceof CandidateError ? error.userMessage : '无法读取候选文件，未修改当前内容。'
  if (DOCUMENT_FAIL_CODES[code]) {
    return {
      outcome: 'failed',
      userMessage,
      checks: checksWithStates('failed', 'unrun', 'unrun', userMessage)
    }
  }
  if (VERSION_FAIL_CODES[code]) {
    return {
      outcome: 'failed',
      userMessage,
      checks: checksWithStates('passed', 'failed', 'unrun', userMessage)
    }
  }
  if (SELECTION_FAIL_CODES[code]) {
    return {
      outcome: 'failed',
      userMessage,
      checks: checksWithStates('passed', 'passed', 'failed', userMessage)
    }
  }
  return {
    outcome: 'failed',
    userMessage,
    checks: checksWithStates('unrun', 'unrun', 'unrun', userMessage)
  }
}

export function formatAbCheckLine(check: AbCheck): string {
  const mark = check.state === 'passed' ? '通过' : check.state === 'failed' ? '未通过' : '未检查'
  return `${check.label}：${mark}`
}

const SELECTION_PLACEHOLDER_PREFIX = '__ab_selection_root__:'

/**
 * Resolves a real, verified canvas selection scope on the current document.
 * Never fabricates a fallback anchor when no real selection exists.
 */
export function resolveAbSelectionScope(
  document: DesignDocument | null,
  screenId: string,
  elementId: string
): AbSelectionScope | null {
  if (!document || !screenId || !elementId) {
    return null
  }
  const screen = findScreen(document, screenId)
  if (!screen) {
    return null
  }
  const found = findElement(document, elementId)
  if (!found || found.screen.id !== screen.id) {
    return null
  }
  const described = describeSelectionTarget(document, screen.id, found.element.id)
  return {
    documentId: document.documentId,
    screenId: screen.id,
    rootNodeId: found.element.id,
    screenName: screen.name,
    selectionLabel: described?.displayLabel ?? selectionKindLabel(found.element.kind)
  }
}

export function normalizeAbRationale(raw: string): string {
  const trimmed = raw.replace(/\s+/g, ' ').trim()
  if (trimmed.length <= MAX_AB_RATIONALE_LENGTH) {
    return trimmed
  }
  return trimmed.slice(0, MAX_AB_RATIONALE_LENGTH)
}

function maskNodeOutsideSelection(node: DesignNode, rootNodeId: string): unknown {
  if (node.id === rootNodeId) {
    return `${SELECTION_PLACEHOLDER_PREFIX}${rootNodeId}`
  }
  if (isContainerNode(node)) {
    return {
      ...node,
      children: node.children.map((child) => maskNodeOutsideSelection(child, rootNodeId))
    }
  }
  return node
}

function collectSubtreeNodeIds(root: DesignNode): Set<string> {
  const ids = new Set<string>()
  walkDesignNodes(root, (node) => {
    ids.add(node.id)
  })
  return ids
}

/**
 * Verifies that a prepared candidate's final effective changes are strictly confined
 * to the selected root node or its subtree on the selected screen.
 */
export function assertCandidateWithinSelectionScope(
  prepared: PreparedCandidate,
  scope: AbSelectionScope
): void {
  if (prepared.candidate.documentId !== scope.documentId) {
    throw new CandidateError(
      'wrong_document',
      `Candidate documentId ${prepared.candidate.documentId} does not match ${scope.documentId}`,
      '此候选不属于当前打开的设计稿，未修改当前内容。'
    )
  }
  if (prepared.candidate.targetScreenId !== scope.screenId) {
    throw new CandidateError(
      'wrong_screen',
      `Candidate targetScreenId ${prepared.candidate.targetScreenId} does not match selected screen ${scope.screenId}`,
      '此候选指向其他画板，与当前选区不符，无法进入该选区的 A/B 比较。'
    )
  }

  const sourceScreen = findScreen(prepared.sourceDocument, scope.screenId)
  const mergedScreen = findScreen(prepared.mergedDocument, scope.screenId)
  if (!sourceScreen || !mergedScreen) {
    throw new CandidateError(
      'missing_screen',
      `Selected screen ${scope.screenId} does not exist`,
      '当前选区所在画板不存在，无法进入 A/B 比较。'
    )
  }
  if (sourceScreen.name !== mergedScreen.name) {
    throw new CandidateError(
      'out_of_selection_scope',
      `Candidate modified screen name outside selected root ${scope.rootNodeId}`,
      '此候选修改了当前选区之外的画板属性，无法进入该选区的 A/B 比较。'
    )
  }

  if (isV2Screen(sourceScreen) && isV2Screen(mergedScreen)) {
    const sourceTarget = findNodeInScreen(sourceScreen, scope.rootNodeId)
    if (!sourceTarget) {
      throw new CandidateError(
        'missing_selection_root',
        `Selection root ${scope.rootNodeId} does not exist in source screen ${scope.screenId}`,
        '当前选区节点已不存在，无法进行 A/B 比较。'
      )
    }
    const mergedTarget = findNodeInScreen(mergedScreen, scope.rootNodeId)
    if (!mergedTarget) {
      throw new CandidateError(
        'out_of_selection_scope',
        `Candidate removed or renamed selection root ${scope.rootNodeId}`,
        '此候选移除了当前选中根节点或改变了其稳定标识，无法进入该选区的 A/B 比较。'
      )
    }

    const maskedSource = maskNodeOutsideSelection(sourceScreen.root, scope.rootNodeId)
    const maskedMerged = maskNodeOutsideSelection(mergedScreen.root, scope.rootNodeId)
    if (JSON.stringify(maskedSource) !== JSON.stringify(maskedMerged)) {
      throw new CandidateError(
        'out_of_selection_scope',
        `Candidate modified nodes outside selection subtree ${scope.rootNodeId}`,
        '此候选修改了当前选区之外的内容，无法进入该选区的 A/B 比较。'
      )
    }

    if (JSON.stringify(sourceTarget.node) === JSON.stringify(mergedTarget.node)) {
      throw new CandidateError(
        'unchanged',
        `Candidate makes no net change inside selection subtree ${scope.rootNodeId}`,
        '此候选对当前选区没有产生实际变化，无法进入比较。'
      )
    }

    const allowedIds = collectSubtreeNodeIds(sourceTarget.node)
    for (const id of collectSubtreeNodeIds(mergedTarget.node)) {
      allowedIds.add(id)
    }
    for (const affectedId of prepared.affectedNodeIds) {
      if (!allowedIds.has(affectedId)) {
        throw new CandidateError(
          'out_of_selection_scope',
          `Candidate touched node ${affectedId} outside selection subtree ${scope.rootNodeId}`,
          '此候选包含作用于当前选区之外的改动，无法进入该选区的 A/B 比较。'
        )
      }
    }
    return
  }

  if (!isV2Screen(sourceScreen) && !isV2Screen(mergedScreen)) {
    if (sourceScreen.layout !== mergedScreen.layout) {
      throw new CandidateError(
        'out_of_selection_scope',
        `Candidate modified v1 screen layout outside selected element ${scope.rootNodeId}`,
        '此候选修改了当前选区之外的画板布局，无法进入该选区的 A/B 比较。'
      )
    }
    const rootIndex = sourceScreen.elements.findIndex((el) => el.id === scope.rootNodeId)
    if (rootIndex === -1) {
      throw new CandidateError(
        'missing_selection_root',
        `Selection element ${scope.rootNodeId} does not exist in source screen ${scope.screenId}`,
        '当前选区节点已不存在，无法进行 A/B 比较。'
      )
    }
    if (
      sourceScreen.elements.length !== mergedScreen.elements.length ||
      mergedScreen.elements[rootIndex]?.id !== scope.rootNodeId
    ) {
      throw new CandidateError(
        'out_of_selection_scope',
        `Candidate changed elements outside selected element ${scope.rootNodeId}`,
        '此候选修改了当前选区之外的内容，无法进入该选区的 A/B 比较。'
      )
    }
    for (let i = 0; i < sourceScreen.elements.length; i++) {
      if (i === rootIndex) continue
      if (JSON.stringify(sourceScreen.elements[i]) !== JSON.stringify(mergedScreen.elements[i])) {
        throw new CandidateError(
          'out_of_selection_scope',
          `Candidate modified sibling element ${sourceScreen.elements[i].id} outside ${scope.rootNodeId}`,
          '此候选修改了当前选区之外的内容，无法进入该选区的 A/B 比较。'
        )
      }
    }
    if (JSON.stringify(sourceScreen.elements[rootIndex]) === JSON.stringify(mergedScreen.elements[rootIndex])) {
      throw new CandidateError(
        'unchanged',
        `Candidate makes no net change to selected element ${scope.rootNodeId}`,
        '此候选对当前选区没有产生实际变化，无法进入比较。'
      )
    }
    return
  }

  throw new CandidateError(
    'incompatible_screen',
    'Candidate schema version does not match source screen',
    '候选画板格式与当前设计稿版本不兼容，未修改当前内容。'
  )
}

/**
 * Independently validates a single candidate file against the live saved editor document,
 * optional shared A/B anchor version/SHA-256, and the active selection root scope.
 */
export async function inspectAbCandidateAgainstEditor(
  api: EditorDocumentApi,
  scope: AbSelectionScope,
  candidateBytes: BufferSource,
  expectedAnchor?: Partial<AbReviewAnchor>
): Promise<InspectedAbCandidate> {
  const checked = await inspectCandidateAgainstEditor(api, candidateBytes)
  const baseSha256 = checked.prepared.candidate.baseSha256

  if (expectedAnchor?.documentId !== undefined && checked.prepared.candidate.documentId !== expectedAnchor.documentId) {
    throw new CandidateError(
      'wrong_document',
      `Candidate documentId ${checked.prepared.candidate.documentId} does not match anchor ${expectedAnchor.documentId}`,
      '此候选不属于当前打开的设计稿，未修改当前内容。'
    )
  }
  if (expectedAnchor?.version !== undefined && checked.version !== expectedAnchor.version) {
    throw new CandidateError(
      'stale_version',
      `Editor version ${checked.version} differs from review anchor version ${expectedAnchor.version}`,
      '当前设计稿已发生变化，两份候选必须基于同一份已保存设计稿版本。'
    )
  }
  if (expectedAnchor?.baseSha256 !== undefined && baseSha256 !== expectedAnchor.baseSha256) {
    throw new CandidateError(
      'stale_version',
      `Candidate baseSha256 ${baseSha256} differs from review anchor ${expectedAnchor.baseSha256}`,
      '此候选与另一份候选或当前已保存设计稿版本不一致，无法进入比较。'
    )
  }

  assertCandidateWithinSelectionScope(checked.prepared, scope)

  return {
    prepared: checked.prepared,
    version: checked.version,
    readOnly: checked.readOnly,
    baseSha256
  }
}

/**
 * Commits ONLY the single explicitly chosen candidate through the existing versioned
 * commitCandidate write gate. Never merges A and B and never writes review metadata.
 */
export async function commitAbSelection(
  api: EditorDocumentApi,
  scope: AbSelectionScope,
  chosen: InspectedAbCandidate,
  peer: InspectedAbCandidate
): Promise<CandidateCommitResult> {
  if (
    chosen.version !== peer.version ||
    chosen.baseSha256 !== peer.baseSha256 ||
    chosen.prepared.candidate.documentId !== scope.documentId ||
    peer.prepared.candidate.documentId !== scope.documentId
  ) {
    return {
      status: 'stale',
      userMessage: '两份候选绑定的设计稿版本不一致，已阻止应用。'
    }
  }
  try {
    assertCandidateWithinSelectionScope(chosen.prepared, scope)
  } catch (error) {
    return {
      status: 'rejected',
      code: error instanceof CandidateError ? error.code : 'out_of_selection_scope',
      userMessage: error instanceof CandidateError ? error.userMessage : '所选候选超出当前选区范围，未修改当前内容。'
    }
  }
  return await commitCandidate(api, chosen.prepared, chosen.version)
}
