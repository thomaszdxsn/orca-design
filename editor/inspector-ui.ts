import {
  buildChangeRequest,
  CHANGE_REQUEST_SUFFIX,
  isChangeRequestIntent,
  saveChangeRequest,
  type BuiltChangeRequest
} from './change-request'
import {
  BADGE_TONES,
  BADGE_VARIANTS,
  BORDER_ROLES,
  DENSITY_MODES,
  SURFACE_ROLES,
  TEXT_SIZES,
  TEXT_TONES,
  describeSelectionTarget,
  findElement,
  findNode,
  findScreen,
  isV2Document,
  listSelectionAncestors,
  MAX_DOCUMENT_BYTES,
  type BadgeAppearancePatch,
  type BadgeNode,
  type BadgeTone,
  type BadgeVariant,
  type BorderRole,
  type CardLayoutPatch,
  type CardNode,
  type DensityMode,
  type DesignDocument,
  type SpaceScale,
  type SurfaceRole,
  type TextAppearancePatch,
  type TextNode,
  type TextSize,
  type TextTone
} from './document'
import { sha256Hex } from './export'
import type { FilesSaveAs } from './import'
import { formatByteSize } from './png'

export type InspectorTab = 'props' | 'request'

export type InlineDraft =
  | {
      kind: 'copy'
      documentId: string
      screenId: string
      elementId: string
      elementKind: 'heading' | 'button'
      baseVersion: number
      originalText: string
      text: string
    }
  | {
      kind: 'card'
      documentId: string
      screenId: string
      cardId: string
      baseVersion: number
      baseline?: {
        density: DensityMode | undefined
      }
      original: {
        density: DensityMode
        padding: SpaceScale | null
        gap: SpaceScale | null
        surface: SurfaceRole | null
        border: BorderRole | null
      }
      current: {
        density: DensityMode
        padding: SpaceScale | null
        gap: SpaceScale | null
        surface: SurfaceRole | null
        border: BorderRole | null
      }
    }
  | {
      kind: 'badge'
      documentId: string
      screenId: string
      badgeId: string
      baseVersion: number
      baseline?: {
        tone: BadgeTone | undefined
        variant: BadgeVariant | undefined
        dot: boolean | undefined
      }
      original: { tone: BadgeTone; variant: BadgeVariant; dot: boolean }
      current: { tone: BadgeTone; variant: BadgeVariant; dot: boolean }
    }
  | {
      kind: 'text'
      documentId: string
      screenId: string
      textId: string
      baseVersion: number
      original: { text: string; size: TextSize | null; tone: TextTone | null }
      current: { text: string; size: TextSize | null; tone: TextTone | null }
    }

export type InlineDraftRecoveryReason =
  | 'unverified'
  | 'read_only'
  | 'no_changes'
  | 'document_changed'
  | 'target_deleted'
  | 'screen_changed'
  | 'kind_changed'
  | 'field_conflict'

export type InlineDraftRecoverySnapshot = {
  document: DesignDocument | null
  version: number
  valid: boolean
  readOnly: boolean
}

export type InlineDraftRecoveryBlocked = {
  status: 'blocked'
  reason: InlineDraftRecoveryReason
  conflictingFields?: readonly string[]
  message: string
}

export type InlineDraftRecoveryStatus =
  | { status: 'recoverable' }
  | InlineDraftRecoveryBlocked

export type InlineDraftRebaseResult =
  | { status: 'recoverable'; rebasedDraft: InlineDraft }
  | InlineDraftRecoveryBlocked

export type InspectorRenderState = {
  picking: boolean
  document: DesignDocument | null
  screenId: string
  elementId: string
  version: number
  readOnly: boolean
  busy: boolean
  stale: boolean
  draft: InlineDraft | null
  draftRecovery?: InlineDraftRecoveryStatus | null
  bufferDirty: boolean
  cleanSha256: string | null
  currentBufferSha256: string | null
  cryptoUnavailable: boolean
}

export type InspectorCallbacks = {
  files: FilesSaveAs | undefined
  onDraftChange(next: InlineDraft | null): void
  onConfirmDraft(): void
  onCancelDraft(): void
  onRecoverDraft?(): void
  onResumeLatest(): void
  onClose(): void
  onSelectElement(elementId: string): void
  onOpenAbReview?(): void
  onVerifiedSavedSha256(sha256: string): void
}

export type InspectorControls = {
  sync(state: InspectorRenderState): void
  setPropsFeedback(message: string, tone?: 'muted' | 'success' | 'danger'): void
  resetTransientState(): void
  focusPrimary(): void
  focusRequestIntent(): boolean
  openRequestTab(options?: { focus?: boolean }): void
  attachRequestPane(host: HTMLElement): void
  dockRequestPane(): void
  isOpen(): boolean
  isRequestPaneIn(host: HTMLElement): boolean
}

export const SAVED_CHANGE_REQUEST_STATUS =
  '已另存本地修改单（仅存本地，尚未发送）。不会自动投递；可把修改单和已保存的 .odesign 原稿发给同事，或附到当前 Bot 对话。'

const REQUEST_SAVE_IN_PROGRESS_STATUS = '正在打开保存对话框…'

export type SavedChangeRequestContext = {
  documentId: string
  screenId: string
  elementId: string
  intent: string
  sha256: string
}

export function isSavedChangeRequestStatusCurrent(
  saved: SavedChangeRequestContext | null,
  current: {
    documentId?: string
    screenId: string
    elementId: string
    intent: string
    sha256: string | null
    bufferDirty: boolean
    stale: boolean
  } | null
): boolean {
  if (!saved || !current || current.bufferDirty || current.stale || !current.documentId || !current.sha256) {
    return false
  }
  return (
    saved.documentId === current.documentId &&
    saved.screenId === current.screenId &&
    saved.elementId === current.elementId &&
    saved.intent === current.intent &&
    saved.sha256 === current.sha256
  )
}

const DENSITY_LABELS: Record<DensityMode, string> = {
  compact: '紧凑',
  comfortable: '舒适',
  spacious: '宽松'
}

const SPACE_OPTIONS: { value: '' | SpaceScale; label: string }[] = [
  { value: '', label: '跟随密度' },
  { value: 'none', label: '无 (0)' },
  { value: 'xs', label: '极小' },
  { value: 'sm', label: '小' },
  { value: 'md', label: '中' },
  { value: 'lg', label: '大' },
  { value: 'xl', label: '超大' }
]

const SURFACE_LABELS: Record<SurfaceRole, string> = {
  transparent: '透明',
  canvas: '画布底色',
  surface: '主表面',
  muted: '浅底表面',
  'accent-soft': '主题浅底'
}

const BORDER_LABELS: Record<BorderRole, string> = {
  none: '无',
  subtle: '细线',
  default: '默认',
  strong: '强调',
  accent: '主题色'
}

const BADGE_TONE_LABELS: Record<BadgeTone, string> = {
  neutral: '中性',
  accent: '强调',
  success: '成功',
  warning: '警告',
  danger: '危险',
  info: '信息'
}

const BADGE_VARIANT_LABELS: Record<BadgeVariant, string> = {
  soft: '柔和',
  outline: '描边',
  solid: '实心'
}

const TEXT_SIZE_LABELS: Record<TextSize, string> = {
  xs: '极小',
  sm: '小',
  md: '中',
  lg: '大'
}

const TEXT_TONE_LABELS: Record<TextTone, string> = {
  default: '默认',
  muted: '次要',
  subtle: '更淡',
  accent: '强调',
  success: '成功',
  warning: '警告',
  danger: '危险',
  info: '信息'
}

export function isInlineDraftModified(draft: InlineDraft | null): boolean {
  if (!draft) return false
  if (draft.kind === 'copy') {
    return draft.text !== draft.originalText
  }
  if (draft.kind === 'badge') {
    return (
      draft.current.tone !== draft.original.tone ||
      draft.current.variant !== draft.original.variant ||
      draft.current.dot !== draft.original.dot
    )
  }
  if (draft.kind === 'text') {
    return (
      draft.current.text !== draft.original.text ||
      draft.current.size !== draft.original.size ||
      draft.current.tone !== draft.original.tone
    )
  }
  return (
    draft.current.density !== draft.original.density ||
    draft.current.padding !== draft.original.padding ||
    draft.current.gap !== draft.original.gap ||
    draft.current.surface !== draft.original.surface ||
    draft.current.border !== draft.original.border
  )
}

export function cardPatchFromDraft(draft: Extract<InlineDraft, { kind: 'card' }>): CardLayoutPatch {
  const patch: CardLayoutPatch = {}
  if (draft.current.density !== draft.original.density) {
    patch.density = draft.current.density
  }
  if (draft.current.padding !== draft.original.padding) {
    patch.padding = draft.current.padding
  }
  if (draft.current.gap !== draft.original.gap) {
    patch.gap = draft.current.gap
  }
  if (draft.current.surface !== draft.original.surface) {
    patch.surface = draft.current.surface
  }
  if (draft.current.border !== draft.original.border) {
    patch.border = draft.current.border
  }
  return patch
}

export function badgePatchFromDraft(draft: Extract<InlineDraft, { kind: 'badge' }>): BadgeAppearancePatch {
  const patch: BadgeAppearancePatch = {}
  if (draft.current.tone !== draft.original.tone) {
    patch.tone = draft.current.tone
  }
  if (draft.current.variant !== draft.original.variant) {
    patch.variant = draft.current.variant
  }
  if (draft.current.dot !== draft.original.dot) {
    patch.dot = draft.current.dot
  }
  return patch
}

export function textPatchFromDraft(draft: Extract<InlineDraft, { kind: 'text' }>): TextAppearancePatch {
  const patch: TextAppearancePatch = {}
  if (draft.current.text !== draft.original.text) {
    patch.text = draft.current.text
  }
  if (draft.current.size !== draft.original.size) {
    patch.size = draft.current.size
  }
  if (draft.current.tone !== draft.original.tone) {
    patch.tone = draft.current.tone
  }
  return patch
}

export function inlineDraftTargetId(draft: InlineDraft): string {
  if (draft.kind === 'copy') return draft.elementId
  if (draft.kind === 'card') return draft.cardId
  if (draft.kind === 'badge') return draft.badgeId
  return draft.textId
}

const RECOVERY_BLOCKED_MESSAGES: Record<Exclude<InlineDraftRecoveryReason, 'field_conflict'>, string> = {
  no_changes: '当前没有可恢复的未确认修改。',
  unverified: '最新版设计稿无效或尚未完成校验，暂不能恢复草稿。',
  read_only: '当前文档为只读，不能恢复草稿。',
  document_changed: '设计稿已更换为另一份文档，不能恢复旧草稿。',
  target_deleted: '原目标元素在最新版中已删除，不能恢复草稿。',
  screen_changed: '原目标元素已迁移到其他画板，不能恢复草稿。',
  kind_changed: '原目标元素类型已变更，不能恢复草稿。'
}

const CARD_FIELD_LABELS: Record<keyof CardLayoutPatch, string> = {
  density: '卡片密度',
  padding: '内边距',
  gap: '内部间距',
  surface: '表面层级',
  border: '边框'
}

const BADGE_FIELD_LABELS: Record<keyof BadgeAppearancePatch, string> = {
  tone: '色调',
  variant: '外观',
  dot: '状态圆点'
}

const TEXT_FIELD_LABELS: Record<keyof TextAppearancePatch, string> = {
  text: '文案',
  size: '字号',
  tone: '色调'
}

function blockedRecovery(
  reason: Exclude<InlineDraftRecoveryReason, 'field_conflict'>
): InlineDraftRecoveryBlocked {
  return { status: 'blocked', reason, message: RECOVERY_BLOCKED_MESSAGES[reason] }
}

function conflictRecovery(
  conflictingFields: readonly string[],
  labels: readonly string[]
): InlineDraftRecoveryBlocked {
  const detail = labels.length > 0 ? `（${labels.join('、')}）` : ''
  return {
    status: 'blocked',
    reason: 'field_conflict',
    conflictingFields,
    message: `目标元素的同一属性${detail}已被外部修改，不能恢复草稿。`
  }
}

type ResolvedRecoveryTarget =
  | { ok: false; blocked: InlineDraftRecoveryBlocked }
  | { ok: true; kind: 'copy'; draft: Extract<InlineDraft, { kind: 'copy' }>; text: string }
  | { ok: true; kind: 'card'; draft: Extract<InlineDraft, { kind: 'card' }>; node: CardNode; patch: CardLayoutPatch }
  | { ok: true; kind: 'badge'; draft: Extract<InlineDraft, { kind: 'badge' }>; node: BadgeNode; patch: BadgeAppearancePatch }
  | { ok: true; kind: 'text'; draft: Extract<InlineDraft, { kind: 'text' }>; node: TextNode; patch: TextAppearancePatch }

function resolveRecoveryTarget(
  draft: InlineDraft | null,
  latest: InlineDraftRecoverySnapshot
): ResolvedRecoveryTarget {
  if (!draft || !isInlineDraftModified(draft)) return { ok: false, blocked: blockedRecovery('no_changes') }
  if (!latest.valid || !latest.document) return { ok: false, blocked: blockedRecovery('unverified') }
  if (latest.readOnly) return { ok: false, blocked: blockedRecovery('read_only') }
  if (latest.document.documentId !== draft.documentId) {
    return { ok: false, blocked: blockedRecovery('document_changed') }
  }

  if (draft.kind === 'copy') {
    const found = findElement(latest.document, draft.elementId)
    if (!found) return { ok: false, blocked: blockedRecovery('target_deleted') }
    if (found.screen.id !== draft.screenId) return { ok: false, blocked: blockedRecovery('screen_changed') }
    if (found.element.kind !== draft.elementKind) return { ok: false, blocked: blockedRecovery('kind_changed') }
    if (found.element.text !== draft.originalText) {
      return { ok: false, blocked: conflictRecovery(['text'], ['文案']) }
    }
    return { ok: true, kind: 'copy', draft, text: found.element.text }
  }

  const targetId = inlineDraftTargetId(draft)
  if (!isV2Document(latest.document)) {
    const flat = findElement(latest.document, targetId)
    if (!flat) return { ok: false, blocked: blockedRecovery('target_deleted') }
    return { ok: false, blocked: blockedRecovery(flat.screen.id !== draft.screenId ? 'screen_changed' : 'kind_changed') }
  }

  const found = findNode(latest.document, targetId)
  if (!found) return { ok: false, blocked: blockedRecovery('target_deleted') }
  if (found.screen.id !== draft.screenId) return { ok: false, blocked: blockedRecovery('screen_changed') }

  if (draft.kind === 'card') {
    if (found.node.kind !== 'card') return { ok: false, blocked: blockedRecovery('kind_changed') }
    const node = found.node
    const patch = cardPatchFromDraft(draft)
    const conflicts: (keyof CardLayoutPatch)[] = []
    if ('density' in patch && node.density !== (draft.baseline ? draft.baseline.density : draft.original.density)) {
      conflicts.push('density')
    }
    if ('padding' in patch && (node.padding ?? null) !== draft.original.padding) conflicts.push('padding')
    if ('gap' in patch && (node.gap ?? null) !== draft.original.gap) conflicts.push('gap')
    if ('surface' in patch && (node.surface ?? null) !== draft.original.surface) conflicts.push('surface')
    if ('border' in patch && (node.border ?? null) !== draft.original.border) conflicts.push('border')
    if (conflicts.length > 0) {
      return { ok: false, blocked: conflictRecovery(conflicts, conflicts.map((f) => CARD_FIELD_LABELS[f])) }
    }
    return { ok: true, kind: 'card', draft, node, patch }
  }

  if (draft.kind === 'badge') {
    if (found.node.kind !== 'badge') return { ok: false, blocked: blockedRecovery('kind_changed') }
    const node = found.node
    const patch = badgePatchFromDraft(draft)
    const conflicts: (keyof BadgeAppearancePatch)[] = []
    if ('tone' in patch && node.tone !== (draft.baseline ? draft.baseline.tone : draft.original.tone)) {
      conflicts.push('tone')
    }
    if ('variant' in patch && node.variant !== (draft.baseline ? draft.baseline.variant : draft.original.variant)) {
      conflicts.push('variant')
    }
    if ('dot' in patch && node.dot !== (draft.baseline ? draft.baseline.dot : draft.original.dot)) {
      conflicts.push('dot')
    }
    if (conflicts.length > 0) {
      return { ok: false, blocked: conflictRecovery(conflicts, conflicts.map((f) => BADGE_FIELD_LABELS[f])) }
    }
    return { ok: true, kind: 'badge', draft, node, patch }
  }

  if (found.node.kind !== 'text') return { ok: false, blocked: blockedRecovery('kind_changed') }
  const node = found.node
  const patch = textPatchFromDraft(draft)
  const conflicts: (keyof TextAppearancePatch)[] = []
  if ('text' in patch && node.text !== draft.original.text) conflicts.push('text')
  if ('size' in patch && (node.size ?? null) !== draft.original.size) conflicts.push('size')
  if ('tone' in patch && (node.tone ?? null) !== draft.original.tone) conflicts.push('tone')
  if (conflicts.length > 0) {
    return { ok: false, blocked: conflictRecovery(conflicts, conflicts.map((f) => TEXT_FIELD_LABELS[f])) }
  }
  return { ok: true, kind: 'text', draft, node, patch }
}

export function assessInlineDraftRecovery(
  draft: InlineDraft | null,
  latest: InlineDraftRecoverySnapshot
): InlineDraftRecoveryStatus {
  const resolved = resolveRecoveryTarget(draft, latest)
  return resolved.ok ? { status: 'recoverable' } : resolved.blocked
}

export function rebaseInlineDraftForRecovery(
  draft: InlineDraft | null,
  latest: InlineDraftRecoverySnapshot
): InlineDraftRebaseResult {
  const resolved = resolveRecoveryTarget(draft, latest)
  if (!resolved.ok) return resolved.blocked

  if (resolved.kind === 'copy') {
    return {
      status: 'recoverable',
      rebasedDraft: {
        ...resolved.draft,
        baseVersion: latest.version,
        originalText: resolved.text
      }
    }
  }

  if (resolved.kind === 'card') {
    const { node, patch } = resolved
    const nextOriginal = {
      density: (node.density ?? 'comfortable') as DensityMode,
      padding: (node.padding ?? null) as SpaceScale | null,
      gap: (node.gap ?? null) as SpaceScale | null,
      surface: (node.surface ?? null) as SurfaceRole | null,
      border: (node.border ?? null) as BorderRole | null
    }
    return {
      status: 'recoverable',
      rebasedDraft: {
        kind: 'card',
        documentId: resolved.draft.documentId,
        screenId: resolved.draft.screenId,
        cardId: resolved.draft.cardId,
        baseVersion: latest.version,
        baseline: { density: node.density },
        original: nextOriginal,
        current: {
          density: 'density' in patch && patch.density !== undefined ? patch.density : nextOriginal.density,
          padding: 'padding' in patch && patch.padding !== undefined ? patch.padding : nextOriginal.padding,
          gap: 'gap' in patch && patch.gap !== undefined ? patch.gap : nextOriginal.gap,
          surface: 'surface' in patch && patch.surface !== undefined ? patch.surface : nextOriginal.surface,
          border: 'border' in patch && patch.border !== undefined ? patch.border : nextOriginal.border
        }
      }
    }
  }

  if (resolved.kind === 'badge') {
    const { node, patch } = resolved
    const nextOriginal = {
      tone: (node.tone ?? 'neutral') as BadgeTone,
      variant: (node.variant ?? 'soft') as BadgeVariant,
      dot: node.dot === true
    }
    return {
      status: 'recoverable',
      rebasedDraft: {
        kind: 'badge',
        documentId: resolved.draft.documentId,
        screenId: resolved.draft.screenId,
        badgeId: resolved.draft.badgeId,
        baseVersion: latest.version,
        baseline: { tone: node.tone, variant: node.variant, dot: node.dot },
        original: nextOriginal,
        current: {
          tone: 'tone' in patch && patch.tone !== undefined ? patch.tone : nextOriginal.tone,
          variant: 'variant' in patch && patch.variant !== undefined ? patch.variant : nextOriginal.variant,
          dot: 'dot' in patch && patch.dot !== undefined ? patch.dot : nextOriginal.dot
        }
      }
    }
  }

  const { node, patch } = resolved
  const nextOriginal = {
    text: node.text,
    size: (node.size ?? null) as TextSize | null,
    tone: (node.tone ?? null) as TextTone | null
  }
  return {
    status: 'recoverable',
    rebasedDraft: {
      kind: 'text',
      documentId: resolved.draft.documentId,
      screenId: resolved.draft.screenId,
      textId: resolved.draft.textId,
      baseVersion: latest.version,
      original: nextOriginal,
      current: {
        text: 'text' in patch && patch.text !== undefined ? patch.text : nextOriginal.text,
        size: 'size' in patch && patch.size !== undefined ? patch.size : nextOriginal.size,
        tone: 'tone' in patch && patch.tone !== undefined ? patch.tone : nextOriginal.tone
      }
    }
  }
}

export function mountSelectionInspector(
  container: HTMLElement,
  callbacks: InspectorCallbacks
): InspectorControls {
  const panel = document.createElement('aside')
  panel.className = 'inspector'
  panel.setAttribute('data-role', 'inspector')
  panel.setAttribute('aria-label', '选区属性与修改单')
  panel.hidden = true
  panel.dataset.stale = 'false'

  const spaceOptionHtml = SPACE_OPTIONS.map(
    (opt) => `<option value="${opt.value}">${opt.label}</option>`
  ).join('')
  const surfaceOptionHtml = [
    '<option value="">跟随默认</option>',
    ...SURFACE_ROLES.map((role) => `<option value="${role}">${SURFACE_LABELS[role]}</option>`)
  ].join('')
  const borderOptionHtml = [
    '<option value="">跟随默认</option>',
    ...BORDER_ROLES.map((role) => `<option value="${role}">${BORDER_LABELS[role]}</option>`)
  ].join('')
  const densityButtonsHtml = DENSITY_MODES.map(
    (mode) =>
      `<button type="button" class="seg-btn" data-card-density="${mode}" aria-pressed="false">${DENSITY_LABELS[mode]}</button>`
  ).join('')
  const badgeToneOptionsHtml = BADGE_TONES.map(
    (tone) => `<option value="${tone}">${BADGE_TONE_LABELS[tone]}</option>`
  ).join('')
  const badgeVariantButtonsHtml = BADGE_VARIANTS.map(
    (variant) =>
      `<button type="button" class="seg-btn" data-badge-variant="${variant}" aria-pressed="false">${BADGE_VARIANT_LABELS[variant]}</button>`
  ).join('')
  const textSizeOptionHtml = [
    '<option value="">跟随默认</option>',
    ...TEXT_SIZES.map((size) => `<option value="${size}">${TEXT_SIZE_LABELS[size]}</option>`)
  ].join('')
  const textToneOptionHtml = [
    '<option value="">跟随默认</option>',
    ...TEXT_TONES.map((tone) => `<option value="${tone}">${TEXT_TONE_LABELS[tone]}</option>`)
  ].join('')

  panel.innerHTML = `
    <div class="inspector-head">
      <div class="inspector-title-group">
        <strong class="inspector-title" data-inspector="selection-name"></strong>
        <span class="inspector-sub" data-inspector="selection-sub"></span>
        <nav class="inspector-path" data-inspector="selection-path" aria-label="选区层级" hidden></nav>
      </div>
      <div class="inspector-head-actions">
        <button type="button" class="inspector-ab-btn" data-inspector="open-ab-review" title="对当前选区载入两份局部候选进行 A/B 评审">A/B 评审</button>
        <button type="button" class="icon-btn" data-inspector="close" aria-label="关闭选区面板" title="关闭选区面板">×</button>
      </div>
    </div>
    <div class="inspector-tabs" role="tablist" aria-label="选区操作">
      <button type="button" class="inspector-tab" role="tab" data-inspector-tab="props" aria-selected="true">属性</button>
      <button type="button" class="inspector-tab" role="tab" data-inspector-tab="request" aria-selected="false">提修改</button>
    </div>
    <div class="inspector-body">
      <div class="inspector-section" data-inspector-panel="props">
        <div class="inspector-group" data-inspector="copy-group" hidden>
          <label class="field-block">
            <span class="field-label" data-inspector="copy-label">文案</span>
            <input type="text" data-inspector="copy-input" />
          </label>
        </div>
        <div class="inspector-group" data-inspector="text-group" hidden>
          <label class="field-block">
            <span class="field-label">字号</span>
            <select data-inspector="text-size">${textSizeOptionHtml}</select>
          </label>
          <label class="field-block">
            <span class="field-label">色调</span>
            <select data-inspector="text-tone">${textToneOptionHtml}</select>
          </label>
        </div>
        <div class="inspector-group" data-inspector="card-group" hidden>
          <div class="field-block">
            <span class="field-label">卡片密度</span>
            <div class="seg-group" role="group" aria-label="卡片密度">${densityButtonsHtml}</div>
          </div>
          <label class="field-block">
            <span class="field-label">内边距</span>
            <select data-inspector="card-padding">${spaceOptionHtml}</select>
          </label>
          <label class="field-block">
            <span class="field-label">内部间距</span>
            <select data-inspector="card-gap">${spaceOptionHtml}</select>
          </label>
          <label class="field-block">
            <span class="field-label">表面层级</span>
            <select data-inspector="card-surface">${surfaceOptionHtml}</select>
          </label>
          <label class="field-block">
            <span class="field-label">边框</span>
            <select data-inspector="card-border">${borderOptionHtml}</select>
          </label>
        </div>
        <div class="inspector-group" data-inspector="badge-group" hidden>
          <label class="field-block">
            <span class="field-label">色调</span>
            <select data-inspector="badge-tone">${badgeToneOptionsHtml}</select>
          </label>
          <div class="field-block">
            <span class="field-label">外观</span>
            <div class="seg-group" role="group" aria-label="徽标外观">${badgeVariantButtonsHtml}</div>
          </div>
          <label class="field-check">
            <input type="checkbox" data-inspector="badge-dot" />
            <span class="field-label">状态圆点</span>
          </label>
        </div>
        <div class="inspector-empty" data-inspector="unsupported-group" hidden>
          <p class="hint">此元素暂不支持直接改属性。可切换到「提修改」，另存本地修改单用于手动交接。</p>
          <button type="button" class="btn-secondary" data-inspector="go-request">去提修改</button>
        </div>
      </div>

      <div class="inspector-section" data-inspector-panel="request" hidden>
        <div data-inspector="request-pane">
          <div class="request-banner">
            <p class="hint" data-inspector="request-hint">另存本地修改单（<code>${CHANGE_REQUEST_SUFFIX}</code>），<strong>仅存本地、不自动发送</strong>。</p>
            <p class="inspector-status" data-inspector="request-status" role="status"></p>
          </div>
          <div class="inspector-alert" data-inspector="request-guard" hidden>
            <p class="inspector-alert-text" data-inspector="request-guard-text"></p>
            <div class="inspector-verify" data-inspector="verify-box" hidden>
              <label class="file-chip">
                <span>选择刚保存的 .odesign 核对一致</span>
                <input type="file" accept=".odesign" data-inspector="verify-file" />
              </label>
              <p class="inspector-status" data-inspector="verify-status" role="status"></p>
            </div>
          </div>
          <label class="field-block">
            <span class="field-label">想怎么改？</span>
            <textarea data-inspector="request-intent" rows="3" placeholder="例如：把这个状态卡片调得更紧凑，并把主要操作移到标题旁"></textarea>
          </label>
          <div class="inspector-actions">
            <button type="button" class="btn-primary" data-inspector="request-save" disabled>另存修改单</button>
          </div>
        </div>
      </div>
    </div>
    <div class="inspector-footer" data-inspector="props-footer" hidden>
      <p class="inspector-status" data-inspector="props-status" role="status"></p>
      <div class="inspector-actions">
        <button type="button" class="btn-secondary" data-inspector="props-cancel" disabled>取消</button>
        <button type="button" class="btn-primary" data-inspector="props-confirm" disabled>确认写入缓冲</button>
      </div>
      <button type="button" class="btn-primary" data-inspector="props-recover" hidden>基于最新版恢复草稿</button>
      <button type="button" class="btn-secondary" data-inspector="props-resume" hidden>放弃草稿并使用最新版</button>
    </div>
  `
  container.append(panel)

  const selectionNameEl = panel.querySelector<HTMLElement>('[data-inspector="selection-name"]')!
  const selectionSubEl = panel.querySelector<HTMLElement>('[data-inspector="selection-sub"]')!
  const selectionPathEl = panel.querySelector<HTMLElement>('[data-inspector="selection-path"]')!
  const openAbReviewBtn = panel.querySelector<HTMLButtonElement>('[data-inspector="open-ab-review"]')!
  const closeBtn = panel.querySelector<HTMLButtonElement>('[data-inspector="close"]')!
  const tabPropsBtn = panel.querySelector<HTMLButtonElement>('[data-inspector-tab="props"]')!
  const tabRequestBtn = panel.querySelector<HTMLButtonElement>('[data-inspector-tab="request"]')!
  const inspectorBody = panel.querySelector<HTMLElement>('.inspector-body')!
  const propsPanel = panel.querySelector<HTMLElement>('[data-inspector-panel="props"]')!
  const requestPanel = panel.querySelector<HTMLElement>('[data-inspector-panel="request"]')!
  const requestPane = panel.querySelector<HTMLElement>('[data-inspector="request-pane"]')!

  const copyGroup = panel.querySelector<HTMLElement>('[data-inspector="copy-group"]')!
  const copyLabel = panel.querySelector<HTMLElement>('[data-inspector="copy-label"]')!
  const copyInput = panel.querySelector<HTMLInputElement>('[data-inspector="copy-input"]')!
  const cardGroup = panel.querySelector<HTMLElement>('[data-inspector="card-group"]')!
  const densityButtons = Array.from(panel.querySelectorAll<HTMLButtonElement>('[data-card-density]'))
  const cardPaddingSelect = panel.querySelector<HTMLSelectElement>('[data-inspector="card-padding"]')!
  const cardGapSelect = panel.querySelector<HTMLSelectElement>('[data-inspector="card-gap"]')!
  const cardSurfaceSelect = panel.querySelector<HTMLSelectElement>('[data-inspector="card-surface"]')!
  const cardBorderSelect = panel.querySelector<HTMLSelectElement>('[data-inspector="card-border"]')!
  const badgeGroup = panel.querySelector<HTMLElement>('[data-inspector="badge-group"]')!
  const badgeToneSelect = panel.querySelector<HTMLSelectElement>('[data-inspector="badge-tone"]')!
  const badgeVariantButtons = Array.from(panel.querySelectorAll<HTMLButtonElement>('[data-badge-variant]'))
  const badgeDotInput = panel.querySelector<HTMLInputElement>('[data-inspector="badge-dot"]')!
  const textGroup = panel.querySelector<HTMLElement>('[data-inspector="text-group"]')!
  const textSizeSelect = panel.querySelector<HTMLSelectElement>('[data-inspector="text-size"]')!
  const textToneSelect = panel.querySelector<HTMLSelectElement>('[data-inspector="text-tone"]')!
  const unsupportedGroup = panel.querySelector<HTMLElement>('[data-inspector="unsupported-group"]')!
  const goRequestBtn = panel.querySelector<HTMLButtonElement>('[data-inspector="go-request"]')!
  const propsFooter = panel.querySelector<HTMLElement>('[data-inspector="props-footer"]')!
  const propsStatus = panel.querySelector<HTMLElement>('[data-inspector="props-status"]')!
  const propsCancelBtn = panel.querySelector<HTMLButtonElement>('[data-inspector="props-cancel"]')!
  const propsConfirmBtn = panel.querySelector<HTMLButtonElement>('[data-inspector="props-confirm"]')!
  const propsRecoverBtn = panel.querySelector<HTMLButtonElement>('[data-inspector="props-recover"]')!
  const propsResumeBtn = panel.querySelector<HTMLButtonElement>('[data-inspector="props-resume"]')!

  const requestHint = panel.querySelector<HTMLElement>('[data-inspector="request-hint"]')!
  const requestGuard = panel.querySelector<HTMLElement>('[data-inspector="request-guard"]')!
  const requestGuardText = panel.querySelector<HTMLElement>('[data-inspector="request-guard-text"]')!
  const verifyBox = panel.querySelector<HTMLElement>('[data-inspector="verify-box"]')!
  const verifyFileInput = panel.querySelector<HTMLInputElement>('[data-inspector="verify-file"]')!
  const verifyStatus = panel.querySelector<HTMLElement>('[data-inspector="verify-status"]')!
  const requestIntent = panel.querySelector<HTMLTextAreaElement>('[data-inspector="request-intent"]')!
  const requestSaveBtn = panel.querySelector<HTMLButtonElement>('[data-inspector="request-save"]')!
  const requestStatus = panel.querySelector<HTMLElement>('[data-inspector="request-status"]')!

  let activeTab: InspectorTab = 'props'
  let propsEditable = false
  let latest: InspectorRenderState | null = null
  let lastSelectionKey = ''
  let propsFeedbackMessage = ''
  let propsFeedbackTone: 'muted' | 'success' | 'danger' = 'muted'
  let verifyRevision = 0
  let activeSaveGeneration = 0
  let savedRequestContext: SavedChangeRequestContext | null = null
  let requestSaveGeneration = 0

  function isSavingCurrentRequest(): boolean {
    return activeSaveGeneration !== 0 && activeSaveGeneration === requestSaveGeneration
  }

  function syncPropsFooterVisibility() {
    propsFooter.hidden = activeTab !== 'props' || !propsEditable
  }

  function setTab(tab: InspectorTab) {
    activeTab = tab
    tabPropsBtn.setAttribute('aria-selected', String(tab === 'props'))
    tabRequestBtn.setAttribute('aria-selected', String(tab === 'request'))
    propsPanel.hidden = tab !== 'props'
    requestPanel.hidden = tab !== 'request'
    syncPropsFooterVisibility()
  }

  function dockRequestPane() {
    if (requestPane.parentElement !== requestPanel) {
      requestPanel.append(requestPane)
    }
  }

  function attachRequestPane(host: HTMLElement) {
    if (host === requestPanel) {
      dockRequestPane()
      return
    }
    host.append(requestPane)
  }

  function currentCardNode(state: InspectorRenderState): CardNode | undefined {
    if (!state.document || !isV2Document(state.document)) return undefined
    const found = findNode(state.document, state.elementId)
    if (!found || found.screen.id !== state.screenId || found.node.kind !== 'card') return undefined
    return found.node
  }

  function currentBadgeNode(state: InspectorRenderState): BadgeNode | undefined {
    if (!state.document || !isV2Document(state.document)) return undefined
    const found = findNode(state.document, state.elementId)
    if (!found || found.screen.id !== state.screenId || found.node.kind !== 'badge') return undefined
    return found.node
  }

  function currentTextNode(state: InspectorRenderState): TextNode | undefined {
    if (!state.document || !isV2Document(state.document)) return undefined
    const found = findNode(state.document, state.elementId)
    if (!found || found.screen.id !== state.screenId || found.node.kind !== 'text') return undefined
    return found.node
  }

  function ensureCardDraft(state: InspectorRenderState): Extract<InlineDraft, { kind: 'card' }> | null {
    if (!state.document) return null
    if (
      state.draft?.kind === 'card' &&
      state.draft.documentId === state.document.documentId &&
      state.draft.cardId === state.elementId &&
      state.draft.screenId === state.screenId
    ) {
      return {
        ...state.draft,
        baseline: state.draft.baseline ? { ...state.draft.baseline } : undefined,
        original: { ...state.draft.original },
        current: { ...state.draft.current }
      }
    }
    const card = currentCardNode(state)
    if (!card) return null
    const original = {
      density: (card.density ?? 'comfortable') as DensityMode,
      padding: (card.padding ?? null) as SpaceScale | null,
      gap: (card.gap ?? null) as SpaceScale | null,
      surface: (card.surface ?? null) as SurfaceRole | null,
      border: (card.border ?? null) as BorderRole | null
    }
    return {
      kind: 'card',
      documentId: state.document.documentId,
      screenId: state.screenId,
      cardId: card.id,
      baseVersion: state.version,
      baseline: { density: card.density },
      original,
      current: { ...original }
    }
  }

  function ensureBadgeDraft(state: InspectorRenderState): Extract<InlineDraft, { kind: 'badge' }> | null {
    if (!state.document) return null
    if (
      state.draft?.kind === 'badge' &&
      state.draft.documentId === state.document.documentId &&
      state.draft.badgeId === state.elementId &&
      state.draft.screenId === state.screenId
    ) {
      return {
        ...state.draft,
        baseline: state.draft.baseline ? { ...state.draft.baseline } : undefined,
        original: { ...state.draft.original },
        current: { ...state.draft.current }
      }
    }
    const badge = currentBadgeNode(state)
    if (!badge) return null
    const original = {
      tone: (badge.tone ?? 'neutral') as BadgeTone,
      variant: (badge.variant ?? 'soft') as BadgeVariant,
      dot: badge.dot === true
    }
    return {
      kind: 'badge',
      documentId: state.document.documentId,
      screenId: state.screenId,
      badgeId: badge.id,
      baseVersion: state.version,
      baseline: {
        tone: badge.tone,
        variant: badge.variant,
        dot: badge.dot
      },
      original,
      current: { ...original }
    }
  }

  function ensureTextDraft(state: InspectorRenderState): Extract<InlineDraft, { kind: 'text' }> | null {
    if (!state.document) return null
    if (
      state.draft?.kind === 'text' &&
      state.draft.documentId === state.document.documentId &&
      state.draft.textId === state.elementId &&
      state.draft.screenId === state.screenId
    ) {
      return {
        ...state.draft,
        original: { ...state.draft.original },
        current: { ...state.draft.current }
      }
    }
    const textNode = currentTextNode(state)
    if (!textNode) return null
    const original = {
      text: textNode.text,
      size: (textNode.size ?? null) as TextSize | null,
      tone: (textNode.tone ?? null) as TextTone | null
    }
    return {
      kind: 'text',
      documentId: state.document.documentId,
      screenId: state.screenId,
      textId: textNode.id,
      baseVersion: state.version,
      original,
      current: { ...original }
    }
  }

  function updateRequestSaveAvailability() {
    const state = latest
    if (!state || !state.document || !state.elementId) {
      requestIntent.disabled = true
      requestSaveBtn.disabled = true
      return
    }
    const savingCurrent = isSavingCurrentRequest()
    requestIntent.disabled = state.busy || savingCurrent
    const hasDraft = isInlineDraftModified(state.draft)
    const blocked =
      state.busy ||
      savingCurrent ||
      state.stale ||
      hasDraft ||
      state.bufferDirty ||
      state.cryptoUnavailable ||
      !state.cleanSha256 ||
      !callbacks.files ||
      !isChangeRequestIntent(requestIntent.value)
    requestSaveBtn.disabled = blocked
  }

  function snapshotRequestContext(state: InspectorRenderState): SavedChangeRequestContext | null {
    if (!state.document || !state.elementId || !state.cleanSha256) return null
    return {
      documentId: state.document.documentId,
      screenId: state.screenId,
      elementId: state.elementId,
      intent: requestIntent.value.trim(),
      sha256: state.cleanSha256
    }
  }

  function currentStatusContext(state: InspectorRenderState) {
    return {
      documentId: state.document?.documentId,
      screenId: state.screenId,
      elementId: state.elementId,
      intent: requestIntent.value.trim(),
      sha256: state.cleanSha256,
      bufferDirty: state.bufferDirty,
      stale: state.stale
    }
  }

  function setRequestStatusText(text: string) {
    requestStatus.textContent = text
    requestHint.hidden = savedRequestContext !== null && text === SAVED_CHANGE_REQUEST_STATUS
  }

  function withdrawStaleSavedStatus(state: InspectorRenderState) {
    if (isSavedChangeRequestStatusCurrent(savedRequestContext, currentStatusContext(state))) return
    savedRequestContext = null
    if (requestStatus.textContent === SAVED_CHANGE_REQUEST_STATUS) {
      setRequestStatusText('')
    } else {
      requestHint.hidden = false
    }
  }

  function clearInProgressStatusIfNeeded() {
    if (requestStatus.textContent === REQUEST_SAVE_IN_PROGRESS_STATUS) {
      setRequestStatusText('')
    }
  }

  function sync(state: InspectorRenderState) {
    latest = state
    const shouldShow =
      state.picking &&
      state.document !== null &&
      state.elementId !== '' &&
      findElement(state.document, state.elementId)?.screen.id === state.screenId

    if (!shouldShow || !state.document) {
      if (!panel.hidden || activeSaveGeneration !== 0) {
        requestSaveGeneration += 1
        activeSaveGeneration = 0
      }
      savedRequestContext = null
      requestIntent.value = ''
      setRequestStatusText('')
      verifyStatus.textContent = ''
      propsCancelBtn.disabled = true
      propsConfirmBtn.disabled = true
      propsRecoverBtn.hidden = true
      propsRecoverBtn.disabled = true
      propsResumeBtn.hidden = true
      propsResumeBtn.disabled = true
      propsEditable = false
      propsFooter.hidden = true
      updateRequestSaveAvailability()
      dockRequestPane()
      panel.hidden = true
      panel.dataset.stale = 'false'
      selectionPathEl.hidden = true
      selectionPathEl.replaceChildren()
      lastSelectionKey = ''
      return
    }

    const described = describeSelectionTarget(state.document, state.screenId, state.elementId)
    const screen = findScreen(state.document, state.screenId)
    const found = findElement(state.document, state.elementId)
    const kind = found?.element.kind ?? ''
    const isHeadingButtonCopy = kind === 'heading' || kind === 'button'
    const cardNode = currentCardNode(state)
    const isCardEditable = cardNode !== undefined
    const badgeNode = currentBadgeNode(state)
    const isBadgeEditable = badgeNode !== undefined
    const textNode = currentTextNode(state)
    const isTextEditable = textNode !== undefined
    const isCopyEditable = isHeadingButtonCopy || isTextEditable
    const editable = isHeadingButtonCopy || isCardEditable || isBadgeEditable || isTextEditable
    propsEditable = editable

    const selectionKey = `${state.document.documentId}:${state.screenId}:${state.elementId}`
    if (selectionKey !== lastSelectionKey) {
      lastSelectionKey = selectionKey
      requestSaveGeneration += 1
      activeSaveGeneration = 0
      savedRequestContext = null
      propsFeedbackMessage = ''
      propsFeedbackTone = 'muted'
      requestIntent.value = ''
      setRequestStatusText('')
      verifyStatus.textContent = ''
      setTab(editable ? 'props' : 'request')
    }

    panel.hidden = false
    panel.dataset.stale = String(state.stale)
    const selectionLabel = described?.displayLabel ?? '当前选区'
    selectionNameEl.textContent = selectionLabel
    selectionNameEl.title = selectionLabel
    selectionSubEl.textContent = `${screen?.name ?? ''}${state.readOnly ? ' · 只读' : ''}`
    renderSelectionPath(state.document, state.screenId, state.elementId, selectionLabel)

    copyGroup.hidden = !isCopyEditable
    cardGroup.hidden = !isCardEditable
    badgeGroup.hidden = !isBadgeEditable
    textGroup.hidden = !isTextEditable
    unsupportedGroup.hidden = editable
    syncPropsFooterVisibility()

    const controlsDisabled = state.busy || state.readOnly || state.stale
    const activeDraft =
      state.draft !== null &&
      state.draft.documentId === state.document.documentId &&
      state.draft.screenId === state.screenId &&
      inlineDraftTargetId(state.draft) === state.elementId
        ? state.draft
        : null
    const modified = isInlineDraftModified(activeDraft)

    if (isCopyEditable && found) {
      copyLabel.textContent = kind === 'heading' ? '标题文案' : kind === 'button' ? '按钮文案' : '文案'
      const nextText =
        activeDraft?.kind === 'copy'
          ? activeDraft.text
          : activeDraft?.kind === 'text'
            ? activeDraft.current.text
            : found.element.text
      if (copyInput.value !== nextText) {
        copyInput.value = nextText
      }
      copyInput.disabled = controlsDisabled
    }

    if (isCardEditable && cardNode) {
      const activeValues =
        activeDraft?.kind === 'card'
          ? activeDraft.current
          : {
              density: (cardNode.density ?? 'comfortable') as DensityMode,
              padding: (cardNode.padding ?? null) as SpaceScale | null,
              gap: (cardNode.gap ?? null) as SpaceScale | null,
              surface: (cardNode.surface ?? null) as SurfaceRole | null,
              border: (cardNode.border ?? null) as BorderRole | null
            }
      for (const btn of densityButtons) {
        const mode = btn.dataset.cardDensity as DensityMode
        btn.setAttribute('aria-pressed', String(activeValues.density === mode))
        btn.disabled = controlsDisabled
      }
      const nextPadding = activeValues.padding ?? ''
      if (cardPaddingSelect.value !== nextPadding) {
        cardPaddingSelect.value = nextPadding
      }
      cardPaddingSelect.disabled = controlsDisabled

      const nextGap = activeValues.gap ?? ''
      if (cardGapSelect.value !== nextGap) {
        cardGapSelect.value = nextGap
      }
      cardGapSelect.disabled = controlsDisabled

      const nextSurface = activeValues.surface ?? ''
      if (cardSurfaceSelect.value !== nextSurface) {
        cardSurfaceSelect.value = nextSurface
      }
      cardSurfaceSelect.disabled = controlsDisabled

      const nextBorder = activeValues.border ?? ''
      if (cardBorderSelect.value !== nextBorder) {
        cardBorderSelect.value = nextBorder
      }
      cardBorderSelect.disabled = controlsDisabled
    }

    if (isTextEditable && textNode) {
      const activeValues =
        activeDraft?.kind === 'text'
          ? activeDraft.current
          : {
              text: textNode.text,
              size: (textNode.size ?? null) as TextSize | null,
              tone: (textNode.tone ?? null) as TextTone | null
            }
      const nextSize = activeValues.size ?? ''
      if (textSizeSelect.value !== nextSize) {
        textSizeSelect.value = nextSize
      }
      textSizeSelect.disabled = controlsDisabled
      const nextTone = activeValues.tone ?? ''
      if (textToneSelect.value !== nextTone) {
        textToneSelect.value = nextTone
      }
      textToneSelect.disabled = controlsDisabled
    }

    if (isBadgeEditable && badgeNode) {
      const activeValues =
        activeDraft?.kind === 'badge'
          ? activeDraft.current
          : {
              tone: (badgeNode.tone ?? 'neutral') as BadgeTone,
              variant: (badgeNode.variant ?? 'soft') as BadgeVariant,
              dot: badgeNode.dot === true
            }
      if (badgeToneSelect.value !== activeValues.tone) {
        badgeToneSelect.value = activeValues.tone
      }
      badgeToneSelect.disabled = controlsDisabled
      for (const btn of badgeVariantButtons) {
        const variant = btn.dataset.badgeVariant as BadgeVariant
        btn.setAttribute('aria-pressed', String(activeValues.variant === variant))
        btn.disabled = controlsDisabled
      }
      if (badgeDotInput.checked !== activeValues.dot) {
        badgeDotInput.checked = activeValues.dot
      }
      badgeDotInput.disabled = controlsDisabled
    }

    const canRecover =
      state.stale &&
      !state.readOnly &&
      modified &&
      state.draftRecovery?.status === 'recoverable'
    propsCancelBtn.disabled = state.busy || (!modified && !state.stale)
    propsConfirmBtn.disabled = state.busy || state.readOnly || state.stale || !modified
    propsRecoverBtn.hidden = !canRecover
    propsRecoverBtn.disabled = state.busy || !canRecover
    propsResumeBtn.hidden = !state.stale
    propsResumeBtn.disabled = state.busy

    if (state.stale) {
      if (canRecover) {
        propsStatus.textContent = '文档已被外部更新，未改动你正在调整的属性。可点「基于最新版恢复草稿」重新预览，或放弃草稿并使用最新版。'
      } else if (state.draftRecovery?.status === 'blocked') {
        propsStatus.textContent = `文档已被外部更新：${state.draftRecovery.message}请放弃草稿并使用最新版。`
      } else {
        propsStatus.textContent = '文档已被外部更新，未确认的修改不会覆盖外部版本。请放弃草稿并使用最新版。'
      }
      propsStatus.dataset.tone = 'danger'
    } else if (state.readOnly) {
      propsStatus.textContent = '当前文档为只读，无法写入缓冲。'
      propsStatus.dataset.tone = 'muted'
    } else if (modified) {
      propsStatus.textContent = '局部预览中（尚未写入缓冲）。确认后写入缓冲，取消则恢复原样。'
      propsStatus.dataset.tone = 'muted'
    } else if (propsFeedbackMessage) {
      propsStatus.textContent = propsFeedbackMessage
      propsStatus.dataset.tone = propsFeedbackTone
    } else {
      propsStatus.textContent = '调整后实时预览于画布；确认后写入缓冲，按 Cmd+S 保存到磁盘。'
      propsStatus.dataset.tone = 'muted'
    }

    // Request tab guards
    if (modified) {
      requestGuard.hidden = false
      verifyBox.hidden = true
      requestGuardText.textContent = '当前选区有未确认的属性预览。请先取消预览，或确认写入并按 Cmd+S 保存后再生成修改单，避免读取旧版本。'
    } else if (state.stale) {
      requestGuard.hidden = false
      verifyBox.hidden = true
      requestGuardText.textContent = '当前设计稿已被外部更新，请先恢复到最新版后再生成修改单。'
    } else if (state.bufferDirty) {
      requestGuard.hidden = false
      verifyBox.hidden = false
      requestGuardText.textContent = '本窗口已有写入缓冲的修改，可能尚未保存到磁盘。请先按 Cmd+S 保存，再选择刚保存的 .odesign 核对字节一致（或关闭重开本稿），避免读取旧字节。'
    } else if (state.cryptoUnavailable) {
      requestGuard.hidden = false
      verifyBox.hidden = true
      requestGuardText.textContent = '当前环境无法计算设计稿字节摘要，暂不能生成修改单。'
    } else if (!callbacks.files) {
      requestGuard.hidden = false
      verifyBox.hidden = true
      requestGuardText.textContent = '当前环境不能打开文件保存对话框，无法另存修改单。'
    } else {
      requestGuard.hidden = true
      verifyBox.hidden = true
    }

    openAbReviewBtn.disabled = state.busy || !callbacks.onOpenAbReview
    updateRequestSaveAvailability()
    withdrawStaleSavedStatus(state)
  }

  function openRequestTab(options: { focus?: boolean } = {}) {
    dockRequestPane()
    setTab('request')
    if (options.focus !== false && !panel.hidden) {
      if (!requestIntent.disabled) {
        const bodyRect = inspectorBody.getBoundingClientRect()
        const fieldRect = requestIntent.getBoundingClientRect()
        if (bodyRect.height > 0 && fieldRect.height > 0) {
          if (fieldRect.bottom > bodyRect.bottom) {
            inspectorBody.scrollTop += fieldRect.bottom - bodyRect.bottom + 12
          } else if (fieldRect.top < bodyRect.top) {
            inspectorBody.scrollTop -= bodyRect.top - fieldRect.top + 12
          }
        }
        requestIntent.focus({ preventScroll: true })
      } else {
        tabRequestBtn.focus({ preventScroll: true })
      }
    }
  }

  tabPropsBtn.addEventListener('click', () => setTab('props'))
  tabRequestBtn.addEventListener('click', () => {
    openRequestTab({ focus: true })
  })
  goRequestBtn.addEventListener('click', () => {
    openRequestTab({ focus: true })
  })
  openAbReviewBtn.addEventListener('click', () => {
    callbacks.onOpenAbReview?.()
  })
  closeBtn.addEventListener('click', () => callbacks.onClose())

  function renderSelectionPath(
    documentModel: DesignDocument,
    screenId: string,
    elementId: string,
    currentLabel: string
  ) {
    const ancestors = listSelectionAncestors(documentModel, screenId, elementId)
    selectionPathEl.replaceChildren()
    if (ancestors.length === 0) {
      selectionPathEl.hidden = true
      return
    }
    selectionPathEl.hidden = false
    for (const ancestor of ancestors) {
      const button = globalThis.document.createElement('button')
      button.type = 'button'
      button.className = 'inspector-path-btn'
      button.dataset.inspectorAncestor = ancestor.id
      button.textContent = ancestor.displayLabel
      button.title = ancestor.displayLabel
      button.setAttribute('aria-label', `选中上层：${ancestor.displayLabel}`)
      selectionPathEl.append(button)
      const sep = globalThis.document.createElement('span')
      sep.className = 'inspector-path-sep'
      sep.setAttribute('aria-hidden', 'true')
      sep.textContent = '/'
      selectionPathEl.append(sep)
    }
    const current = globalThis.document.createElement('span')
    current.className = 'inspector-path-current'
    current.setAttribute('aria-current', 'true')
    current.textContent = currentLabel
    current.title = currentLabel
    selectionPathEl.append(current)
  }

  selectionPathEl.addEventListener('click', (event) => {
    const eventTarget = event.target
    if (!(eventTarget instanceof Element)) return
    const button = eventTarget.closest<HTMLButtonElement>('button[data-inspector-ancestor]')
    const ancestorId = button?.dataset.inspectorAncestor
    if (!button || !selectionPathEl.contains(button) || !ancestorId || !latest) return
    if (ancestorId === latest.elementId) return
    callbacks.onSelectElement(ancestorId)
  })

  copyInput.addEventListener('input', () => {
    const state = latest
    if (!state || !state.document || state.readOnly || state.stale || state.busy) return
    const found = findElement(state.document, state.elementId)
    if (!found || found.screen.id !== state.screenId) return
    propsFeedbackMessage = ''
    if (found.element.kind === 'heading' || found.element.kind === 'button') {
      const originalText = found.element.text
      const nextText = copyInput.value
      if (nextText === originalText) {
        callbacks.onDraftChange(null)
        return
      }
      callbacks.onDraftChange({
        kind: 'copy',
        documentId: state.document.documentId,
        screenId: state.screenId,
        elementId: state.elementId,
        elementKind: found.element.kind,
        baseVersion: state.version,
        originalText,
        text: nextText
      })
      return
    }
    if (found.element.kind !== 'text') return
    const draft = ensureTextDraft(state)
    if (!draft) return
    draft.current.text = copyInput.value
    callbacks.onDraftChange(isInlineDraftModified(draft) ? draft : null)
  })

  for (const btn of densityButtons) {
    btn.addEventListener('click', () => {
      const state = latest
      if (!state || state.readOnly || state.stale || state.busy) return
      const draft = ensureCardDraft(state)
      if (!draft) return
      propsFeedbackMessage = ''
      draft.current.density = btn.dataset.cardDensity as DensityMode
      callbacks.onDraftChange(isInlineDraftModified(draft) ? draft : null)
    })
  }

  textSizeSelect.addEventListener('change', () => {
    const state = latest
    if (!state || state.readOnly || state.stale || state.busy) return
    const draft = ensureTextDraft(state)
    if (!draft) return
    propsFeedbackMessage = ''
    draft.current.size = (textSizeSelect.value || null) as TextSize | null
    callbacks.onDraftChange(isInlineDraftModified(draft) ? draft : null)
  })

  textToneSelect.addEventListener('change', () => {
    const state = latest
    if (!state || state.readOnly || state.stale || state.busy) return
    const draft = ensureTextDraft(state)
    if (!draft) return
    propsFeedbackMessage = ''
    draft.current.tone = (textToneSelect.value || null) as TextTone | null
    callbacks.onDraftChange(isInlineDraftModified(draft) ? draft : null)
  })

  cardPaddingSelect.addEventListener('change', () => {
    const state = latest
    if (!state || state.readOnly || state.stale || state.busy) return
    const draft = ensureCardDraft(state)
    if (!draft) return
    propsFeedbackMessage = ''
    draft.current.padding = (cardPaddingSelect.value || null) as SpaceScale | null
    callbacks.onDraftChange(isInlineDraftModified(draft) ? draft : null)
  })

  cardGapSelect.addEventListener('change', () => {
    const state = latest
    if (!state || state.readOnly || state.stale || state.busy) return
    const draft = ensureCardDraft(state)
    if (!draft) return
    propsFeedbackMessage = ''
    draft.current.gap = (cardGapSelect.value || null) as SpaceScale | null
    callbacks.onDraftChange(isInlineDraftModified(draft) ? draft : null)
  })

  cardSurfaceSelect.addEventListener('change', () => {
    const state = latest
    if (!state || state.readOnly || state.stale || state.busy) return
    const draft = ensureCardDraft(state)
    if (!draft) return
    propsFeedbackMessage = ''
    draft.current.surface = (cardSurfaceSelect.value || null) as SurfaceRole | null
    callbacks.onDraftChange(isInlineDraftModified(draft) ? draft : null)
  })

  cardBorderSelect.addEventListener('change', () => {
    const state = latest
    if (!state || state.readOnly || state.stale || state.busy) return
    const draft = ensureCardDraft(state)
    if (!draft) return
    propsFeedbackMessage = ''
    draft.current.border = (cardBorderSelect.value || null) as BorderRole | null
    callbacks.onDraftChange(isInlineDraftModified(draft) ? draft : null)
  })

  badgeToneSelect.addEventListener('change', () => {
    const state = latest
    if (!state || state.readOnly || state.stale || state.busy) return
    const draft = ensureBadgeDraft(state)
    if (!draft) return
    propsFeedbackMessage = ''
    draft.current.tone = badgeToneSelect.value as BadgeTone
    callbacks.onDraftChange(isInlineDraftModified(draft) ? draft : null)
  })

  for (const btn of badgeVariantButtons) {
    btn.addEventListener('click', () => {
      const state = latest
      if (!state || state.readOnly || state.stale || state.busy) return
      const draft = ensureBadgeDraft(state)
      if (!draft) return
      propsFeedbackMessage = ''
      draft.current.variant = btn.dataset.badgeVariant as BadgeVariant
      callbacks.onDraftChange(isInlineDraftModified(draft) ? draft : null)
    })
  }

  badgeDotInput.addEventListener('change', () => {
    const state = latest
    if (!state || state.readOnly || state.stale || state.busy) return
    const draft = ensureBadgeDraft(state)
    if (!draft) return
    propsFeedbackMessage = ''
    draft.current.dot = badgeDotInput.checked
    callbacks.onDraftChange(isInlineDraftModified(draft) ? draft : null)
  })

  propsCancelBtn.addEventListener('click', () => {
    propsFeedbackMessage = '已取消本地预览，未写入缓冲。'
    propsFeedbackTone = 'muted'
    callbacks.onCancelDraft()
  })

  propsConfirmBtn.addEventListener('click', () => {
    callbacks.onConfirmDraft()
  })

  propsRecoverBtn.addEventListener('click', () => {
    propsFeedbackMessage = ''
    callbacks.onRecoverDraft?.()
  })

  propsResumeBtn.addEventListener('click', () => {
    propsFeedbackMessage = ''
    callbacks.onResumeLatest()
  })

  requestIntent.addEventListener('input', () => {
    updateRequestSaveAvailability()
    if (latest) withdrawStaleSavedStatus(latest)
  })

  verifyFileInput.addEventListener('change', async () => {
    const file = verifyFileInput.files?.[0]
    verifyFileInput.value = ''
    const state = latest
    if (!file || !state || !state.document) return
    const seq = ++verifyRevision
    verifyStatus.textContent = '正在核对已保存文件字节…'
    try {
      if (!file.name.endsWith('.odesign') || file.name === '.odesign') {
        verifyStatus.textContent = '请选择对应的 .odesign 文件。'
        return
      }
      if (file.size > MAX_DOCUMENT_BYTES) {
        verifyStatus.textContent = `所选文件超过大小上限（${formatByteSize(MAX_DOCUMENT_BYTES)}）。`
        return
      }
      const bytes = await file.arrayBuffer()
      if (seq !== verifyRevision) return
      const diskSha = await sha256Hex(bytes)
      if (seq !== verifyRevision) return
      if (!latest?.currentBufferSha256 || diskSha !== latest.currentBufferSha256) {
        verifyStatus.textContent = '所选磁盘文件与当前编辑缓冲字节不一致。请先按 Cmd+S 保存最新修改，再重新核对。'
        return
      }
      verifyStatus.textContent = '已核对一致：磁盘文件与当前画布内容相同，可以生成修改单。'
      callbacks.onVerifiedSavedSha256(diskSha)
    } catch {
      if (seq === verifyRevision) {
        verifyStatus.textContent = '无法读取或校验所选文件，请重试。'
      }
    }
  })

  requestSaveBtn.addEventListener('click', async () => {
    const state = latest
    if (!state || !state.document || !state.elementId || !state.cleanSha256 || requestSaveBtn.disabled) {
      return
    }
    let built: BuiltChangeRequest
    try {
      built = buildChangeRequest(
        { document: state.document, sha256: state.cleanSha256 },
        { screenId: state.screenId, elementId: state.elementId },
        requestIntent.value
      )
    } catch (error) {
      savedRequestContext = null
      setRequestStatusText(error instanceof Error ? error.message : '无法生成修改单。')
      return
    }
    const generation = ++requestSaveGeneration
    const snapshot = snapshotRequestContext(state)
    activeSaveGeneration = generation
    updateRequestSaveAvailability()
    setRequestStatusText(REQUEST_SAVE_IN_PROGRESS_STATUS)
    // Call host saveAs directly inside the user click gesture (no prior await).
    let result: Awaited<ReturnType<typeof saveChangeRequest>>
    try {
      result = await saveChangeRequest(callbacks.files, built)
    } finally {
      if (activeSaveGeneration === generation) {
        activeSaveGeneration = 0
      }
      updateRequestSaveAvailability()
    }
    if (generation !== requestSaveGeneration) return

    const current = latest
    const stillSameSelection =
      snapshot !== null &&
      current?.document != null &&
      current.document.documentId === snapshot.documentId &&
      current.screenId === snapshot.screenId &&
      current.elementId === snapshot.elementId
    const stillSameVersion =
      snapshot !== null &&
      current != null &&
      !current.bufferDirty &&
      !current.stale &&
      current.cleanSha256 === snapshot.sha256

    if (result.status === 'saved') {
      if (
        snapshot &&
        stillSameSelection &&
        stillSameVersion &&
        !panel.hidden &&
        current &&
        isSavedChangeRequestStatusCurrent(snapshot, currentStatusContext(current))
      ) {
        savedRequestContext = snapshot
        setRequestStatusText(SAVED_CHANGE_REQUEST_STATUS)
      } else {
        clearInProgressStatusIfNeeded()
      }
      return
    }

    if (!stillSameSelection || !stillSameVersion || panel.hidden) {
      clearInProgressStatusIfNeeded()
      return
    }
    savedRequestContext = null
    if (result.status === 'cancelled') {
      setRequestStatusText('已取消另存修改单，未改动当前设计稿。')
      return
    }
    if (result.status === 'unavailable') {
      setRequestStatusText('当前环境不能打开保存对话框，无法另存修改单。')
      return
    }
    setRequestStatusText(`另存修改单失败：${result.error}`)
  })

  return {
    sync,
    setPropsFeedback(message, tone = 'muted') {
      propsFeedbackMessage = message
      propsFeedbackTone = tone
      if (latest) sync(latest)
    },
    resetTransientState() {
      requestSaveGeneration += 1
      activeSaveGeneration = 0
      savedRequestContext = null
      propsEditable = false
      propsFeedbackMessage = ''
      propsFeedbackTone = 'muted'
      setRequestStatusText('')
      verifyStatus.textContent = ''
      requestIntent.value = ''
      updateRequestSaveAvailability()
      dockRequestPane()
      setTab('props')
    },
    focusPrimary() {
      if (panel.hidden) return
      const focusOpts = { preventScroll: true } as const
      if (activeTab === 'request') {
        if (!requestIntent.disabled) {
          requestIntent.focus(focusOpts)
          return
        }
        tabRequestBtn.focus(focusOpts)
        return
      }
      if (!copyGroup.hidden && !copyInput.disabled) {
        copyInput.focus(focusOpts)
        return
      }
      if (!cardGroup.hidden) {
        const activeDensity = densityButtons.find((btn) => btn.getAttribute('aria-pressed') === 'true') ?? densityButtons[0]
        if (activeDensity && !activeDensity.disabled) {
          activeDensity.focus(focusOpts)
          return
        }
      }
      if (!badgeGroup.hidden && !badgeToneSelect.disabled) {
        badgeToneSelect.focus(focusOpts)
        return
      }
      if (!unsupportedGroup.hidden && !goRequestBtn.disabled) {
        goRequestBtn.focus(focusOpts)
        return
      }
      tabRequestBtn.focus(focusOpts)
    },
    focusRequestIntent() {
      if (panel.hidden || requestIntent.disabled || !requestIntent.isConnected || requestIntent.offsetParent === null) {
        return false
      }
      requestIntent.focus({ preventScroll: true })
      return globalThis.document.activeElement === requestIntent
    },
    openRequestTab,
    attachRequestPane,
    dockRequestPane,
    isOpen() {
      return !panel.hidden
    },
    isRequestPaneIn(host: HTMLElement) {
      return requestPane.parentElement === host
    }
  }
 }
