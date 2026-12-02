import { ID_PATTERN, type DesignDocument } from './document'

export const HANDOFF_NOTES_SUFFIX = '.odesign-handoff.json'
export const MAX_HANDOFF_NOTES_BYTES = 64 * 1024
export const DESIGN_GUIDE_MAX_BYTES = 16 * 1024

export type ScreenStatement = { screenId: string; text: string }
export type ScreenDecisionStatus = 'approved' | 'not-covered'
export type ScreenDecisionEntry = {
  screenId: string
  status: ScreenDecisionStatus
  note?: string
}
export type DeclaredDesignGuide = {
  sha256: string
}
export type HandoffStatements = {
  requirements: ScreenStatement[]
  interactionStates: ScreenStatement[]
  decisions: ScreenDecisionEntry[]
  designGuide?: DeclaredDesignGuide
}

const categories = ['requirements', 'interactionStates'] as const
const decisionStatuses: readonly ScreenDecisionStatus[] = ['approved', 'not-covered']
const sha256Pattern = /^[a-f0-9]{64}$/
const DESIGN_GUIDE_HTML_CSS = /^\s*(<!DOCTYPE\s+html|<html[\s>]|<style[\s>]|<script[\s>]|<svg[\s>]|@charset\s+|@import\s+)/i
const DESIGN_GUIDE_SCRIPT_TAG = /<script[\s>/]/i
const FORBIDDEN_DESIGN_GUIDE_EXTENSIONS = new Set([
  '.html',
  '.htm',
  '.xhtml',
  '.css',
  '.js',
  '.mjs',
  '.cjs',
  '.jsx',
  '.ts',
  '.tsx',
  '.svg'
])

export class HandoffNotesError extends Error {}
export class DesignGuideError extends Error {}

export function assertHandoffNotesFileName(name: string): void {
  if (!name.endsWith(HANDOFF_NOTES_SUFFIX)) throw new HandoffNotesError(`请选择 ${HANDOFF_NOTES_SUFFIX} 文件`)
}

function fileExtensionLower(name: string): string {
  const normalized = name.replaceAll('\\', '/')
  const base = normalized.slice(normalized.lastIndexOf('/') + 1)
  const dot = base.lastIndexOf('.')
  return dot > 0 ? base.slice(dot).toLowerCase() : ''
}

export function isForbiddenDesignGuideFileName(name: string): boolean {
  const lower = name.toLowerCase()
  if (FORBIDDEN_DESIGN_GUIDE_EXTENSIONS.has(fileExtensionLower(lower))) {
    return true
  }
  return lower.endsWith('.odesign') || lower.endsWith('.odesign-candidate.json')
}

export function assertDesignGuideFileName(name: string): void {
  if (isForbiddenDesignGuideFileName(name)) {
    throw new DesignGuideError('设计规范必须是设计资料（纯文本或 JSON），不能是 HTML/CSS 或 .odesign 文档')
  }
}

export function assertDesignGuideMaterial(text: string): void {
  if (DESIGN_GUIDE_HTML_CSS.test(text.slice(0, 4096)) || DESIGN_GUIDE_SCRIPT_TAG.test(text)) {
    throw new DesignGuideError('设计规范必须是设计资料（纯文本或 JSON），不能是 HTML/CSS 或脚本')
  }
}

export function parseDesignGuideBytes(bytes: BufferSource, fileName?: string): string {
  if (fileName !== undefined) {
    assertDesignGuideFileName(fileName)
  }
  if (bytes.byteLength > DESIGN_GUIDE_MAX_BYTES) {
    throw new DesignGuideError(`设计规范超过 ${DESIGN_GUIDE_MAX_BYTES} 字节`)
  }
  let text: string
  try {
    text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes)
  } catch {
    throw new DesignGuideError('设计规范必须是 UTF-8 纯文本或 JSON')
  }
  if (!text.trim()) {
    throw new DesignGuideError('设计规范不能为空')
  }
  assertDesignGuideMaterial(text)
  return text
}

function record(value: unknown, label: string, allowed: readonly string[]): Record<string, unknown> {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    throw new HandoffNotesError(`${label} 必须是 JSON 对象`)
  }
  const object = value as Record<string, unknown>
  if (Object.keys(object).some((key) => !allowed.includes(key))) {
    throw new HandoffNotesError(`${label} 包含未知字段`)
  }
  return object
}

function field(value: unknown, pattern: RegExp, label: string): string {
  if (typeof value !== 'string' || pattern.exec(value)?.[0] !== value) throw new HandoffNotesError(`${label} 无效`)
  return value
}

function plainText(value: unknown, label: string): string {
  if (typeof value !== 'string' || value.length > 2000 || !value.trim()) {
    throw new HandoffNotesError(`${label} 只接受非空、至多 2000 字符的纯文本`)
  }
  return value
}

export function readHandoffStatements(bytes: BufferSource, document: DesignDocument, sourceSha256: string): HandoffStatements {
  if (bytes.byteLength > MAX_HANDOFF_NOTES_BYTES) throw new HandoffNotesError('交接说明不得超过 64 KiB')
  let text: string
  let value: unknown
  try {
    text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes)
    value = JSON.parse(text)
  } catch {
    throw new HandoffNotesError('交接说明不是有效的 UTF-8 JSON')
  }
  const root = record(value, '交接说明', ['schemaVersion', 'sha256', 'documentId', 'screens', 'designGuide'])
  if (root.schemaVersion !== 1) throw new HandoffNotesError('交接说明 schemaVersion 必须为 1')
  const sha256 = field(root.sha256, sha256Pattern, '交接说明 sha256')
  const documentId = field(root.documentId, ID_PATTERN, '交接说明 documentId')
  if (!Array.isArray(root.screens) || root.screens.length === 0) throw new HandoffNotesError('交接说明 screens 必须为非空数组')

  const statements: HandoffStatements = { requirements: [], interactionStates: [], decisions: [] }
  let expectedMembers = Object.keys(root).length

  if (Object.hasOwn(root, 'designGuide')) {
    const guide = record(root.designGuide, '交接说明 designGuide', ['sha256'])
    const guideSha256 = field(guide.sha256, sha256Pattern, '交接说明 designGuide.sha256')
    expectedMembers += Object.keys(guide).length
    statements.designGuide = { sha256: guideSha256 }
  }

  const declared = new Set<string>()
  for (const [index, item] of root.screens.entries()) {
    const label = `screens[${index}]`
    const screen = record(item, label, ['screenId', ...categories, 'decision'])
    const screenId = field(screen.screenId, ID_PATTERN, `${label}.screenId`)
    if (declared.has(screenId)) throw new HandoffNotesError(`交接说明包含重复画板：${screenId}`)
    declared.add(screenId)
    const memberCount = Object.keys(screen).length
    if (memberCount === 1) throw new HandoffNotesError(`${label} 必须提供需求、交互状态或决策声明`)
    expectedMembers += memberCount
    for (const category of categories) {
      if (!Object.hasOwn(screen, category)) continue
      const entries = screen[category]
      if (!Array.isArray(entries) || entries.length === 0) throw new HandoffNotesError(`${label}.${category} 必须为非空数组`)
      const seen = new Set<string>()
      for (const entry of entries) {
        const textEntry = plainText(entry, `${label}.${category}`)
        const trimmed = textEntry.trim()
        if (seen.has(trimmed)) throw new HandoffNotesError(`${label}.${category} 包含重复条目`)
        seen.add(trimmed)
        statements[category].push({ screenId, text: textEntry })
      }
    }
    if (Object.hasOwn(screen, 'decision')) {
      const decisionObj = record(screen.decision, `${label}.decision`, ['status', 'note'])
      expectedMembers += Object.keys(decisionObj).length
      const status = decisionObj.status
      if (typeof status !== 'string' || !(decisionStatuses as readonly string[]).includes(status)) {
        throw new HandoffNotesError(`${label}.decision.status 必须为 approved 或 not-covered`)
      }
      const entry: ScreenDecisionEntry = {
        screenId,
        status: status as ScreenDecisionStatus
      }
      if (Object.hasOwn(decisionObj, 'note')) {
        entry.note = plainText(decisionObj.note, `${label}.decision.note`)
      }
      statements.decisions.push(entry)
    }
  }
  // After shape validation every colon outside a quoted string is a member separator.
  // A larger count detects even duplicate keys written with equivalent JSON escapes.
  let members = 0
  for (const [token] of text.matchAll(/"(?:[^"\\]|\\.)*"|:/g)) {
    if (token === ':' && ++members > expectedMembers) throw new HandoffNotesError('交接说明包含重复字段')
  }

  if (documentId !== document.documentId) throw new HandoffNotesError('交接说明 documentId 不属于所选磁盘稿')
  if (sha256 !== sourceSha256) throw new HandoffNotesError('交接说明与所选磁盘稿的版本不符：原始字节摘要不同')
  const screenIds = new Set(document.screens.map(({ id }) => id))
  for (const id of declared) {
    if (!screenIds.has(id)) throw new HandoffNotesError(`交接说明的画板不存在：${id}`)
  }
  return statements
}
