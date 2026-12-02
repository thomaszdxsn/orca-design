import type { EditorDocumentApi } from 'orca/frame'
import { DesignDocumentError, findElement, type DesignDocument } from './document'
import { decodeAndVerifyBuffer, errorCode, writeCopyText, type CopyBuffer } from './sync'

export type CopySelection = { screenId: string; elementId: string }
export type CopyPreview = { before: string; after: string }

type Target = { documentId: string; elementId: string; kind: 'heading' | 'button'; before: string }
type Request = { requestId: string; version: number; screenId: string; target: Target; after: string | null }
type Undo = { target: Target; after: string }

function matches(document: DesignDocument, target: Target, expected: string, screenId?: string): boolean {
  if (document.documentId !== target.documentId) {
    return false
  }
  const found = findElement(document, target.elementId)
  return found?.element.kind === target.kind && found.element.text === expected
    && (screenId === undefined || found.screen.id === screenId)
}

function staleRequest() {
  return new DesignDocumentError('stale_request', '请求已过期或已结束，请重新发起。')
}

function parseReply(source: string, request: Request): string {
  const invalid = () => new DesignDocumentError('invalid_reply', '只接受一个包含 requestId、elementId、text 三个字符串字段的 JSON 对象。')
  let value: unknown
  try {
    value = JSON.parse(source) as unknown
  } catch {
    throw invalid()
  }
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw invalid()
  }
  const { requestId, elementId, text } = value as Record<string, unknown>
  if (Object.keys(value).length !== 3 || typeof requestId !== 'string' || typeof elementId !== 'string' || typeof text !== 'string') {
    throw invalid()
  }
  // JSON.parse collapses duplicate keys. In this flat string-only object, colons outside
  // JSON strings count members, including duplicate keys with escaped spellings.
  let fields = 0
  for (const [token] of source.matchAll(/"(?:[^"\\]|\\.)*"|:/g)) {
    if (token === ':' && ++fields > 3) {
      throw invalid()
    }
  }
  if (requestId !== request.requestId || elementId !== request.target.elementId) {
    throw new DesignDocumentError('unmatched_reply', '结果与当前请求或所选元素不匹配，请粘贴当前请求的结果。')
  }
  if (text === request.target.before) {
    throw new DesignDocumentError('unchanged_reply', '替换文案与原文相同。')
  }
  return text
}

// One instance per open editor frame. Neither the binding nor undo state is ever serialized.
export class CopySuggestions {
  #active: Request | null = null
  #undo: Undo | null = null

  constructor(private readonly api: EditorDocumentApi) {}

  get hasRequest(): boolean { return this.#active !== null }
  get canUndo(): boolean { return this.#undo !== null }

  cancel() {
    this.#active = null
  }

  discardPreview() {
    if (this.#active) {
      this.#active.after = null
    }
  }

  async request(shown: Pick<CopyBuffer, 'document' | 'version'>, selection: CopySelection, intent: string) {
    const { screenId, elementId } = selection
    const found = findElement(shown.document, elementId)
    const element = found && found.screen.id === screenId ? found.element : undefined
    const trimmed = intent.trim()
    if (!trimmed || (element?.kind !== 'heading' && element?.kind !== 'button')) {
      throw new DesignDocumentError('invalid_request', '请先点选当前画板的标题或按钮并填写修改意图。')
    }
    const target: Target = { documentId: shown.document.documentId, elementId, kind: element.kind, before: element.text }
    const buffer = await this.#read()
    if (buffer.version !== shown.version || !matches(buffer.document, target, target.before, screenId)) {
      this.cancel()
      throw staleRequest()
    }
    const requestId = Array.from(crypto.getRandomValues(new Uint32Array(4)), (n) => n.toString(16).padStart(8, '0')).join('')
    this.#active = { requestId, version: buffer.version, screenId, target, after: null }
    return {
      requestId,
      text: JSON.stringify({
        requestId,
        element: { id: target.elementId, kind: target.kind, text: target.before },
        intent: trimmed,
        reply: { requestId, elementId: target.elementId, text: '替换文案（字符串）' }
      }, null, 2)
    }
  }

  async preview(source: string): Promise<CopyPreview> {
    const active = this.#active
    if (!active) {
      throw staleRequest()
    }
    active.after = null
    this.#verify(active, await this.#read())
    const after = parseReply(source, active)
    active.after = after
    return { before: active.target.before, after }
  }

  async apply(): Promise<CopyBuffer> {
    const active = this.#active
    if (!active || active.after === null) {
      throw new DesignDocumentError('missing_preview', '没有可应用的预览，请重新发起或先预览当前结果。')
    }
    const after = active.after
    let buffer: CopyBuffer
    try {
      buffer = await this.#read()
    } catch (error) {
      if (this.#active === active) {
        this.cancel()
      }
      throw error
    }
    this.#verify(active, buffer)
    if (active.after !== after) {
      throw new DesignDocumentError('missing_preview', '预览已变更，请重新确认。')
    }
    this.cancel() // Consume before submitting; even a host refusal cannot replay this result.
    let accepted: CopyBuffer
    try {
      accepted = await writeCopyText(this.api, buffer, active.target.elementId, after)
    } catch (error) {
      if (errorCode(error) === 'conflict') {
        throw staleRequest()
      }
      throw error
    }
    this.#undo = { target: active.target, after }
    return accepted
  }

  async undo(): Promise<CopyBuffer> {
    const undo = this.#undo
    if (!undo) {
      throw new DesignDocumentError('missing_undo', '本次打开没有可撤销的 AI 文案。')
    }
    const buffer = await this.#read()
    if (this.#undo !== undo || !matches(buffer.document, undo.target, undo.after)) {
      throw new DesignDocumentError('undo_target_changed', '撤销目标已改变或不存在，不会覆盖当前文案。')
    }
    this.#undo = null
    try {
      const accepted = await writeCopyText(this.api, buffer, undo.target.elementId, undo.target.before)
      this.cancel()
      return accepted
    } catch (error) {
      this.#undo = undo
      throw error
    }
  }

  async #read(): Promise<CopyBuffer> {
    return await decodeAndVerifyBuffer(await this.api.get())
  }

  #verify(active: Request, buffer: CopyBuffer) {
    if (this.#active !== active) {
      throw staleRequest()
    }
    if (active.version !== buffer.version || !matches(buffer.document, active.target, active.target.before, active.screenId)) {
      this.cancel()
      throw staleRequest()
    }
  }
}
