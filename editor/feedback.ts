import { parseAndVerifySavedDesignBytes } from './compare'
import { findElement, ID_PATTERN, type DesignDocument } from './document'
import { sha256Hex } from './export'
import type { FilesSaveAs } from './import'

export const FEEDBACK_SUFFIX = '.odesign-feedback.json'
export const MAX_FEEDBACK_LENGTH = 2000
export const MAX_FEEDBACK_BYTES = 16 * 1024

type Feedback = {
  schemaVersion: 1
  sha256: string
  documentId: string
  screenId: string
  elementId: string
  comment: string
}
export type FeedbackSource = { document: DesignDocument; sha256: string }

const fields = ['schemaVersion', 'sha256', 'documentId', 'screenId', 'elementId', 'comment'] as const
const sha256Pattern = /^[a-f0-9]{64}$/

export async function prepareFeedbackSource(bytes: BufferSource): Promise<FeedbackSource> {
  const document = await parseAndVerifySavedDesignBytes(bytes)
  return { document, sha256: await sha256Hex(bytes) }
}

export function isFeedbackComment(value: unknown): value is string {
  return typeof value === 'string' && value.length <= MAX_FEEDBACK_LENGTH && value.trim().length > 0
}

function field(value: unknown, pattern: RegExp, name: string): string {
  if (typeof value !== 'string' || pattern.exec(value)?.[0] !== value) {
    throw new Error(`反馈字段 ${name} 无效`)
  }
  return value
}

function parseFeedback(bytes: BufferSource): Feedback {
  if (bytes.byteLength > MAX_FEEDBACK_BYTES) throw new Error('反馈文件超过 16 KiB')
  let value: unknown
  let text: string
  try {
    text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes)
    value = JSON.parse(text)
  } catch {
    throw new Error('反馈文件不是有效的 UTF-8 JSON')
  }
  if (value === null || typeof value !== 'object' || Array.isArray(value)) throw new Error('反馈必须是 JSON 对象')
  const root = value as Record<string, unknown>
  if (Object.keys(root).length !== fields.length || !fields.every((key) => Object.hasOwn(root, key))) {
    throw new Error('反馈字段缺失或包含未知字段')
  }
  if (root.schemaVersion !== 1) throw new Error('不支持此反馈格式版本')
  const sha256 = field(root.sha256, sha256Pattern, 'sha256')
  const documentId = field(root.documentId, ID_PATTERN, 'documentId')
  const screenId = field(root.screenId, ID_PATTERN, 'screenId')
  const elementId = field(root.elementId, ID_PATTERN, 'elementId')
  if (!isFeedbackComment(root.comment)) throw new Error('反馈意见不能为空或超过 2000 字符')
  // Every field is scalar. Count member separators outside strings to reject duplicate keys,
  // including escaped equivalents that JSON.parse silently collapses.
  let members = 0
  for (const [token] of text.matchAll(/"(?:[^"\\]|\\.)*"|:/g)) {
    if (token === ':' && ++members > fields.length) throw new Error('反馈包含重复字段')
  }
  return { schemaVersion: 1, sha256, documentId, screenId, elementId, comment: root.comment }
}

export function readReviewFeedback(source: FeedbackSource, bytes: BufferSource) {
  const feedback = parseFeedback(bytes)
  if (feedback.documentId !== source.document.documentId) throw new Error('反馈不属于所选设计')
  if (feedback.sha256 !== source.sha256) throw new Error('设计版本不符：所选稿的原始字节摘要不同')
  const target = findElement(source.document, feedback.elementId)
  if (!target || target.screen.id !== feedback.screenId) throw new Error('反馈目标不存在或画板与元素不匹配')
  return { ...target, comment: feedback.comment }
}

export async function saveReviewFeedback(files: FilesSaveAs, source: FeedbackSource, elementId: string, comment: string) {
  const target = findElement(source.document, elementId)
  if (!target) throw new Error('请选择所选已保存稿中的元素')
  if (!isFeedbackComment(comment)) throw new Error('反馈意见不能为空或超过 2000 字符')
  const feedback: Feedback = {
    schemaVersion: 1,
    sha256: source.sha256,
    documentId: source.document.documentId,
    screenId: target.screen.id,
    elementId: target.element.id,
    comment
  }
  return files.saveAs({
    suggestedName: `review${FEEDBACK_SUFFIX}`,
    mimeType: 'application/json',
    data: `${JSON.stringify(feedback, null, 2)}\n`
  })
}
