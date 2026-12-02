import type { EditorDocumentApi } from 'orca/frame'
import {
  assertNoDuplicateJsonKeys,
  DesignDocumentError,
  findNodeInScreen,
  findScreen,
  ID_PATTERN,
  isContainerNode,
  isV2Document,
  isV2Screen,
  parseAndVerifyDesignDocument,
  serializeDesignDocument,
  validateDesignDocument,
  validateDesignNode,
  validateDesignScreen,
  validateDesignScreenV2,
  verifyDesignDocumentImages,
  walkDesignNodes,
  type ContainerDesignNode,
  type DesignDocument,
  type DesignDocumentV2,
  type DesignElement,
  type DesignNode,
  type DesignScreen,
  type DesignScreenV1,
  type DesignScreenV2,
  type ElementColumn,
  type ImageNode,
  type ScreenLayout
} from './document'
import { sha256Hex } from './export'
import {
  createCandidateImageBudget,
  createDocumentImageBudget,
  decodeStrictBase64,
  estimateBase64DecodedBytes,
  MAX_CANDIDATE_BYTES,
  MAX_CANDIDATE_IMAGE_PNG_BYTES,
  MAX_IMAGE_PNG_BYTES,
  PngError,
  verifyEmbeddedPngBase64Async,
  verifyPngBytesAsync,
  type ImageBudget
} from './png'
import { decodeAndVerifyBuffer, encodeDocument, errorCode, type CopyBuffer } from './sync'

export { MAX_CANDIDATE_BYTES, MAX_CANDIDATE_IMAGE_PNG_BYTES }

export const CANDIDATE_SUFFIX = '.odesign-candidate.json'
export const CANDIDATE_SCHEMA_VERSION = 1 as const
export const MAX_SUMMARY_LENGTH = 500
export const MAX_PATCH_OPERATIONS = 20

const SHA256_PATTERN = /^[a-f0-9]{64}$/
const CANDIDATE_ROOT_KEYS = [
  'schemaVersion',
  'documentId',
  'baseSha256',
  'targetScreenId',
  'screen',
  'operations',
  'summary'
] as const

export type CandidateUpdateOp = {
  op: 'update'
  targetId: string
  props: Record<string, unknown>
}

export type CandidateMoveOp = {
  op: 'move'
  targetId: string
  parentId: string
  index?: number
}

export type CandidateInsertOp = {
  op: 'insert'
  parentId: string
  index?: number
  node: DesignNode
}

export type CandidateRemoveOp = {
  op: 'remove'
  targetId: string
}

export type CandidateReplaceOp = {
  op: 'replace'
  targetId: string
  node: DesignNode
}

export type CandidatePatchOperation =
  | CandidateUpdateOp
  | CandidateMoveOp
  | CandidateInsertOp
  | CandidateRemoveOp
  | CandidateReplaceOp

export type DesignCandidateScreen = {
  schemaVersion: typeof CANDIDATE_SCHEMA_VERSION
  documentId: string
  baseSha256: string
  targetScreenId: string
  screen: DesignScreen
  summary?: string
}

export type DesignCandidatePatch = {
  schemaVersion: typeof CANDIDATE_SCHEMA_VERSION
  documentId: string
  baseSha256: string
  targetScreenId: string
  operations: CandidatePatchOperation[]
  summary?: string
}

export type DesignCandidate = DesignCandidateScreen | DesignCandidatePatch

export type PreparedCandidate = {
  candidate: DesignCandidate
  sourceDocument: DesignDocument
  mergedDocument: DesignDocument
  targetScreenName: string
  targetLayout: ScreenLayout
  mode: 'screen' | 'patch'
  affectedNodeIds: string[]
  changeDescriptions: string[]
  summary?: string
}

export type CandidateCommitResult =
  | { status: 'applied'; document: DesignDocument; version: number; targetScreenId: string }
  | { status: 'stale'; outside?: DesignDocument; version?: number; userMessage: string }
  | { status: 'rejected'; code: string; userMessage: string }

export class CandidateError extends Error {
  readonly code: string
  readonly userMessage: string

  constructor(code: string, message: string, userMessage: string) {
    super(message)
    this.name = 'CandidateError'
    this.code = code
    this.userMessage = userMessage
  }
}

export function isPatchCandidate(candidate: DesignCandidate): candidate is DesignCandidatePatch {
  return 'operations' in candidate
}

export function layoutDisplayName(layout: ScreenLayout | undefined): string {
  return layout === 'two-column' ? '左右双栏' : '单栏纵向'
}

export function screenModeDisplayName(screen: DesignScreen | undefined): string {
  if (!screen) return '设计画板'
  if (isV2Screen(screen)) return '高保真画板'
  return layoutDisplayName(screen.layout)
}

export function assertCandidateFileName(name: string): void {
  if (!name.endsWith(CANDIDATE_SUFFIX)) {
    throw new CandidateError(
      'invalid_filename',
      `Candidate file must end with ${CANDIDATE_SUFFIX}`,
      '请选择有效的候选文件，未修改当前内容。'
    )
  }
}

const PROP_LABELS: Record<string, string> = {
  density: '密度',
  padding: '内边距',
  gap: '内部间距',
  surface: '表面层级',
  border: '边框',
  radius: '圆角',
  shadow: '阴影',
  direction: '排布方向',
  align: '对齐方式',
  justify: '主轴分布',
  columns: '列布局',
  size: '尺寸',
  tone: '色调',
  level: '标题层级',
  weight: '字重',
  text: '文案',
  label: '标签',
  value: '数值',
  valueLabel: '进度文字',
  caption: '说明',
  helper: '提示文案',
  placeholder: '占位提示',
  dot: '状态圆点',
  active: '当前选中',
  fullWidth: '撑满宽度',
  alt: '替代文本',
  width: '图片宽度',
  height: '图片高度',
  fit: '适配方式',
  maxHeight: '最大高度',
  pngBase64: 'PNG 截图'
}

const VALUE_LABELS: Record<string, string> = {
  compact: '紧凑',
  comfortable: '舒适',
  spacious: '宽松',
  none: '无',
  xs: '极小',
  sm: '小',
  md: '中',
  lg: '大',
  xl: '超大',
  vertical: '纵向',
  horizontal: '横向',
  primary: '主操作',
  secondary: '次操作',
  outline: '描边',
  ghost: '轻量',
  danger: '警示',
  soft: '柔和',
  solid: '实心',
  surface: '主表面',
  muted: '浅底表面',
  canvas: '画布底色',
  transparent: '透明',
  'accent-soft': '主题浅底',
  subtle: '细线',
  default: '默认',
  strong: '强调',
  accent: '主题色',
  success: '成功',
  warning: '预警',
  info: '信息',
  neutral: '中性',
  contain: '完整显示',
  cover: '裁切填满'
}

const KIND_LABELS: Record<string, string> = {
  stack: '容器',
  grid: '网格区',
  card: '卡片',
  heading: '标题',
  text: '文本',
  button: '按钮',
  'nav-item': '导航项',
  badge: '状态标签',
  metric: '指标',
  progress: '进度条',
  field: '表单项',
  divider: '分隔线',
  avatar: '头像',
  kv: '属性项',
  image: '图片'
}

function formatPropValue(value: unknown): string {
  if (typeof value === 'boolean') return value ? '开启' : '关闭'
  if (typeof value === 'string' && value in VALUE_LABELS) return VALUE_LABELS[value]
  if (value === undefined) return '默认'
  return String(value)
}

function formatPropLabel(key: string, kind: DesignNode['kind']): string {
  if (key === 'variant') {
    if (kind === 'button') return '按钮样式'
    if (kind === 'badge') return '徽标外观'
    return '样式'
  }
  return PROP_LABELS[key] ?? '属性'
}

function humanNodeName(node: DesignNode): string {
  switch (node.kind) {
    case 'heading':
    case 'button':
    case 'nav-item':
    case 'badge':
      return node.text.trim() ? `「${node.text.trim().slice(0, 24)}」` : (KIND_LABELS[node.kind] ?? '元素')
    case 'text':
      return node.text.trim() ? `「${node.text.trim().slice(0, 20)}」` : '文本'
    case 'metric':
    case 'field':
    case 'kv':
      return `「${node.label.slice(0, 24)}」`
    case 'progress':
      return node.label ? `「${node.label.slice(0, 24)}」` : '进度条'
    case 'avatar':
      return `「${(node.label ?? node.initials).slice(0, 24)}」`
    case 'image':
      return node.alt.trim() ? `「${node.alt.trim().slice(0, 24)}」` : '图片'
    case 'divider':
      return '分隔线'
    case 'stack':
    case 'grid':
    case 'card': {
      if (node.label && node.label.trim()) return `「${node.label.trim().slice(0, 28)}」`
      const firstHeading = node.children.find((child) => child.kind === 'heading')
      if (firstHeading && firstHeading.kind === 'heading' && firstHeading.text.trim()) {
        return `「${firstHeading.text.trim().slice(0, 24)}」${KIND_LABELS[node.kind]}`
      }
      return KIND_LABELS[node.kind] ?? '区域'
    }
  }
}

function validatePatchOperation(
  value: unknown,
  label: string,
  imageBudget: ImageBudget
): CandidatePatchOperation {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    throw new CandidateError('invalid_operation', `${label} must be an object`, '候选文件中的局部修改操作格式无效，未修改当前内容。')
  }
  const rec = value as Record<string, unknown>
  const op = rec.op
  if (op === 'update') {
    for (const key of Object.keys(rec)) {
      if (key !== 'op' && key !== 'targetId' && key !== 'props') {
        throw new CandidateError('unknown_field', `${label} has unknown field ${key}`, '候选文件包含不受支持的操作字段，未修改当前内容。')
      }
    }
    if (typeof rec.targetId !== 'string' || !ID_PATTERN.test(rec.targetId)) {
      throw new CandidateError('invalid_operation', `${label}.targetId is invalid`, '候选文件中的修改目标无效，未修改当前内容。')
    }
    if (rec.props === null || typeof rec.props !== 'object' || Array.isArray(rec.props)) {
      throw new CandidateError('invalid_operation', `${label}.props must be an object`, '候选文件中的样式/内容更新无效，未修改当前内容。')
    }
    const props = rec.props as Record<string, unknown>
    const propKeys = Object.keys(props)
    if (propKeys.length === 0) {
      throw new CandidateError('invalid_operation', `${label}.props must not be empty`, '候选文件中的局部更新为空，未修改当前内容。')
    }
    for (const key of propKeys) {
      if (key === 'id' || key === 'kind' || key === 'children') {
        throw new CandidateError('invalid_operation', `${label}.props cannot change ${key}`, '候选文件试图修改受保护的结构字段，未修改当前内容。')
      }
    }
    if (props.pngBase64 !== undefined) {
      if (typeof props.pngBase64 !== 'string') {
        throw new CandidateError('invalid_png_base64', `${label}.props.pngBase64 must be a base64 string`, '候选文件中的图片数据格式无效，未修改当前内容。')
      }
      const estimated = estimateBase64DecodedBytes(props.pngBase64)
      if (estimated <= 0) {
        throw new CandidateError('invalid_png_base64', `${label}.props.pngBase64 is not valid base64`, '候选文件中的图片数据格式无效，未修改当前内容。')
      }
      if (estimated > MAX_IMAGE_PNG_BYTES) {
        throw new CandidateError('image_too_large', `${label}.props.pngBase64 exceeds single image limit`, '候选文件中的单张图片超过大小上限，未修改当前内容。')
      }
      if (imageBudget.count + 1 > imageBudget.maxImages) {
        throw new CandidateError('image_count_exceeded', `${label} exceeds image count limit`, '候选文件中的图片数量超过上限，未修改当前内容。')
      }
      if (imageBudget.totalBytes + estimated > imageBudget.maxTotalBytes) {
        throw new CandidateError('image_budget_exceeded', `${label} exceeds candidate image payload limit`, '候选文件中的图片总大小超过上限，未修改当前内容。')
      }
      imageBudget.count++
      imageBudget.totalBytes += estimated
    }
    return { op: 'update', targetId: rec.targetId, props }
  }
  if (op === 'move') {
    for (const key of Object.keys(rec)) {
      if (key !== 'op' && key !== 'targetId' && key !== 'parentId' && key !== 'index') {
        throw new CandidateError('unknown_field', `${label} has unknown field ${key}`, '候选文件包含不受支持的操作字段，未修改当前内容。')
      }
    }
    if (typeof rec.targetId !== 'string' || !ID_PATTERN.test(rec.targetId)) {
      throw new CandidateError('invalid_operation', `${label}.targetId is invalid`, '候选文件中的移动目标无效，未修改当前内容。')
    }
    if (typeof rec.parentId !== 'string' || !ID_PATTERN.test(rec.parentId)) {
      throw new CandidateError('invalid_operation', `${label}.parentId is invalid`, '候选文件中的目标容器无效，未修改当前内容。')
    }
    let index: number | undefined
    if (rec.index !== undefined) {
      if (typeof rec.index !== 'number' || !Number.isInteger(rec.index) || rec.index < 0) {
        throw new CandidateError('invalid_operation', `${label}.index must be a non-negative integer`, '候选文件中的位置序号无效，未修改当前内容。')
      }
      index = rec.index
    }
    return index === undefined
      ? { op: 'move', targetId: rec.targetId, parentId: rec.parentId }
      : { op: 'move', targetId: rec.targetId, parentId: rec.parentId, index }
  }
  if (op === 'insert') {
    for (const key of Object.keys(rec)) {
      if (key !== 'op' && key !== 'parentId' && key !== 'index' && key !== 'node') {
        throw new CandidateError('unknown_field', `${label} has unknown field ${key}`, '候选文件包含不受支持的操作字段，未修改当前内容。')
      }
    }
    if (typeof rec.parentId !== 'string' || !ID_PATTERN.test(rec.parentId)) {
      throw new CandidateError('invalid_operation', `${label}.parentId is invalid`, '候选文件中的插入容器无效，未修改当前内容。')
    }
    let index: number | undefined
    if (rec.index !== undefined) {
      if (typeof rec.index !== 'number' || !Number.isInteger(rec.index) || rec.index < 0) {
        throw new CandidateError('invalid_operation', `${label}.index must be a non-negative integer`, '候选文件中的位置序号无效，未修改当前内容。')
      }
      index = rec.index
    }
    let node: DesignNode
    try {
      node = validateDesignNode(rec.node, `${label}.node`, new Set<string>(), {
        depth: 0,
        count: 0,
        imageBudget
      })
    } catch (error) {
      throw new CandidateError(
        error instanceof DesignDocumentError ? error.code : 'invalid_node',
        error instanceof Error ? error.message : 'invalid node',
        '候选文件中新增的组件不受支持或格式无效，未修改当前内容。'
      )
    }
    return index === undefined
      ? { op: 'insert', parentId: rec.parentId, node }
      : { op: 'insert', parentId: rec.parentId, index, node }
  }
  if (op === 'remove') {
    for (const key of Object.keys(rec)) {
      if (key !== 'op' && key !== 'targetId') {
        throw new CandidateError('unknown_field', `${label} has unknown field ${key}`, '候选文件包含不受支持的操作字段，未修改当前内容。')
      }
    }
    if (typeof rec.targetId !== 'string' || !ID_PATTERN.test(rec.targetId)) {
      throw new CandidateError('invalid_operation', `${label}.targetId is invalid`, '候选文件中的移除目标无效，未修改当前内容。')
    }
    return { op: 'remove', targetId: rec.targetId }
  }
  if (op === 'replace') {
    for (const key of Object.keys(rec)) {
      if (key !== 'op' && key !== 'targetId' && key !== 'node') {
        throw new CandidateError('unknown_field', `${label} has unknown field ${key}`, '候选文件包含不受支持的操作字段，未修改当前内容。')
      }
    }
    if (typeof rec.targetId !== 'string' || !ID_PATTERN.test(rec.targetId)) {
      throw new CandidateError('invalid_operation', `${label}.targetId is invalid`, '候选文件中的替换目标无效，未修改当前内容。')
    }
    let node: DesignNode
    try {
      node = validateDesignNode(rec.node, `${label}.node`, new Set<string>(), {
        depth: 0,
        count: 0,
        imageBudget
      })
    } catch (error) {
      throw new CandidateError(
        error instanceof DesignDocumentError ? error.code : 'invalid_node',
        error instanceof Error ? error.message : 'invalid node',
        '候选文件中替换的组件不受支持或格式无效，未修改当前内容。'
      )
    }
    return { op: 'replace', targetId: rec.targetId, node }
  }
  throw new CandidateError('invalid_operation', `${label}.op is not supported`, '候选文件包含不受支持的修改操作，未修改当前内容。')
}

export function parseCandidateBytes(bytes: BufferSource): DesignCandidate {
  if (bytes.byteLength > MAX_CANDIDATE_BYTES) {
    throw new CandidateError(
      'too_large',
      `Candidate exceeds ${MAX_CANDIDATE_BYTES} bytes`,
      '候选文件过大，未修改当前内容。'
    )
  }
  let text: string
  let parsed: unknown
  try {
    text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes)
    parsed = JSON.parse(text) as unknown
  } catch {
    throw new CandidateError(
      'invalid_json',
      'Candidate is not valid UTF-8 JSON',
      '候选文件格式无效，未修改当前内容。'
    )
  }
  try {
    assertNoDuplicateJsonKeys(text)
  } catch (error) {
    throw new CandidateError(
      'duplicate_key',
      error instanceof Error ? error.message : 'Candidate contains duplicate keys',
      '候选文件格式无效，未修改当前内容。'
    )
  }
  if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new CandidateError(
      'invalid_candidate',
      'Candidate root must be an object',
      '候选文件格式无效，未修改当前内容。'
    )
  }
  const root = parsed as Record<string, unknown>
  for (const key of Object.keys(root)) {
    if (!(CANDIDATE_ROOT_KEYS as readonly string[]).includes(key)) {
      throw new CandidateError(
        'unknown_field',
        `Candidate has unknown field ${key}`,
        '候选文件包含不受支持的内容，未修改当前内容。'
      )
    }
  }
  if (root.schemaVersion !== CANDIDATE_SCHEMA_VERSION) {
    throw new CandidateError(
      'unsupported_version',
      `Candidate schemaVersion must be ${CANDIDATE_SCHEMA_VERSION}`,
      '候选文件版本不受支持，未修改当前内容。'
    )
  }
  if (typeof root.documentId !== 'string' || !ID_PATTERN.test(root.documentId)) {
    throw new CandidateError(
      'invalid_document_id',
      'Candidate documentId is invalid',
      '候选文件格式无效，未修改当前内容。'
    )
  }
  if (typeof root.baseSha256 !== 'string' || !SHA256_PATTERN.test(root.baseSha256)) {
    throw new CandidateError(
      'invalid_base_sha256',
      'Candidate baseSha256 must be a 64-char lowercase hex SHA-256',
      '候选文件缺少有效的版本绑定，未修改当前内容。'
    )
  }
  if (typeof root.targetScreenId !== 'string' || !ID_PATTERN.test(root.targetScreenId)) {
    throw new CandidateError(
      'invalid_target_screen_id',
      'Candidate targetScreenId is invalid',
      '候选文件格式无效，未修改当前内容。'
    )
  }
  let summary: string | undefined
  if (root.summary !== undefined) {
    if (typeof root.summary !== 'string' || root.summary.trim().length === 0 || root.summary.length > MAX_SUMMARY_LENGTH) {
      throw new CandidateError(
        'invalid_summary',
        `Candidate summary must be non-empty plain text up to ${MAX_SUMMARY_LENGTH} chars`,
        '候选文件说明格式无效，未修改当前内容。'
      )
    }
    summary = root.summary.trim()
  }

  const hasScreen = root.screen !== undefined
  const hasOperations = root.operations !== undefined
  if (hasScreen === hasOperations) {
    throw new CandidateError(
      'invalid_candidate',
      'Candidate must provide either screen or operations (not both)',
      '候选文件格式无效，未修改当前内容。'
    )
  }

  const candidateImageBudget = createCandidateImageBudget()
  if (hasOperations) {
    if (!Array.isArray(root.operations) || root.operations.length === 0 || root.operations.length > MAX_PATCH_OPERATIONS) {
      throw new CandidateError(
        'invalid_operations',
        `Candidate operations must be a non-empty array of at most ${MAX_PATCH_OPERATIONS} items`,
        '候选文件中的局部修改操作为空或数量超限，未修改当前内容。'
      )
    }
    const operations = root.operations.map((opValue, idx) =>
      validatePatchOperation(opValue, `operations[${idx}]`, candidateImageBudget)
    )
    const candidate: DesignCandidatePatch = {
      schemaVersion: CANDIDATE_SCHEMA_VERSION,
      documentId: root.documentId,
      baseSha256: root.baseSha256,
      targetScreenId: root.targetScreenId,
      operations
    }
    if (summary !== undefined) candidate.summary = summary
    return candidate
  }

  let screen: DesignScreen
  try {
    const screenRec = root.screen as Record<string, unknown> | null
    if (screenRec && typeof screenRec === 'object' && 'root' in screenRec) {
      screen = validateDesignScreenV2(
        root.screen,
        'screen',
        new Set<string>(),
        new Set<string>(),
        candidateImageBudget
      )
    } else {
      screen = validateDesignScreen(root.screen, 'screen', new Set<string>(), new Set<string>())
    }
  } catch (error) {
    const detail = error instanceof Error ? error.message : 'invalid screen'
    throw new CandidateError(
      error instanceof DesignDocumentError ? error.code : 'invalid_screen',
      detail,
      '候选文件中的画板结构或布局不受支持，未修改当前内容。'
    )
  }
  if (screen.id !== root.targetScreenId) {
    throw new CandidateError(
      'target_screen_mismatch',
      `Candidate screen.id ${screen.id} does not match targetScreenId ${root.targetScreenId}`,
      '候选文件指向的目标画板不一致，未修改当前内容。'
    )
  }
  const candidate: DesignCandidateScreen = {
    schemaVersion: CANDIDATE_SCHEMA_VERSION,
    documentId: root.documentId,
    baseSha256: root.baseSha256,
    targetScreenId: root.targetScreenId,
    screen
  }
  if (summary !== undefined) candidate.summary = summary
  return candidate
}

function cloneNode(node: DesignNode): DesignNode {
  if (isContainerNode(node)) {
    return { ...node, children: node.children.map(cloneNode) }
  }
  return { ...node }
}

function containsNodeId(root: DesignNode, targetId: string): boolean {
  if (root.id === targetId) return true
  if (isContainerNode(root)) {
    return root.children.some((child) => containsNodeId(child, targetId))
  }
  return false
}

export function applyPatchOperationsToScreen(
  screen: DesignScreenV2,
  operations: readonly CandidatePatchOperation[]
): { screen: DesignScreenV2; affectedNodeIds: string[]; changeDescriptions: string[] } {
  const working: DesignScreenV2 = {
    id: screen.id,
    name: screen.name,
    root: cloneNode(screen.root) as ContainerDesignNode
  }
  const affected = new Set<string>()
  const descriptions: string[] = []

  for (const [opIndex, op] of operations.entries()) {
    const opLabel = `operations[${opIndex}]`
    if (op.op === 'update') {
      const found = findNodeInScreen(working, op.targetId)
      if (!found) {
        throw new CandidateError(
          'missing_target',
          `${opLabel} target ${op.targetId} does not exist in screen ${screen.id}`,
          '此候选指向的局部组件在当前画板中不存在，未修改当前内容。'
        )
      }
      const before = found.node
      const mergedRaw: Record<string, unknown> = { ...before, ...op.props }
      let validated: DesignNode
      try {
        validated = validateDesignNode(mergedRaw, `${opLabel}.props`, new Set<string>(), {
          depth: 0,
          count: 0,
          imageBudget: createDocumentImageBudget()
        })
      } catch (error) {
        throw new CandidateError(
          error instanceof DesignDocumentError ? error.code : 'invalid_operation',
          error instanceof Error ? error.message : 'invalid update props',
          '候选文件中的局部样式或内容属性不受支持，未修改当前内容。'
        )
      }
      if (found.parent === null) {
        working.root = validated as ContainerDesignNode
      } else {
        found.parent.children[found.index] = validated
      }
      affected.add(op.targetId)

      const beforeRec = before as Record<string, unknown>
      const afterRec = validated as Record<string, unknown>
      const propSummaries: string[] = []
      for (const key of Object.keys(op.props)) {
        if (beforeRec[key] === afterRec[key]) continue
        const label = formatPropLabel(key, validated.kind)
        if (key === 'text') {
          propSummaries.push('更新文案')
        } else if (key === 'pngBase64') {
          propSummaries.push('替换本地 PNG 截图')
        } else {
          propSummaries.push(`${label} ${formatPropValue(beforeRec[key])} → ${formatPropValue(afterRec[key])}`)
        }
      }
      const targetName = humanNodeName(validated)
      descriptions.push(
        propSummaries.length > 0
          ? `调整${targetName}：${propSummaries.join('，')}`
          : `调整${targetName}样式`
      )
      continue
    }

    if (op.op === 'move') {
      const targetFound = findNodeInScreen(working, op.targetId)
      if (!targetFound) {
        throw new CandidateError(
          'missing_target',
          `${opLabel} target ${op.targetId} does not exist in screen ${screen.id}`,
          '此候选要移动的组件在当前画板中不存在，未修改当前内容。'
        )
      }
      if (targetFound.parent === null) {
        throw new CandidateError(
          'invalid_move',
          `${opLabel} cannot move screen root ${op.targetId}`,
          '不能移动画板根容器，未修改当前内容。'
        )
      }
      const destFound = findNodeInScreen(working, op.parentId)
      if (!destFound || !isContainerNode(destFound.node)) {
        throw new CandidateError(
          'missing_target',
          `${opLabel} destination container ${op.parentId} does not exist in screen ${screen.id}`,
          '此候选指向的目标容器在当前画板中不存在，未修改当前内容。'
        )
      }
      if (containsNodeId(targetFound.node, op.parentId)) {
        throw new CandidateError(
          'cyclic_move',
          `${opLabel} cannot move ${op.targetId} inside itself or its descendant ${op.parentId}`,
          '不能把组件移入自身内部，未修改当前内容。'
        )
      }
      const [moved] = targetFound.parent.children.splice(targetFound.index, 1)
      const destChildren = destFound.node.children
      const insertAt = op.index === undefined ? destChildren.length : op.index
      if (insertAt < 0 || insertAt > destChildren.length) {
        throw new CandidateError(
          'invalid_index',
          `${opLabel} index ${insertAt} out of range (0..${destChildren.length})`,
          '候选文件中的移动位置超出范围，未修改当前内容。'
        )
      }
      destChildren.splice(insertAt, 0, moved)
      affected.add(moved.id)
      affected.add(destFound.node.id)
      descriptions.push(`将${KIND_LABELS[moved.kind] ?? '组件'}${humanNodeName(moved)}移至${humanNodeName(destFound.node)}`)
      continue
    }

    if (op.op === 'insert') {
      const destFound = findNodeInScreen(working, op.parentId)
      if (!destFound || !isContainerNode(destFound.node)) {
        throw new CandidateError(
          'missing_target',
          `${opLabel} destination container ${op.parentId} does not exist in screen ${screen.id}`,
          '此候选指向的插入容器在当前画板中不存在，未修改当前内容。'
        )
      }
      const destChildren = destFound.node.children
      const insertAt = op.index === undefined ? destChildren.length : op.index
      if (insertAt < 0 || insertAt > destChildren.length) {
        throw new CandidateError(
          'invalid_index',
          `${opLabel} index ${insertAt} out of range (0..${destChildren.length})`,
          '候选文件中的插入位置超出范围，未修改当前内容。'
        )
      }
      const cloned = cloneNode(op.node)
      destChildren.splice(insertAt, 0, cloned)
      affected.add(cloned.id)
      descriptions.push(`在${humanNodeName(destFound.node)}中新增${KIND_LABELS[cloned.kind] ?? '组件'}${humanNodeName(cloned)}`)
      continue
    }

    if (op.op === 'remove') {
      const found = findNodeInScreen(working, op.targetId)
      if (!found) {
        throw new CandidateError(
          'missing_target',
          `${opLabel} target ${op.targetId} does not exist in screen ${screen.id}`,
          '此候选要移除的组件在当前画板中不存在，未修改当前内容。'
        )
      }
      if (found.parent === null) {
        throw new CandidateError(
          'invalid_remove',
          `${opLabel} cannot remove screen root ${op.targetId}`,
          '不能移除画板根容器，未修改当前内容。'
        )
      }
      found.parent.children.splice(found.index, 1)
      affected.add(found.parent.id)
      const removedLabel = found.node.kind === 'divider'
        ? '分隔线'
        : `${KIND_LABELS[found.node.kind] ?? '组件'}${humanNodeName(found.node)}`
      descriptions.push(`从${humanNodeName(found.parent)}移除${removedLabel}`)
      continue
    }

    if (op.op === 'replace') {
      const found = findNodeInScreen(working, op.targetId)
      if (!found) {
        throw new CandidateError(
          'missing_target',
          `${opLabel} target ${op.targetId} does not exist in screen ${screen.id}`,
          '此候选要替换的局部组件在当前画板中不存在，未修改当前内容。'
        )
      }
      const replacement = cloneNode(op.node)
      if (found.parent === null) {
        if (!isContainerNode(replacement)) {
          throw new CandidateError(
            'invalid_replace',
            `${opLabel} screen root must remain a container`,
            '画板根元素必须是容器组件，未修改当前内容。'
          )
        }
        working.root = replacement
      } else {
        found.parent.children[found.index] = replacement
      }
      affected.add(replacement.id)
      descriptions.push(`更新${humanNodeName(found.node)}局部结构`)
    }
  }

  return {
    screen: working,
    affectedNodeIds: [...affected],
    changeDescriptions: descriptions
  }
}

export function applyLayoutToScreen(
  source: DesignDocument,
  screenId: string,
  layout: ScreenLayout,
  columns?: { left: readonly string[]; right: readonly string[] }
): DesignScreenV1 {
  const screen = findScreen(source, screenId)
  if (!screen) {
    throw new CandidateError(
      'missing_screen',
      `Screen ${screenId} does not exist in source document`,
      '候选指向的画板在当前设计稿中不存在，未修改当前内容。'
    )
  }
  if (isV2Screen(screen)) {
    throw new CandidateError(
      'unsupported_layout_helper',
      '--layout helper is only for schemaVersion 1 screens; use localized operations JSON for schemaVersion 2',
      '高保真设计稿请使用局部候选操作或画板 JSON。'
    )
  }
  if (layout === 'stack') {
    const elements: DesignElement[] = screen.elements.map((element) => {
      const next: DesignElement = { id: element.id, kind: element.kind, text: element.text }
      if (element.targetScreenId !== undefined) next.targetScreenId = element.targetScreenId
      return next
    })
    return { id: screen.id, name: screen.name, elements }
  }
  if (!columns || columns.left.length === 0 || columns.right.length === 0) {
    throw new CandidateError(
      'invalid_layout',
      'two-column layout requires non-empty left and right element lists',
      '左右双栏布局需要左右两栏各有至少一个元素。'
    )
  }
  const assignment = new Map<string, ElementColumn>()
  const addColumn = (ids: readonly string[], column: ElementColumn) => {
    for (const id of ids) {
      if (assignment.has(id)) {
        throw new CandidateError(
          'duplicate_column_assignment',
          `Element ${id} is assigned more than once`,
          '左右分栏中存在重复元素。'
        )
      }
      assignment.set(id, column)
    }
  }
  addColumn(columns.left, 'left')
  addColumn(columns.right, 'right')

  const screenElementIds = new Set(screen.elements.map((el) => el.id))
  for (const id of assignment.keys()) {
    if (!screenElementIds.has(id)) {
      throw new CandidateError(
        'unknown_element',
        `Element ${id} does not belong to screen ${screenId}`,
        '分栏配置包含不属于目标画板的元素。'
      )
    }
  }
  for (const element of screen.elements) {
    if (!assignment.has(element.id)) {
      throw new CandidateError(
        'unassigned_element',
        `Element ${element.id} is missing a left/right column assignment`,
        '目标画板有元素未分配到左栏或右栏。'
      )
    }
  }

  // Keep original element order so diff tools report only layout/column changes.
  const elements: DesignElement[] = screen.elements.map((element) => {
    const next: DesignElement = {
      id: element.id,
      kind: element.kind,
      text: element.text,
      column: assignment.get(element.id)!
    }
    if (element.targetScreenId !== undefined) next.targetScreenId = element.targetScreenId
    return next
  })
  return { id: screen.id, name: screen.name, layout: 'two-column', elements }
}

export function prepareCandidateFromParsed(
  sourceDocument: DesignDocument,
  sourceSha256: string,
  candidate: DesignCandidate
): PreparedCandidate {
  if (candidate.documentId !== sourceDocument.documentId) {
    throw new CandidateError(
      'wrong_document',
      `Candidate documentId ${candidate.documentId} does not match ${sourceDocument.documentId}`,
      '此候选不属于当前打开的设计稿，未修改当前内容。'
    )
  }
  if (candidate.baseSha256 !== sourceSha256) {
    throw new CandidateError(
      'stale_version',
      `Candidate baseSha256 ${candidate.baseSha256} does not match current document bytes ${sourceSha256}`,
      '当前设计稿或编辑缓冲已变化，不是生成此候选时的版本，已阻止覆盖。'
    )
  }
  const targetIndex = sourceDocument.screens.findIndex((screen) => screen.id === candidate.targetScreenId)
  if (targetIndex === -1) {
    throw new CandidateError(
      'missing_screen',
      `Target screen ${candidate.targetScreenId} does not exist`,
      '此候选指向的画板在当前设计稿中不存在，未修改当前内容。'
    )
  }

  let nextScreen: DesignScreen
  let mode: 'screen' | 'patch'
  let affectedNodeIds: string[] = []
  let changeDescriptions: string[] = []

  if (isPatchCandidate(candidate)) {
    mode = 'patch'
    const currentScreen = sourceDocument.screens[targetIndex]
    if (!isV2Document(sourceDocument) || !isV2Screen(currentScreen)) {
      throw new CandidateError(
        'incompatible_patch',
        'Localized node patch operations require a schemaVersion 2 document',
        '局部节点候选仅适用于高保真结构化设计稿，未修改当前内容。'
      )
    }
    const patched = applyPatchOperationsToScreen(currentScreen, candidate.operations)
    nextScreen = patched.screen
    affectedNodeIds = patched.affectedNodeIds
    changeDescriptions = patched.changeDescriptions
  } else {
    mode = 'screen'
    const currentScreen = sourceDocument.screens[targetIndex]
    if (isV2Screen(currentScreen) !== isV2Screen(candidate.screen)) {
      throw new CandidateError(
        'incompatible_screen',
        'Candidate screen format does not match the document schemaVersion',
        '候选画板格式与当前设计稿版本不兼容，未修改当前内容。'
      )
    }
    nextScreen = candidate.screen
    if (!isV2Screen(currentScreen) && !isV2Screen(candidate.screen)) {
      const beforeLayout = layoutDisplayName(currentScreen.layout)
      const afterLayout = layoutDisplayName(candidate.screen.layout)
      if (beforeLayout !== afterLayout) {
        changeDescriptions = [`调整「${candidate.screen.name}」布局：${beforeLayout} → ${afterLayout}`]
      } else {
        changeDescriptions = [`更新「${candidate.screen.name}」画板结构`]
      }
    } else if (isV2Screen(currentScreen) && isV2Screen(candidate.screen)) {
      // Compute changed node IDs so screen candidates on v2 also get subtle highlight cues.
      const beforeJsonById = new Map<string, string>()
      walkDesignNodes(currentScreen.root, (n) => beforeJsonById.set(n.id, JSON.stringify(n)))
      walkDesignNodes(candidate.screen.root, (n) => {
        if (beforeJsonById.get(n.id) !== JSON.stringify(n)) {
          affectedNodeIds.push(n.id)
        }
      })
      changeDescriptions = [`更新「${candidate.screen.name}」画板视觉结构`]
    }
  }

  let mergedDocument: DesignDocument
  try {
    if (isV2Document(sourceDocument)) {
      const nextScreens = sourceDocument.screens.map((screen, index) =>
        index === targetIndex ? (nextScreen as DesignScreenV2) : screen
      )
      mergedDocument = validateDesignDocument({
        schemaVersion: sourceDocument.schemaVersion,
        documentId: sourceDocument.documentId,
        name: sourceDocument.name,
        entryScreenId: sourceDocument.entryScreenId,
        tokens: sourceDocument.tokens,
        screens: nextScreens
      } satisfies DesignDocumentV2)
    } else {
      const nextScreens = sourceDocument.screens.map((screen, index) =>
        index === targetIndex ? (nextScreen as DesignScreenV1) : screen
      )
      mergedDocument = validateDesignDocument({
        schemaVersion: sourceDocument.schemaVersion,
        documentId: sourceDocument.documentId,
        name: sourceDocument.name,
        entryScreenId: sourceDocument.entryScreenId,
        screens: nextScreens
      })
    }
  } catch (error) {
    throw new CandidateError(
      error instanceof DesignDocumentError ? error.code : 'invalid_merge',
      error instanceof Error ? error.message : 'Merged document is invalid',
      '应用此候选会导致画板元素冲突或跳转失效，未修改当前内容。'
    )
  }

  let serializedMerged: string
  try {
    serializedMerged = serializeDesignDocument(mergedDocument)
  } catch (error) {
    throw new CandidateError(
      error instanceof DesignDocumentError ? error.code : 'too_large',
      error instanceof Error ? error.message : 'Merged document exceeds limit',
      '应用此候选后设计稿超过大小上限，未修改当前内容。'
    )
  }
  if (serializedMerged === serializeDesignDocument(sourceDocument)) {
    throw new CandidateError(
      'unchanged',
      'Candidate produces no change against the current document',
      '此候选与当前画板没有变化，无需应用。'
    )
  }

  return {
    candidate,
    sourceDocument,
    mergedDocument,
    targetScreenName: nextScreen.name,
    targetLayout: isV2Screen(nextScreen) ? 'stack' : (nextScreen.layout ?? 'stack'),
    mode,
    affectedNodeIds,
    changeDescriptions,
    summary: candidate.summary
  }
}

export function prepareCandidatePreview(
  sourceDocument: DesignDocument,
  sourceSha256: string,
  candidateBytes: BufferSource
): PreparedCandidate {
  const candidate = parseCandidateBytes(candidateBytes)
  return prepareCandidateFromParsed(sourceDocument, sourceSha256, candidate)
}

function wrapCandidatePngError(error: unknown): CandidateError {
  if (error instanceof CandidateError) return error
  const code =
    error instanceof PngError || error instanceof DesignDocumentError ? error.code : 'invalid_png_pixel_stream'
  const detail = error instanceof Error ? error.message : 'invalid embedded PNG'
  return new CandidateError(
    code,
    detail,
    '候选文件中的嵌入 PNG 像素流损坏、格式不受支持或尺寸不匹配，未修改当前内容。'
  )
}

export async function verifyCandidateImages(candidate: DesignCandidate): Promise<void> {
  const budget = createCandidateImageBudget()
  const verifyNodeImages = async (root: DesignNode, labelPrefix: string) => {
    const images: ImageNode[] = []
    walkDesignNodes(root, (node) => {
      if (node.kind === 'image') images.push(node)
    })
    for (const node of images) {
      await verifyEmbeddedPngBase64Async(
        node.pngBase64,
        { width: node.width, height: node.height },
        budget,
        `${labelPrefix} image ${node.id}`
      )
    }
  }

  try {
    if (!isPatchCandidate(candidate)) {
      if (isV2Screen(candidate.screen)) {
        await verifyNodeImages(candidate.screen.root, `screen ${candidate.screen.id}`)
      }
      return
    }
    for (const [idx, op] of candidate.operations.entries()) {
      const label = `operations[${idx}]`
      if (op.op === 'insert' || op.op === 'replace') {
        await verifyNodeImages(op.node, `${label}.node`)
      } else if (op.op === 'update' && typeof op.props.pngBase64 === 'string') {
        if (budget.count + 1 > budget.maxImages) {
          throw new PngError(
            'image_count_exceeded',
            `${label} exceeds maximum ${budget.maxImages} embedded images`
          )
        }
        const bytes = decodeStrictBase64(op.props.pngBase64, MAX_IMAGE_PNG_BYTES, `${label}.props.pngBase64`)
        if (budget.totalBytes + bytes.byteLength > budget.maxTotalBytes) {
          throw new PngError(
            'image_budget_exceeded',
            `${label} exceeds candidate embedded PNG budget (${budget.maxTotalBytes} bytes)`
          )
        }
        const info = await verifyPngBytesAsync(bytes, {
          maxBytes: MAX_IMAGE_PNG_BYTES,
          label: `${label}.props.pngBase64`
        })
        if (typeof op.props.width === 'number' && op.props.width !== info.width) {
          throw new PngError(
            'png_dimensions_mismatch',
            `${label}.props.width (${op.props.width}) does not match actual PNG width ${info.width}`
          )
        }
        if (typeof op.props.height === 'number' && op.props.height !== info.height) {
          throw new PngError(
            'png_dimensions_mismatch',
            `${label}.props.height (${op.props.height}) does not match actual PNG height ${info.height}`
          )
        }
        budget.count++
        budget.totalBytes += info.byteLength
      }
    }
  } catch (error) {
    throw wrapCandidatePngError(error)
  }
}

export async function parseAndVerifyCandidateBytes(bytes: BufferSource): Promise<DesignCandidate> {
  const candidate = parseCandidateBytes(bytes)
  await verifyCandidateImages(candidate)
  return candidate
}

export async function prepareAndVerifyCandidatePreview(
  sourceDocument: DesignDocument,
  sourceSha256: string,
  candidateBytes: BufferSource
): Promise<PreparedCandidate> {
  const candidate = await parseAndVerifyCandidateBytes(candidateBytes)
  const prepared = prepareCandidateFromParsed(sourceDocument, sourceSha256, candidate)
  try {
    await verifyDesignDocumentImages(prepared.mergedDocument)
  } catch (error) {
    throw wrapCandidatePngError(error)
  }
  return prepared
}

export async function buildCandidateFile(
  sourceBytes: BufferSource,
  screen: DesignScreen,
  summary?: string
): Promise<{ candidate: DesignCandidate; mergedDocument: DesignDocument; json: string }> {
  const sourceText = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(sourceBytes)
  let sourceDocument: DesignDocument
  try {
    sourceDocument = await parseAndVerifyDesignDocument(sourceText)
  } catch (error) {
    throw new CandidateError(
      'invalid_source',
      error instanceof Error ? error.message : 'Source .odesign is invalid',
      '源设计稿无效，无法生成候选。'
    )
  }
  const baseSha256 = await sha256Hex(sourceBytes)
  const rawCandidate: Record<string, unknown> = {
    schemaVersion: CANDIDATE_SCHEMA_VERSION,
    documentId: sourceDocument.documentId,
    baseSha256,
    targetScreenId: screen.id,
    screen
  }
  if (summary !== undefined) {
    rawCandidate.summary = summary
  }
  const json = `${JSON.stringify(rawCandidate, null, 2)}\n`
  const encoded = new TextEncoder().encode(json)
  const prepared = await prepareAndVerifyCandidatePreview(sourceDocument, baseSha256, encoded)
  return { candidate: prepared.candidate, mergedDocument: prepared.mergedDocument, json }
}

export async function buildPatchCandidateFile(
  sourceBytes: BufferSource,
  targetScreenId: string,
  operations: readonly CandidatePatchOperation[],
  summary?: string
): Promise<{
  candidate: DesignCandidatePatch
  mergedDocument: DesignDocument
  affectedNodeIds: string[]
  changeDescriptions: string[]
  json: string
}> {
  const sourceText = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(sourceBytes)
  let sourceDocument: DesignDocument
  try {
    sourceDocument = await parseAndVerifyDesignDocument(sourceText)
  } catch (error) {
    throw new CandidateError(
      'invalid_source',
      error instanceof Error ? error.message : 'Source .odesign is invalid',
      '源设计稿无效，无法生成候选。'
    )
  }
  const baseSha256 = await sha256Hex(sourceBytes)
  const rawCandidate: Record<string, unknown> = {
    schemaVersion: CANDIDATE_SCHEMA_VERSION,
    documentId: sourceDocument.documentId,
    baseSha256,
    targetScreenId,
    operations
  }
  if (summary !== undefined) {
    rawCandidate.summary = summary
  }
  const json = `${JSON.stringify(rawCandidate, null, 2)}\n`
  const encoded = new TextEncoder().encode(json)
  const prepared = await prepareAndVerifyCandidatePreview(sourceDocument, baseSha256, encoded)
  return {
    candidate: prepared.candidate as DesignCandidatePatch,
    mergedDocument: prepared.mergedDocument,
    affectedNodeIds: prepared.affectedNodeIds,
    changeDescriptions: prepared.changeDescriptions,
    json
  }
}

export async function hashEditorBuffer(buffer: CopyBuffer, rawText: string): Promise<string> {
  void buffer
  return await sha256Hex(new TextEncoder().encode(rawText))
}

export async function inspectCandidateAgainstEditor(
  api: EditorDocumentApi,
  candidateBytes: BufferSource
): Promise<{ prepared: PreparedCandidate; version: number; readOnly: boolean }> {
  const raw = await api.get()
  const buffer = await decodeAndVerifyBuffer(raw)
  if (raw.content.kind !== 'text') {
    throw new CandidateError('unsupported_content', 'Document is not text', '当前设计稿格式不受支持，未修改当前内容。')
  }
  let currentSha256: string
  try {
    currentSha256 = await hashEditorBuffer(buffer, raw.content.text)
  } catch {
    throw new CandidateError(
      'crypto_unavailable',
      'Web Crypto SHA-256 is unavailable',
      '当前环境无法校验版本指纹，为安全起见已拒绝载入候选。'
    )
  }
  const prepared = await prepareAndVerifyCandidatePreview(buffer.document, currentSha256, candidateBytes)
  return { prepared, version: buffer.version, readOnly: buffer.readOnly }
}

export async function commitCandidate(
  api: EditorDocumentApi,
  prepared: PreparedCandidate,
  expectedVersion: number
): Promise<CandidateCommitResult> {
  let raw: Awaited<ReturnType<EditorDocumentApi['get']>>
  let current: CopyBuffer
  try {
    raw = await api.get()
    current = await decodeAndVerifyBuffer(raw)
  } catch (error) {
    return {
      status: 'rejected',
      code: errorCode(error) ?? 'read_failed',
      userMessage: '读取当前设计稿失败，未修改当前内容。'
    }
  }
  if (current.readOnly) {
    return {
      status: 'rejected',
      code: 'not_permitted',
      userMessage: '当前文档为只读，无法应用候选。'
    }
  }
  if (current.version !== expectedVersion) {
    return {
      status: 'stale',
      outside: current.document,
      version: current.version,
      userMessage: '当前设计稿已发生外部更新，不是生成此候选时的版本，已取消应用。'
    }
  }
  if (raw.content.kind !== 'text') {
    return {
      status: 'rejected',
      code: 'unsupported_content',
      userMessage: '当前设计稿格式不受支持，未修改当前内容。'
    }
  }
  let currentSha256: string
  try {
    currentSha256 = await hashEditorBuffer(current, raw.content.text)
  } catch {
    return {
      status: 'rejected',
      code: 'crypto_unavailable',
      userMessage: '当前环境无法校验版本指纹，未修改当前内容。'
    }
  }
  let rechecked: PreparedCandidate
  try {
    rechecked = prepareCandidateFromParsed(current.document, currentSha256, prepared.candidate)
  } catch (error) {
    if (error instanceof CandidateError) {
      return {
        status: 'stale',
        outside: current.document,
        version: current.version,
        userMessage: error.userMessage
      }
    }
    return {
      status: 'stale',
      outside: current.document,
      version: current.version,
      userMessage: '当前设计稿或编辑缓冲已变化，不是生成此候选时的版本，已阻止覆盖。'
    }
  }
  try {
    await verifyDesignDocumentImages(rechecked.mergedDocument)
  } catch (error) {
    const wrapped = wrapCandidatePngError(error)
    return {
      status: 'rejected',
      code: wrapped.code,
      userMessage: wrapped.userMessage
    }
  }

  try {
    await api.applyEdit({ baseVersion: current.version, content: encodeDocument(rechecked.mergedDocument) })
    return {
      status: 'applied',
      document: rechecked.mergedDocument,
      version: current.version,
      targetScreenId: prepared.candidate.targetScreenId
    }
  } catch (error) {
    const code = errorCode(error) ?? 'action_failed'
    if (code === 'conflict') {
      try {
        const outside = await decodeAndVerifyBuffer(await api.get())
        return {
          status: 'stale',
          outside: outside.document,
          version: outside.version,
          userMessage: '应用被拒绝：设计稿已发生外部更新，未覆盖当前内容。'
        }
      } catch {
        return {
          status: 'stale',
          userMessage: '应用被拒绝：设计稿已发生外部更新，未覆盖当前内容。'
        }
      }
    }
    return {
      status: 'rejected',
      code,
      userMessage: code === 'not_permitted'
        ? '宿主拒绝写入（例如文档为只读），未修改当前内容。'
        : code === 'too_large'
          ? '设计稿体积超出宿主限制，未修改当前内容。'
          : '写入被宿主拒绝，未修改当前内容。'
    }
  }
}
