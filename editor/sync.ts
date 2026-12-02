import type { EditorContent, EditorDocument, EditorDocumentApi } from 'orca/frame'
import {
  applyBadgeAppearanceEdit,
  applyCardLayoutEdit,
  applyCopyEdit,
  applyTextAppearanceEdit,
  DesignDocumentError,
  findElement,
  findNode,
  parseAndVerifyDesignDocument,
  parseDesignDocument,
  serializeDesignDocument,
  type BadgeAppearancePatch,
  type CardLayoutPatch,
  type DesignDocument,
  type TextAppearancePatch
} from './document'

export function decodeContent(content: EditorContent): DesignDocument {
  if (content.kind !== 'text') {
    throw new DesignDocumentError('unsupported_content', 'design documents are text')
  }
  return parseDesignDocument(content.text)
}

export async function decodeContentAsync(content: EditorContent): Promise<DesignDocument> {
  if (content.kind !== 'text') {
    throw new DesignDocumentError('unsupported_content', 'design documents are text')
  }
  return await parseAndVerifyDesignDocument(content.text)
}

export function encodeDocument(document: DesignDocument): EditorContent {
  return { kind: 'text', text: serializeDesignDocument(document) }
}

export function start() {
  const document = orca.document
  if (!document) {
    throw new Error('this file runs as a custom editor')
  }
  return document.session<DesignDocument>({
    decode: decodeContent,
    encode: encodeDocument
  })
}

export type CopyDraft = {
  baseVersion: number
  elementId: string
  elementKind?: 'heading' | 'button'
  text: string
  documentId?: string
  screenId?: string
}

export type CopyCommit =
  | { status: 'applied'; document: DesignDocument; version: number }
  | { status: 'conflict'; pendingText: string; outside: DesignDocument; version: number; readOnly: boolean }
  | { status: 'invalid'; pendingText: string; error: string }
  | { status: 'rejected'; pendingText: string; code: string }

export type CardLayoutDraft = {
  baseVersion: number
  documentId: string
  screenId: string
  cardId: string
  patch: CardLayoutPatch
}

export type CardLayoutCommit =
  | { status: 'applied'; document: DesignDocument; version: number }
  | { status: 'conflict'; patch: CardLayoutPatch; outside: DesignDocument; version: number; readOnly: boolean }
  | { status: 'invalid'; patch: CardLayoutPatch; error: string }
  | { status: 'rejected'; patch: CardLayoutPatch; code: string }

export function errorCode(error: unknown): string | undefined {
  if (error && typeof error === 'object' && 'code' in error && typeof error.code === 'string') {
    return error.code
  }
  return undefined
}

export type CopyBuffer = { document: DesignDocument; version: number; readOnly: boolean }

export function decodeBuffer(current: EditorDocument): CopyBuffer {
  return { document: decodeContent(current.content), version: current.version, readOnly: current.readOnly }
}

export async function decodeAndVerifyBuffer(current: EditorDocument): Promise<CopyBuffer> {
  return {
    document: await decodeContentAsync(current.content),
    version: current.version,
    readOnly: current.readOnly
  }
}

// Orca's version rises on outside replacements, not on our own accepted edits.
export async function writeCopyText(api: EditorDocumentApi, buffer: CopyBuffer, elementId: string, text: string): Promise<CopyBuffer> {
  const document = applyCopyEdit(buffer.document, elementId, text)
  await api.applyEdit({ baseVersion: buffer.version, content: encodeDocument(document) })
  return { ...buffer, document }
}

export async function writeCardLayout(
  api: EditorDocumentApi,
  buffer: CopyBuffer,
  cardId: string,
  patch: CardLayoutPatch
): Promise<CopyBuffer> {
  const document = applyCardLayoutEdit(buffer.document, cardId, patch)
  await api.applyEdit({ baseVersion: buffer.version, content: encodeDocument(document) })
  return { ...buffer, document }
}

export async function writeBadgeAppearance(
  api: EditorDocumentApi,
  buffer: CopyBuffer,
  badgeId: string,
  patch: BadgeAppearancePatch
): Promise<CopyBuffer> {
  const document = applyBadgeAppearanceEdit(buffer.document, badgeId, patch)
  await api.applyEdit({ baseVersion: buffer.version, content: encodeDocument(document) })
  return { ...buffer, document }
}

export async function writeTextAppearance(
  api: EditorDocumentApi,
  buffer: CopyBuffer,
  textId: string,
  patch: TextAppearancePatch
): Promise<CopyBuffer> {
  const document = applyTextAppearanceEdit(buffer.document, textId, patch)
  await api.applyEdit({ baseVersion: buffer.version, content: encodeDocument(document) })
  return { ...buffer, document }
}

export async function commitCopyEdit(api: EditorDocumentApi, draft: CopyDraft): Promise<CopyCommit> {
  const conflict = ({ document, version, readOnly }: CopyBuffer): CopyCommit => ({
    status: 'conflict', pendingText: draft.text, outside: document, version, readOnly
  })

  try {
    const current = await decodeAndVerifyBuffer(await api.get())
    if (current.version !== draft.baseVersion) {
      return conflict(current)
    }
    if (current.readOnly) {
      return { status: 'rejected', pendingText: draft.text, code: 'not_permitted' }
    }
    if (draft.documentId !== undefined && current.document.documentId !== draft.documentId) {
      return { status: 'invalid', pendingText: draft.text, error: '当前设计稿已切换，未写入旧草稿。' }
    }
    if (draft.screenId !== undefined || draft.elementKind !== undefined) {
      const found = findElement(current.document, draft.elementId)
      if (!found || (draft.screenId !== undefined && found.screen.id !== draft.screenId)) {
        return { status: 'invalid', pendingText: draft.text, error: '目标元素已不在原画板中，未写入旧草稿。' }
      }
      if (draft.elementKind !== undefined && found.element.kind !== draft.elementKind) {
        return { status: 'invalid', pendingText: draft.text, error: '目标元素类型已变更，未写入旧草稿。' }
      }
    }
    try {
      const accepted = await writeCopyText(api, current, draft.elementId, draft.text)
      return { status: 'applied', document: accepted.document, version: accepted.version }
    } catch (error) {
      if (errorCode(error) === 'conflict') {
        return conflict(await decodeAndVerifyBuffer(await api.get()))
      }
      throw error
    }
  } catch (error) {
    if (error instanceof DesignDocumentError) {
      return { status: 'invalid', pendingText: draft.text, error: error.message }
    }
    return { status: 'rejected', pendingText: draft.text, code: errorCode(error) ?? 'action_failed' }
  }
}

export async function commitCardLayoutEdit(api: EditorDocumentApi, draft: CardLayoutDraft): Promise<CardLayoutCommit> {
  const conflict = ({ document, version, readOnly }: CopyBuffer): CardLayoutCommit => ({
    status: 'conflict', patch: draft.patch, outside: document, version, readOnly
  })

  try {
    const current = await decodeAndVerifyBuffer(await api.get())
    if (current.version !== draft.baseVersion) {
      return conflict(current)
    }
    if (current.readOnly) {
      return { status: 'rejected', patch: draft.patch, code: 'not_permitted' }
    }
    if (current.document.documentId !== draft.documentId) {
      return { status: 'invalid', patch: draft.patch, error: '当前设计稿已切换，未写入旧草稿。' }
    }
    const found = findNode(current.document, draft.cardId)
    if (!found || found.screen.id !== draft.screenId || found.node.kind !== 'card') {
      return { status: 'invalid', patch: draft.patch, error: '目标卡片已不在原画板中，未写入旧草稿。' }
    }
    try {
      const accepted = await writeCardLayout(api, current, draft.cardId, draft.patch)
      return { status: 'applied', document: accepted.document, version: accepted.version }
    } catch (error) {
      if (errorCode(error) === 'conflict') {
        return conflict(await decodeAndVerifyBuffer(await api.get()))
      }
      throw error
    }
  } catch (error) {
    if (error instanceof DesignDocumentError) {
      return { status: 'invalid', patch: draft.patch, error: error.message }
    }
    return { status: 'rejected', patch: draft.patch, code: errorCode(error) ?? 'action_failed' }
  }
}

export type BadgeAppearanceDraft = {
  baseVersion: number
  documentId: string
  screenId: string
  badgeId: string
  patch: BadgeAppearancePatch
}

export type BadgeAppearanceCommit =
  | { status: 'applied'; document: DesignDocument; version: number }
  | { status: 'conflict'; patch: BadgeAppearancePatch; outside: DesignDocument; version: number; readOnly: boolean }
  | { status: 'invalid'; patch: BadgeAppearancePatch; error: string }
  | { status: 'rejected'; patch: BadgeAppearancePatch; code: string }

export async function commitBadgeAppearanceEdit(
  api: EditorDocumentApi,
  draft: BadgeAppearanceDraft
): Promise<BadgeAppearanceCommit> {
  const conflict = ({ document, version, readOnly }: CopyBuffer): BadgeAppearanceCommit => ({
    status: 'conflict', patch: draft.patch, outside: document, version, readOnly
  })

  try {
    const current = await decodeAndVerifyBuffer(await api.get())
    if (current.version !== draft.baseVersion) {
      return conflict(current)
    }
    if (current.readOnly) {
      return { status: 'rejected', patch: draft.patch, code: 'not_permitted' }
    }
    if (current.document.documentId !== draft.documentId) {
      return { status: 'invalid', patch: draft.patch, error: '当前设计稿已切换，未写入旧草稿。' }
    }
    const found = findNode(current.document, draft.badgeId)
    if (!found || found.screen.id !== draft.screenId || found.node.kind !== 'badge') {
      return { status: 'invalid', patch: draft.patch, error: '目标徽标已不在原画板中，未写入旧草稿。' }
    }
    try {
      const accepted = await writeBadgeAppearance(api, current, draft.badgeId, draft.patch)
      return { status: 'applied', document: accepted.document, version: accepted.version }
    } catch (error) {
      if (errorCode(error) === 'conflict') {
        return conflict(await decodeAndVerifyBuffer(await api.get()))
      }
      throw error
    }
  } catch (error) {
    if (error instanceof DesignDocumentError) {
      return { status: 'invalid', patch: draft.patch, error: error.message }
    }
    return { status: 'rejected', patch: draft.patch, code: errorCode(error) ?? 'action_failed' }
  }
}

export type TextAppearanceDraft = {
  baseVersion: number
  documentId: string
  screenId: string
  textId: string
  patch: TextAppearancePatch
}

export type TextAppearanceCommit =
  | { status: 'applied'; document: DesignDocument; version: number }
  | { status: 'conflict'; patch: TextAppearancePatch; outside: DesignDocument; version: number; readOnly: boolean }
  | { status: 'invalid'; patch: TextAppearancePatch; error: string }
  | { status: 'rejected'; patch: TextAppearancePatch; code: string }

export async function commitTextAppearanceEdit(
  api: EditorDocumentApi,
  draft: TextAppearanceDraft
): Promise<TextAppearanceCommit> {
  const conflict = ({ document, version, readOnly }: CopyBuffer): TextAppearanceCommit => ({
    status: 'conflict', patch: draft.patch, outside: document, version, readOnly
  })

  try {
    const current = await decodeAndVerifyBuffer(await api.get())
    if (current.version !== draft.baseVersion) {
      return conflict(current)
    }
    if (current.readOnly) {
      return { status: 'rejected', patch: draft.patch, code: 'not_permitted' }
    }
    if (current.document.documentId !== draft.documentId) {
      return { status: 'invalid', patch: draft.patch, error: '当前设计稿已切换，未写入旧草稿。' }
    }
    const found = findNode(current.document, draft.textId)
    if (!found || found.screen.id !== draft.screenId || found.node.kind !== 'text') {
      return { status: 'invalid', patch: draft.patch, error: '目标文案已不在原画板中，未写入旧草稿。' }
    }
    try {
      const accepted = await writeTextAppearance(api, current, draft.textId, draft.patch)
      return { status: 'applied', document: accepted.document, version: accepted.version }
    } catch (error) {
      if (errorCode(error) === 'conflict') {
        return conflict(await decodeAndVerifyBuffer(await api.get()))
      }
      throw error
    }
  } catch (error) {
    if (error instanceof DesignDocumentError) {
      return { status: 'invalid', patch: draft.patch, error: error.message }
    }
    return { status: 'rejected', patch: draft.patch, code: errorCode(error) ?? 'action_failed' }
  }
}
