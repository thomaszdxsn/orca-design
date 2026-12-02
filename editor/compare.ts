import {
  DesignDocumentError,
  isV2Document,
  MAX_DOCUMENT_BYTES,
  nodeDisplayText,
  parseAndVerifyDesignDocument,
  parseDesignDocument,
  walkDesignNodes,
  type DesignDocument,
  type DesignDocumentV1,
  type DesignDocumentV2,
  type DesignElement,
  type DesignNode,
  type ImageNode
} from './document'
import { decodeStrictBase64, formatByteSize, MAX_IMAGE_PNG_BYTES, validatePngBytes } from './png'

export type SavedDesignCompareError = {
  ok: false
  code: 'invalid_baseline' | 'invalid_compare' | 'different_document'
  message: string
  baselineDocumentId?: string
  compareDocumentId?: string
}

export type SavedDesignChange = {
  subject: string
  change: 'added' | 'removed' | 'changed'
  before?: string
  after?: string
}

export type SavedDesignCompareReport = {
  ok: true
  documentId: string
  identical: boolean
  changes: SavedDesignChange[]
}

export type SavedDesignCompareResult = SavedDesignCompareReport | SavedDesignCompareError

type LocatedElement = { element: DesignElement; screenId: string; index: number }
type LocatedNode = { node: DesignNode; screenId: string; parentId: string | null; index: number }

export function parseSavedDesignBytes(bytes: BufferSource): DesignDocument {
  if (bytes.byteLength > MAX_DOCUMENT_BYTES) {
    throw new DesignDocumentError('too_large', `设计稿超过大小上限（${formatByteSize(MAX_DOCUMENT_BYTES)}）`)
  }
  return parseDesignDocument(new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes))
}

export async function parseAndVerifySavedDesignBytes(bytes: BufferSource): Promise<DesignDocument> {
  if (bytes.byteLength > MAX_DOCUMENT_BYTES) {
    throw new DesignDocumentError('too_large', `设计稿超过大小上限（${formatByteSize(MAX_DOCUMENT_BYTES)}）`)
  }
  return await parseAndVerifyDesignDocument(new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes))
}

function parseSide(bytes: BufferSource, code: 'invalid_baseline' | 'invalid_compare'): DesignDocument | SavedDesignCompareError {
  try {
    return parseSavedDesignBytes(bytes)
  } catch (error) {
    const message = error instanceof Error ? error.message : '无法读取文件'
    return { ok: false, code, message }
  }
}

function formatElement(element: DesignElement): string {
  const jump = element.targetScreenId === undefined ? '' : ` → ${element.targetScreenId}`
  return `${element.kind} ${element.text}${jump}`
}

function formatNode(node: DesignNode): string {
  if (node.kind === 'image') {
    return `image ${node.alt} (${node.width}×${node.height})`
  }
  const label = nodeDisplayText(node)
  const jump = (node.kind === 'button' || node.kind === 'nav-item') && node.targetScreenId !== undefined
    ? ` → ${node.targetScreenId}`
    : ''
  return label ? `${node.kind} ${label}${jump}` : `${node.kind}${jump}`
}

function summarizeImagePayload(node: ImageNode): string {
  const bytes = decodeStrictBase64(node.pngBase64, MAX_IMAGE_PNG_BYTES)
  const info = validatePngBytes(bytes, { maxBytes: MAX_IMAGE_PNG_BYTES })
  return `PNG ${info.width}×${info.height}（${formatByteSize(info.byteLength)}，校验 ${info.crc32}）`
}

function flattenElements(document: DesignDocumentV1): LocatedElement[] {
  return document.screens.flatMap((screen) =>
    screen.elements.map((element, index) => ({ element, screenId: screen.id, index }))
  )
}

function flattenNodes(document: DesignDocumentV2): LocatedNode[] {
  const items: LocatedNode[] = []
  for (const screen of document.screens) {
    walkDesignNodes(screen.root, (node, parent, index) => {
      items.push({ node, screenId: screen.id, parentId: parent ? parent.id : null, index })
    })
  }
  return items
}

function nodePropsSignature(node: DesignNode): Record<string, string> {
  const out: Record<string, string> = {}
  for (const [key, value] of Object.entries(node)) {
    if (key === 'id' || key === 'kind' || key === 'children' || key === 'pngBase64' || value === undefined) continue
    out[key] = Array.isArray(value) ? value.join(', ') : String(value)
  }
  return out
}

function diffDocumentsV1(baseline: DesignDocumentV1, compare: DesignDocumentV1): SavedDesignChange[] {
  const changes: SavedDesignChange[] = []

  if (baseline.name !== compare.name) {
    changes.push({ subject: '设计名称', change: 'changed', before: baseline.name, after: compare.name })
  }
  if (baseline.entryScreenId !== compare.entryScreenId) {
    changes.push({
      subject: '入口画板',
      change: 'changed',
      before: baseline.entryScreenId,
      after: compare.entryScreenId
    })
  }

  const compareScreens = new Map(compare.screens.map((screen, index) => [screen.id, { screen, index }]))
  for (const [index, screen] of baseline.screens.entries()) {
    const other = compareScreens.get(screen.id)
    if (!other) {
      changes.push({ subject: `画板 ${screen.id}`, change: 'removed', before: screen.name })
      continue
    }
    if (screen.name !== other.screen.name) {
      changes.push({
        subject: `画板 ${screen.id} 名称`,
        change: 'changed',
        before: screen.name,
        after: other.screen.name
      })
    }
    if (index !== other.index) {
      changes.push({
        subject: `画板 ${screen.id} 顺序`,
        change: 'changed',
        before: String(index + 1),
        after: String(other.index + 1)
      })
    }
    const beforeLayout = screen.layout ?? 'stack'
    const afterLayout = other.screen.layout ?? 'stack'
    if (beforeLayout !== afterLayout) {
      changes.push({
        subject: `画板 ${screen.id} 布局`,
        change: 'changed',
        before: beforeLayout,
        after: afterLayout
      })
    }
  }
  for (const screen of compare.screens) {
    if (!baseline.screens.some((candidate) => candidate.id === screen.id)) {
      changes.push({ subject: `画板 ${screen.id}`, change: 'added', after: screen.name })
    }
  }

  const baselineElements = flattenElements(baseline)
  const compareElements = flattenElements(compare)
  const compareById = new Map(compareElements.map((item) => [item.element.id, item]))
  const baselineIds = new Set(baselineElements.map((item) => item.element.id))

  for (const item of baselineElements) {
    const other = compareById.get(item.element.id)
    if (!other) {
      changes.push({ subject: `元素 ${item.element.id}`, change: 'removed', before: formatElement(item.element) })
      continue
    }
    if (item.screenId !== other.screenId) {
      changes.push({
        subject: `元素 ${item.element.id} 归属`,
        change: 'changed',
        before: item.screenId,
        after: other.screenId
      })
    }
    if (item.index !== other.index) {
      changes.push({
        subject: `元素 ${item.element.id} 顺序`,
        change: 'changed',
        before: String(item.index + 1),
        after: String(other.index + 1)
      })
    }
    if (item.element.kind !== other.element.kind) {
      changes.push({
        subject: `元素 ${item.element.id} 类型`,
        change: 'changed',
        before: item.element.kind,
        after: other.element.kind
      })
    }
    if (item.element.text !== other.element.text) {
      changes.push({
        subject: `元素 ${item.element.id} 文案`,
        change: 'changed',
        before: item.element.text,
        after: other.element.text
      })
    }
    if (item.element.targetScreenId !== other.element.targetScreenId) {
      const change: SavedDesignChange = {
        subject: `元素 ${item.element.id} 跳转`,
        change: 'changed'
      }
      if (item.element.targetScreenId !== undefined) change.before = item.element.targetScreenId
      if (other.element.targetScreenId !== undefined) change.after = other.element.targetScreenId
      changes.push(change)
    }
    if (item.element.column !== other.element.column) {
      const change: SavedDesignChange = {
        subject: `元素 ${item.element.id} 分栏`,
        change: 'changed'
      }
      if (item.element.column !== undefined) change.before = item.element.column
      if (other.element.column !== undefined) change.after = other.element.column
      changes.push(change)
    }
  }

  for (const item of compareElements) {
    if (!baselineIds.has(item.element.id)) {
      changes.push({ subject: `元素 ${item.element.id}`, change: 'added', after: formatElement(item.element) })
    }
  }

  return changes
}

function diffDocumentsV2(baseline: DesignDocumentV2, compare: DesignDocumentV2): SavedDesignChange[] {
  const changes: SavedDesignChange[] = []

  if (baseline.name !== compare.name) {
    changes.push({ subject: '设计名称', change: 'changed', before: baseline.name, after: compare.name })
  }
  if (baseline.entryScreenId !== compare.entryScreenId) {
    changes.push({
      subject: '入口画板',
      change: 'changed',
      before: baseline.entryScreenId,
      after: compare.entryScreenId
    })
  }
  if (JSON.stringify(baseline.tokens) !== JSON.stringify(compare.tokens)) {
    changes.push({
      subject: '设计 Token',
      change: 'changed',
      before: JSON.stringify(baseline.tokens),
      after: JSON.stringify(compare.tokens)
    })
  }

  const compareScreens = new Map(compare.screens.map((screen, index) => [screen.id, { screen, index }]))
  for (const [index, screen] of baseline.screens.entries()) {
    const other = compareScreens.get(screen.id)
    if (!other) {
      changes.push({ subject: `画板 ${screen.id}`, change: 'removed', before: screen.name })
      continue
    }
    if (screen.name !== other.screen.name) {
      changes.push({
        subject: `画板 ${screen.id} 名称`,
        change: 'changed',
        before: screen.name,
        after: other.screen.name
      })
    }
    if (index !== other.index) {
      changes.push({
        subject: `画板 ${screen.id} 顺序`,
        change: 'changed',
        before: String(index + 1),
        after: String(other.index + 1)
      })
    }
  }
  for (const screen of compare.screens) {
    if (!baseline.screens.some((candidate) => candidate.id === screen.id)) {
      changes.push({ subject: `画板 ${screen.id}`, change: 'added', after: screen.name })
    }
  }

  const baselineNodes = flattenNodes(baseline)
  const compareNodes = flattenNodes(compare)
  const compareById = new Map(compareNodes.map((item) => [item.node.id, item]))
  const baselineIds = new Set(baselineNodes.map((item) => item.node.id))

  for (const item of baselineNodes) {
    const other = compareById.get(item.node.id)
    if (!other) {
      changes.push({ subject: `节点 ${item.node.id}`, change: 'removed', before: formatNode(item.node) })
      continue
    }
    if (item.screenId !== other.screenId) {
      changes.push({ subject: `节点 ${item.node.id} 画板`, change: 'changed', before: item.screenId, after: other.screenId })
    }
    if (item.parentId !== other.parentId) {
      changes.push({
        subject: `节点 ${item.node.id} 所属容器`,
        change: 'changed',
        before: item.parentId ?? '根',
        after: other.parentId ?? '根'
      })
    } else if (item.index !== other.index) {
      changes.push({
        subject: `节点 ${item.node.id} 顺序`,
        change: 'changed',
        before: String(item.index + 1),
        after: String(other.index + 1)
      })
    }
    if (item.node.kind !== other.node.kind) {
      changes.push({ subject: `节点 ${item.node.id} 类型`, change: 'changed', before: item.node.kind, after: other.node.kind })
    }
    const beforeProps = nodePropsSignature(item.node)
    const afterProps = nodePropsSignature(other.node)
    const keys = new Set([...Object.keys(beforeProps), ...Object.keys(afterProps)])
    for (const key of keys) {
      if (beforeProps[key] !== afterProps[key]) {
        const change: SavedDesignChange = { subject: `节点 ${item.node.id} ${key}`, change: 'changed' }
        if (beforeProps[key] !== undefined) change.before = beforeProps[key]
        if (afterProps[key] !== undefined) change.after = afterProps[key]
        changes.push(change)
      }
    }
    if (item.node.kind === 'image' && other.node.kind === 'image') {
      if (item.node.pngBase64 !== other.node.pngBase64) {
        changes.push({
          subject: `节点 ${item.node.id} 图片数据`,
          change: 'changed',
          before: summarizeImagePayload(item.node),
          after: summarizeImagePayload(other.node)
        })
      }
    } else if (item.node.kind === 'image') {
      changes.push({
        subject: `节点 ${item.node.id} 图片数据`,
        change: 'changed',
        before: summarizeImagePayload(item.node)
      })
    } else if (other.node.kind === 'image') {
      changes.push({
        subject: `节点 ${item.node.id} 图片数据`,
        change: 'changed',
        after: summarizeImagePayload(other.node)
      })
    }
  }

  for (const item of compareNodes) {
    if (!baselineIds.has(item.node.id)) {
      changes.push({ subject: `节点 ${item.node.id}`, change: 'added', after: formatNode(item.node) })
    }
  }

  return changes
}

function diffDocuments(baseline: DesignDocument, compare: DesignDocument): SavedDesignChange[] {
  if (isV2Document(baseline) && isV2Document(compare)) {
    return diffDocumentsV2(baseline, compare)
  }
  if (!isV2Document(baseline) && !isV2Document(compare)) {
    return diffDocumentsV1(baseline, compare)
  }
  return [
    {
      subject: '文档格式版本',
      change: 'changed',
      before: `v${baseline.schemaVersion}`,
      after: `v${compare.schemaVersion}`
    }
  ]
}

export function formatSavedDesignChange(change: SavedDesignChange): string {
  if (change.change === 'added') {
    return change.after === undefined ? `${change.subject}：增加` : `${change.subject}：增加（${change.after}）`
  }
  if (change.change === 'removed') {
    return change.before === undefined ? `${change.subject}：删除` : `${change.subject}：删除（${change.before}）`
  }
  const before = change.before === undefined ? '无' : change.before
  const after = change.after === undefined ? '无' : change.after
  return `${change.subject}：${before} → ${after}`
}

export function compareSavedDesigns(
  baselineBytes: BufferSource,
  compareBytes: BufferSource
): SavedDesignCompareResult {
  const baseline = parseSide(baselineBytes, 'invalid_baseline')
  if ('ok' in baseline) return baseline
  const compare = parseSide(compareBytes, 'invalid_compare')
  if ('ok' in compare) return compare
  if (baseline.documentId !== compare.documentId) {
    return {
      ok: false,
      code: 'different_document',
      message: `不是同一设计（基准 ${baseline.documentId}，对比 ${compare.documentId}）`,
      baselineDocumentId: baseline.documentId,
      compareDocumentId: compare.documentId
    }
  }
  const changes = diffDocuments(baseline, compare)
  return { ok: true, documentId: baseline.documentId, identical: changes.length === 0, changes }
}
