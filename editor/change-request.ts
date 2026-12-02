import {
  assertNoDuplicateJsonKeys,
  describeSelectionTarget,
  ELEMENT_KINDS,
  findElement,
  findNode,
  findScreen,
  ID_PATTERN,
  NODE_KINDS,
  type ContainerDesignNode,
  type DesignDocument,
  type DesignNode,
  type DesignScreen,
  type FlatDesignItem
} from './document'
import type { FilesSaveAs } from './import'

export const CHANGE_REQUEST_SUFFIX = '.odesign-request.json'
export const CHANGE_REQUEST_SCHEMA_VERSION = 1 as const
export const MAX_CHANGE_REQUEST_BYTES = 32 * 1024
export const MAX_CHANGE_REQUEST_INTENT = 2000
export const MAX_CHANGE_REQUEST_TARGET_LABEL = 200

const SHA256_PATTERN = /^[a-f0-9]{64}$/
const ALLOWED_KINDS = new Set<string>([...ELEMENT_KINDS, ...NODE_KINDS])

const REQUEST_ROOT_KEYS = [
  'schemaVersion',
  'documentId',
  'documentName',
  'baseSha256',
  'targetScreenId',
  'targetScreenName',
  'targetElementId',
  'targetKind',
  'targetLabel',
  'intent'
] as const

export type DesignChangeRequest = {
  schemaVersion: typeof CHANGE_REQUEST_SCHEMA_VERSION
  documentId: string
  documentName: string
  baseSha256: string
  targetScreenId: string
  targetScreenName: string
  targetElementId: string
  targetKind: string
  targetLabel: string
  intent: string
}

export type BuiltChangeRequest = {
  request: DesignChangeRequest
  json: string
  suggestedName: string
}

export type VerifiedChangeRequest = {
  request: DesignChangeRequest
  screen: DesignScreen
  element: FlatDesignItem
  node?: DesignNode
  parent?: ContainerDesignNode | null
  index?: number
}

export type ChangeRequestSaveResult =
  | { status: 'saved'; suggestedName: string }
  | { status: 'cancelled' }
  | { status: 'unavailable' }
  | { status: 'failed'; error: string }

export class ChangeRequestError extends Error {
  readonly code: string
  readonly userMessage: string

  constructor(code: string, message: string, userMessage: string) {
    super(message)
    this.name = 'ChangeRequestError'
    this.code = code
    this.userMessage = userMessage
  }
}

export function isChangeRequestIntent(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0 && value.length <= MAX_CHANGE_REQUEST_INTENT
}

export function assertChangeRequestFileName(name: string): void {
  if (!name.endsWith(CHANGE_REQUEST_SUFFIX) || name === CHANGE_REQUEST_SUFFIX) {
    throw new ChangeRequestError(
      'invalid_filename',
      `Change request file must end with ${CHANGE_REQUEST_SUFFIX}`,
      `修改单文件名必须以 ${CHANGE_REQUEST_SUFFIX} 结尾。`
    )
  }
}

function slugPart(value: string, max: number): string {
  const cleaned = value.replace(/[^A-Za-z0-9_-]+/g, '-').replace(/^-+|-+$/g, '')
  return (cleaned || 'design').slice(0, max)
}

export function suggestedChangeRequestName(documentId: string, elementId: string): string {
  return `${slugPart(documentId, 32)}-${slugPart(elementId, 28)}${CHANGE_REQUEST_SUFFIX}`
}

export function buildChangeRequest(
  source: { document: DesignDocument; sha256: string },
  selection: { screenId: string; elementId: string },
  intent: string
): BuiltChangeRequest {
  if (!SHA256_PATTERN.test(source.sha256)) {
    throw new ChangeRequestError(
      'invalid_base_sha256',
      'Source sha256 must be a 64-char lowercase hex SHA-256',
      '缺少有效的设计稿字节摘要，无法生成修改单。'
    )
  }
  const trimmedIntent = intent.trim()
  if (!isChangeRequestIntent(trimmedIntent)) {
    throw new ChangeRequestError(
      'invalid_intent',
      `Change request intent must be non-empty plain text up to ${MAX_CHANGE_REQUEST_INTENT} chars`,
      '请先输入想要修改的内容，且不超过 2000 字。'
    )
  }
  const screen = findScreen(source.document, selection.screenId)
  if (!screen) {
    throw new ChangeRequestError(
      'missing_screen',
      `Screen ${selection.screenId} does not exist`,
      '当前画板不存在，请重新选择后再生成修改单。'
    )
  }
  const found = findElement(source.document, selection.elementId)
  if (!found || found.screen.id !== screen.id) {
    throw new ChangeRequestError(
      'missing_target',
      `Element ${selection.elementId} does not belong to screen ${screen.id}`,
      '当前选区已不在该画板中，请重新点选后再生成修改单。'
    )
  }
  const described = describeSelectionTarget(source.document, screen.id, found.element.id)
  const rawLabel = (described?.displayLabel ?? found.element.kind).replace(/\s+/g, ' ').trim()
  const targetLabel =
    rawLabel.length <= MAX_CHANGE_REQUEST_TARGET_LABEL
      ? rawLabel
      : rawLabel.slice(0, MAX_CHANGE_REQUEST_TARGET_LABEL)
  const request: DesignChangeRequest = {
    schemaVersion: CHANGE_REQUEST_SCHEMA_VERSION,
    documentId: source.document.documentId,
    documentName: source.document.name,
    baseSha256: source.sha256,
    targetScreenId: screen.id,
    targetScreenName: screen.name,
    targetElementId: found.element.id,
    targetKind: found.element.kind,
    targetLabel,
    intent: trimmedIntent
  }
  const json = `${JSON.stringify(request, null, 2)}\n`
  const encoded = new TextEncoder().encode(json)
  // Self-verify round-trip so generated files always satisfy the strict contract.
  parseChangeRequestBytes(encoded)
  return {
    request,
    json,
    suggestedName: suggestedChangeRequestName(source.document.documentId, found.element.id)
  }
}

function expectNonEmptyText(value: unknown, field: string, maxLength: number): string {
  if (typeof value !== 'string' || value.trim().length === 0 || value.length > maxLength) {
    throw new ChangeRequestError(
      'invalid_field',
      `Change request ${field} must be non-empty text up to ${maxLength} chars`,
      '修改单字段内容无效。'
    )
  }
  return value
}

export function parseChangeRequestBytes(bytes: BufferSource): DesignChangeRequest {
  if (bytes.byteLength > MAX_CHANGE_REQUEST_BYTES) {
    throw new ChangeRequestError(
      'too_large',
      `Change request exceeds ${MAX_CHANGE_REQUEST_BYTES} bytes`,
      '修改单文件超过大小限制（32 KiB）。'
    )
  }
  let text: string
  let parsed: unknown
  try {
    text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes)
    parsed = JSON.parse(text) as unknown
  } catch {
    throw new ChangeRequestError(
      'invalid_json',
      'Change request is not valid UTF-8 JSON',
      '修改单不是有效的 UTF-8 JSON 文件。'
    )
  }
  try {
    assertNoDuplicateJsonKeys(text)
  } catch (error) {
    throw new ChangeRequestError(
      'duplicate_key',
      error instanceof Error ? error.message : 'Change request contains duplicate keys',
      '修改单包含重复字段。'
    )
  }
  if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new ChangeRequestError(
      'invalid_request',
      'Change request root must be a JSON object',
      '修改单根节点必须是 JSON 对象。'
    )
  }
  const root = parsed as Record<string, unknown>
  const keys = Object.keys(root)
  if (keys.length !== REQUEST_ROOT_KEYS.length || !REQUEST_ROOT_KEYS.every((key) => Object.hasOwn(root, key))) {
    throw new ChangeRequestError(
      'invalid_fields',
      'Change request is missing required fields or contains unknown fields',
      '修改单缺少必需字段或包含不受支持的字段。'
    )
  }
  if (root.schemaVersion !== CHANGE_REQUEST_SCHEMA_VERSION) {
    throw new ChangeRequestError(
      'unsupported_version',
      `Change request schemaVersion must be ${CHANGE_REQUEST_SCHEMA_VERSION}`,
      '不支持此修改单格式版本。'
    )
  }
  if (typeof root.documentId !== 'string' || !ID_PATTERN.test(root.documentId)) {
    throw new ChangeRequestError('invalid_document_id', 'Change request documentId is invalid', '修改单的设计稿标识无效。')
  }
  if (typeof root.baseSha256 !== 'string' || !SHA256_PATTERN.test(root.baseSha256)) {
    throw new ChangeRequestError(
      'invalid_base_sha256',
      'Change request baseSha256 must be a 64-char lowercase hex SHA-256',
      '修改单缺少有效的设计稿字节摘要。'
    )
  }
  if (typeof root.targetScreenId !== 'string' || !ID_PATTERN.test(root.targetScreenId)) {
    throw new ChangeRequestError('invalid_target_screen_id', 'Change request targetScreenId is invalid', '修改单的目标画板标识无效。')
  }
  if (typeof root.targetElementId !== 'string' || !ID_PATTERN.test(root.targetElementId)) {
    throw new ChangeRequestError('invalid_target_element_id', 'Change request targetElementId is invalid', '修改单的目标选区标识无效。')
  }
  if (typeof root.targetKind !== 'string' || !ALLOWED_KINDS.has(root.targetKind)) {
    throw new ChangeRequestError('invalid_target_kind', 'Change request targetKind is not supported', '修改单的元素类型不受支持。')
  }
  const documentName = expectNonEmptyText(root.documentName, 'documentName', 200)
  const targetScreenName = expectNonEmptyText(root.targetScreenName, 'targetScreenName', 200)
  const targetLabel = expectNonEmptyText(root.targetLabel, 'targetLabel', MAX_CHANGE_REQUEST_TARGET_LABEL)
  const intent = expectNonEmptyText(root.intent, 'intent', MAX_CHANGE_REQUEST_INTENT)

  return {
    schemaVersion: CHANGE_REQUEST_SCHEMA_VERSION,
    documentId: root.documentId,
    documentName,
    baseSha256: root.baseSha256,
    targetScreenId: root.targetScreenId,
    targetScreenName,
    targetElementId: root.targetElementId,
    targetKind: root.targetKind,
    targetLabel,
    intent
  }
}

export function verifyChangeRequestAgainstDesign(
  sourceDocument: DesignDocument,
  sourceSha256: string,
  requestBytes: BufferSource
): VerifiedChangeRequest {
  const request = parseChangeRequestBytes(requestBytes)
  if (request.documentId !== sourceDocument.documentId) {
    throw new ChangeRequestError(
      'wrong_document',
      `Change request documentId ${request.documentId} does not match ${sourceDocument.documentId}`,
      '此修改单不属于当前提供的设计稿。'
    )
  }
  if (request.baseSha256 !== sourceSha256) {
    throw new ChangeRequestError(
      'stale_version',
      `Change request baseSha256 ${request.baseSha256} does not match source bytes ${sourceSha256}`,
      '设计稿内容已变更（字节摘要不匹配），请基于最新已保存的设计稿重新生成修改单。'
    )
  }
  const screen = findScreen(sourceDocument, request.targetScreenId)
  if (!screen) {
    throw new ChangeRequestError(
      'missing_screen',
      `Target screen ${request.targetScreenId} does not exist in design`,
      '修改单指向的画板在设计稿中不存在。'
    )
  }
  const found = findElement(sourceDocument, request.targetElementId)
  if (!found || found.screen.id !== screen.id) {
    throw new ChangeRequestError(
      'missing_target',
      `Target element ${request.targetElementId} does not exist in screen ${screen.id}`,
      '修改单指向的选区元素在该画板中不存在。'
    )
  }
  if (found.element.kind !== request.targetKind) {
    throw new ChangeRequestError(
      'kind_mismatch',
      `Target element ${request.targetElementId} kind ${found.element.kind} does not match ${request.targetKind}`,
      '修改单中的选区类型与设计稿不一致。'
    )
  }
  const v2Node = findNode(sourceDocument, request.targetElementId)
  return {
    request,
    screen,
    element: found.element,
    ...(v2Node ? { node: v2Node.node, parent: v2Node.parent, index: v2Node.index } : {})
  }
}

export async function saveChangeRequest(
  files: FilesSaveAs | undefined,
  built: Pick<BuiltChangeRequest, 'json' | 'suggestedName'>
): Promise<ChangeRequestSaveResult> {
  if (!files) {
    return { status: 'unavailable' }
  }
  try {
    const result = await files.saveAs({
      suggestedName: built.suggestedName,
      mimeType: 'application/json',
      data: built.json
    })
    if (result.status === 'cancelled') {
      return { status: 'cancelled' }
    }
    return { status: 'saved', suggestedName: built.suggestedName }
  } catch (error) {
    const message = error instanceof Error ? error.message : 'save failed'
    return { status: 'failed', error: message }
  }
}
