import {
  findScreen,
  isV2Document,
  isV2Screen,
  type DesignDocument,
  type DesignElement,
  type DesignNode,
  type DesignScreen,
  type DesignScreenV1,
  type DesignScreenV2,
  type DesignTokens,
  type IconGlyph
} from './document'
import type { DesignSystemColors } from './design-system'
import { pngDataUrl } from './png'

function escapeHtml(value: string): string {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
}

const FONT_STACKS: Record<NonNullable<NonNullable<DesignTokens['typography']>['fontFamily']>, { body: string; heading: string }> = {
  sans: {
    body: '-apple-system, BlinkMacSystemFont, "SF Pro Text", "PingFang SC", "Hiragino Sans GB", "Segoe UI", ui-sans-serif, system-ui, sans-serif',
    heading: '-apple-system, BlinkMacSystemFont, "SF Pro Display", "PingFang SC", "Hiragino Sans GB", "Segoe UI", ui-sans-serif, system-ui, sans-serif'
  },
  serif: {
    body: '"Iowan Old Style", Georgia, "Songti SC", "STSong", ui-serif, serif',
    heading: '"Iowan Old Style", Georgia, "Songti SC", "STSong", ui-serif, serif'
  },
  mono: {
    body: '"SF Mono", ui-monospace, Menlo, Consolas, monospace',
    heading: '"SF Mono", ui-monospace, Menlo, Consolas, monospace'
  },
  editorial: {
    body: '-apple-system, BlinkMacSystemFont, "SF Pro Text", "PingFang SC", ui-sans-serif, system-ui, sans-serif',
    heading: '"Iowan Old Style", Georgia, "Songti SC", ui-serif, serif'
  }
}

const ICON_SVG_PATHS: Record<IconGlyph, string> = {
  folder: '<path d="M3 6.5A1.5 1.5 0 0 1 4.5 5h3.2l1.6 1.8h6.2A1.5 1.5 0 0 1 17 8.3v5.7a1.5 1.5 0 0 1-1.5 1.5h-11A1.5 1.5 0 0 1 3 14Z"/>',
  layers: '<path d="m10 3 7 3.8-7 3.8-7-3.8Z"/><path d="m3 10.5 7 3.8 7-3.8"/><path d="m3 14.2 7 3.8 7-3.8"/>',
  check: '<path d="m4.5 10.5 3.5 3.5 7.5-8"/>',
  clock: '<circle cx="10" cy="10" r="6.5"/><path d="M10 6.5V10l2.5 1.6"/>',
  flag: '<path d="M5 16.5v-13"/><path d="M5 4.2h9.5l-1.8 3.2 1.8 3.2H5"/>',
  users: '<circle cx="8" cy="7.2" r="2.5"/><path d="M3.5 15.5c.6-2.4 2.4-3.7 4.5-3.7s3.9 1.3 4.5 3.7"/><circle cx="13.8" cy="7.8" r="1.9"/><path d="M13.5 11.9c1.5.2 2.7 1.2 3.2 3.1"/>',
  sliders: '<path d="M4 6h12M4 10h12M4 14h12"/><circle cx="7.5" cy="6" r="1.5"/><circle cx="13" cy="10" r="1.5"/><circle cx="9" cy="14" r="1.5"/>',
  spark: '<path d="m10 3 1.6 4.8L16.5 9.5l-4.9 1.7L10 16l-1.6-4.8-4.9-1.7 4.9-1.7Z"/>',
  alert: '<path d="M10 3.5 17 16H3Z"/><path d="M10 8v3.6"/><circle cx="10" cy="13.7" r="0.6" fill="currentColor"/>',
  plus: '<path d="M10 4.5v11M4.5 10h11"/>',
  edit: '<path d="M13.2 4.3a1.8 1.8 0 0 1 2.5 2.5L7.5 15l-3.2.8.8-3.2Z"/>',
  'arrow-left': '<path d="M15.5 10h-11"/><path d="m9.2 5.2-4.7 4.8 4.7 4.8"/>',
  'arrow-right': '<path d="M4.5 10h11"/><path d="m10.8 5.2 4.7 4.8-4.7 4.8"/>',
  archive: '<rect x="3.2" y="4.2" width="13.6" height="3.2" rx="0.8"/><path d="M4.5 7.4v7.6a1 1 0 0 0 1 1h9a1 1 0 0 0 1-1V7.4"/><path d="M8.2 10.8h3.6"/>',
  search: '<circle cx="9" cy="9" r="5"/><path d="m13 13 3.5 3.5"/>',
  shield: '<path d="M10 3 15.5 5.2v4.6c0 3.4-2.3 5.8-5.5 7.2-3.2-1.4-5.5-3.8-5.5-7.2V5.2Z"/>',
  file: '<path d="M5.5 3.5h6l3.5 3.5v9.5a1 1 0 0 1-1 1h-8.5a1 1 0 0 1-1-1v-12a1 1 0 0 1 1-1Z"/><path d="M11.5 3.5V7H15"/>'
}

function renderIcon(glyph: IconGlyph | undefined): string {
  if (!glyph) return ''
  return `<svg class="od-icon" viewBox="0 0 20 20" width="15" height="15" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round">${ICON_SVG_PATHS[glyph]}</svg>`
}

function leafPickAttrs(mode: 'preview' | 'pick' | 'review', selected: boolean, preserveRole = false): string {
  if (mode !== 'pick') return ''
  if (preserveRole) return ' tabindex="0"'
  return ` tabindex="0" role="button" aria-pressed="${selected}"`
}

function cardPickLabel(node: Extract<DesignNode, { kind: 'card' }>): string {
  const label = node.label?.replace(/\s+/g, ' ').trim()
  if (label) return `卡片 · ${label}`
  const firstHeading = node.children.find((child) => child.kind === 'heading')
  if (firstHeading && firstHeading.kind === 'heading') {
    const headingText = firstHeading.text.replace(/\s+/g, ' ').trim()
    if (headingText) return `卡片 · ${headingText}`
  }
  return '卡片'
}

function cardPickAttrs(node: Extract<DesignNode, { kind: 'card' }>, mode: 'preview' | 'pick' | 'review'): string {
  if (mode !== 'pick') return ''
  return ` tabindex="0" role="group" aria-label="${escapeHtml(cardPickLabel(node))}" aria-roledescription="可点选卡片" aria-keyshortcuts="Enter Space" aria-description="按 Enter 或空格选中此卡片，按 Tab 进入内部元素"`
}

function elementHtmlV1(element: DesignElement, selectedId: string | null, mode: 'preview' | 'pick' | 'review'): string {
  const selected = element.id === selectedId ? ' is-selected' : ''
  if (element.kind === 'heading') {
    if (mode === 'pick') {
      return `<h1 class="el heading" data-element-id="${escapeHtml(element.id)}"><button type="button" class="pick-heading${selected}" data-element-id="${escapeHtml(element.id)}" aria-pressed="${selected !== ''}">${escapeHtml(element.text)}</button></h1>`
    }
    return `<h1 class="el heading${selected}" data-element-id="${escapeHtml(element.id)}">${escapeHtml(element.text)}</h1>`
  }
  if (element.kind === 'text') {
    return `<p class="el text${selected}" data-element-id="${escapeHtml(element.id)}"${leafPickAttrs(mode, selected !== '')}>${escapeHtml(element.text)}</p>`
  }
  // The validated model only permits jumps on buttons, to existing screen IDs.
  if (mode === 'review' && element.targetScreenId !== undefined) {
    return `<a class="el button" data-element-id="${escapeHtml(element.id)}" href="#${escapeHtml(element.targetScreenId)}">${escapeHtml(element.text)}</a>`
  }
  const target = element.targetScreenId
    ? ` data-target-screen="${escapeHtml(element.targetScreenId)}"`
    : ''
  const pressed = mode === 'pick' ? ` aria-pressed="${selected !== ''}"` : ''
  return `<button type="button" class="el button${selected}" data-element-id="${escapeHtml(element.id)}"${target}${pressed}>${escapeHtml(element.text)}</button>`
}

function artboardHtmlV1(screen: DesignScreenV1, selectedId: string | null, mode: 'preview' | 'pick' | 'review', isEntry = false): string {
  const id = escapeHtml(screen.id)
  const fragment = mode === 'review' ? ` id="${id}" tabindex="-1"` : ''
  const entry = isEntry ? ' is-entry' : ''
  if (screen.layout === 'two-column') {
    const left = screen.elements
      .filter((element) => element.column === 'left')
      .map((element) => elementHtmlV1(element, selectedId, mode))
      .join('')
    const right = screen.elements
      .filter((element) => element.column === 'right')
      .map((element) => elementHtmlV1(element, selectedId, mode))
      .join('')
    return `<section class="artboard artboard--two-column${entry}" data-screen-id="${id}" data-layout="two-column" aria-label="${escapeHtml(screen.name)}"${fragment}><div class="artboard-column" data-column="left">${left}</div><div class="artboard-column" data-column="right">${right}</div></section>`
  }
  const body = screen.elements.map((element) => elementHtmlV1(element, selectedId, mode)).join('')
  return `<section class="artboard${entry}" data-screen-id="${id}" aria-label="${escapeHtml(screen.name)}"${fragment}>${body}</section>`
}

function dataAttr(name: string, value: string | number | boolean | undefined): string {
  if (value === undefined) return ''
  return ` data-${name}="${escapeHtml(String(value))}"`
}

function renderNodeV2(
  node: DesignNode,
  selectedId: string | null,
  mode: 'preview' | 'pick' | 'review',
  highlightedIds?: ReadonlySet<string>
): string {
  const idAttr = `data-element-id="${escapeHtml(node.id)}"`
  const selected = node.id === selectedId ? ' is-selected' : ''
  const changed = highlightedIds?.has(node.id) ? ' is-candidate-changed' : ''
  const stateClasses = `${selected}${changed}`

  switch (node.kind) {
    case 'stack': {
      const attrs = [
        idAttr,
        dataAttr('kind', 'stack'),
        dataAttr('direction', node.direction ?? 'vertical'),
        dataAttr('gap', node.gap),
        dataAttr('padding', node.padding),
        dataAttr('align', node.align),
        dataAttr('justify', node.justify),
        dataAttr('wrap', node.wrap ? 'true' : undefined),
        dataAttr('surface', node.surface),
        dataAttr('border', node.border),
        dataAttr('radius', node.radius),
        dataAttr('shadow', node.shadow),
        dataAttr('width', node.width)
      ].join('')
      const children = node.children.map((child) => renderNodeV2(child, selectedId, mode, highlightedIds)).join('')
      return `<div class="od-node od-stack${stateClasses}"${attrs}>${children}</div>`
    }
    case 'grid': {
      const attrs = [
        idAttr,
        dataAttr('kind', 'grid'),
        dataAttr('columns', node.columns),
        dataAttr('gap', node.gap),
        dataAttr('padding', node.padding),
        dataAttr('align', node.align),
        dataAttr('surface', node.surface),
        dataAttr('border', node.border),
        dataAttr('radius', node.radius)
      ].join('')
      const children = node.children.map((child) => renderNodeV2(child, selectedId, mode, highlightedIds)).join('')
      return `<div class="od-node od-grid${stateClasses}"${attrs}>${children}</div>`
    }
    case 'card': {
      const attrs = [
        idAttr,
        dataAttr('kind', 'card'),
        dataAttr('density', node.density ?? 'comfortable'),
        dataAttr('direction', node.direction ?? 'vertical'),
        dataAttr('gap', node.gap),
        dataAttr('padding', node.padding),
        dataAttr('align', node.align),
        dataAttr('justify', node.justify),
        dataAttr('surface', node.surface ?? 'surface'),
        dataAttr('border', node.border ?? 'default'),
        dataAttr('radius', node.radius ?? 'md'),
        dataAttr('shadow', node.shadow ?? 'xs')
      ].join('')
      const children = node.children.map((child) => renderNodeV2(child, selectedId, mode, highlightedIds)).join('')
      return `<div class="od-node od-card${stateClasses}"${attrs}${cardPickAttrs(node, mode)}>${children}</div>`
    }
    case 'heading': {
      const level = node.level ?? 2
      const tag = `h${level}`
      const attrs = `${dataAttr('level', level)}${dataAttr('tone', node.tone ?? 'default')}`
      if (mode === 'pick') {
        return `<${tag} class="od-node od-heading${changed}" ${idAttr}${attrs}><button type="button" class="pick-heading${selected}" ${idAttr} aria-pressed="${selected !== ''}">${escapeHtml(node.text)}</button></${tag}>`
      }
      return `<${tag} class="od-node od-heading${stateClasses}" ${idAttr}${attrs}>${escapeHtml(node.text)}</${tag}>`
    }
    case 'text': {
      const attrs = [
        idAttr,
        dataAttr('size', node.size ?? 'md'),
        dataAttr('weight', node.weight ?? 'regular'),
        dataAttr('tone', node.tone ?? 'default')
      ].join('')
      const content = mode === 'pick' ? `<span data-pick-text="">${escapeHtml(node.text)}</span>` : escapeHtml(node.text)
      return `<p class="od-node od-text${stateClasses}"${attrs}${leafPickAttrs(mode, selected !== '')}>${content}</p>`
    }
    case 'button': {
      const attrs = [
        idAttr,
        dataAttr('variant', node.variant ?? 'primary'),
        dataAttr('size', node.size ?? 'md'),
        dataAttr('full-width', node.fullWidth ? 'true' : undefined),
        node.targetScreenId ? dataAttr('target-screen', node.targetScreenId) : ''
      ].join('')
      const inner = `${renderIcon(node.icon)}<span class="od-btn-label">${escapeHtml(node.text)}</span>`
      if (mode === 'review' && node.targetScreenId !== undefined) {
        return `<a class="od-node od-button${stateClasses}"${attrs} href="#${escapeHtml(node.targetScreenId)}">${inner}</a>`
      }
      const pressed = mode === 'pick' ? ` aria-pressed="${selected !== ''}"` : ''
      return `<button type="button" class="od-node od-button${stateClasses}"${attrs}${pressed}>${inner}</button>`
    }
    case 'nav-item': {
      const attrs = [
        idAttr,
        dataAttr('active', node.active ? 'true' : 'false'),
        node.targetScreenId ? dataAttr('target-screen', node.targetScreenId) : ''
      ].join('')
      const badgeHtml = node.badge !== undefined ? `<span class="od-nav-badge">${escapeHtml(node.badge)}</span>` : ''
      const inner = `<span class="od-nav-lead">${renderIcon(node.icon)}<span class="od-nav-label">${escapeHtml(node.text)}</span></span>${badgeHtml}`
      if (mode === 'review' && node.targetScreenId !== undefined) {
        return `<a class="od-node od-nav-item${stateClasses}"${attrs} href="#${escapeHtml(node.targetScreenId)}"${node.active ? ' aria-current="page"' : ''}>${inner}</a>`
      }
      const current = node.active ? ' aria-current="page"' : ''
      const pressed = mode === 'pick' ? ` aria-pressed="${selected !== ''}"` : ''
      return `<button type="button" class="od-node od-nav-item${stateClasses}"${attrs}${current}${pressed}>${inner}</button>`
    }
    case 'badge': {
      const attrs = [
        idAttr,
        dataAttr('tone', node.tone ?? 'neutral'),
        dataAttr('variant', node.variant ?? 'soft')
      ].join('')
      const dot = node.dot ? '<span class="od-badge-dot" aria-hidden="true"></span>' : ''
      return `<span class="od-node od-badge${stateClasses}"${attrs}${leafPickAttrs(mode, selected !== '')}>${dot}<span>${escapeHtml(node.text)}</span></span>`
    }
    case 'metric': {
      const deltaHtml = node.delta
        ? `<span class="od-metric-delta"${dataAttr('tone', node.deltaTone ?? 'neutral')}>${escapeHtml(node.delta)}</span>`
        : ''
      const captionHtml = node.caption ? `<span class="od-metric-caption">${escapeHtml(node.caption)}</span>` : ''
      return `<div class="od-node od-metric${stateClasses}" ${idAttr}${leafPickAttrs(mode, selected !== '')}><span class="od-metric-label">${escapeHtml(node.label)}</span><div class="od-metric-row"><span class="od-metric-value">${escapeHtml(node.value)}</span>${deltaHtml}</div>${captionHtml}</div>`
    }
    case 'progress': {
      const pct = Math.max(0, Math.min(100, Math.round(node.value)))
      const header = node.label || node.valueLabel
        ? `<div class="od-progress-head"><span class="od-progress-label">${escapeHtml(node.label ?? '')}</span><span class="od-progress-value">${escapeHtml(node.valueLabel ?? `${pct}%`)}</span></div>`
        : ''
      return `<div class="od-node od-progress${stateClasses}" ${idAttr}${dataAttr('tone', node.tone ?? 'accent')}${dataAttr('size', node.size ?? 'md')} role="progressbar" aria-valuenow="${pct}" aria-valuemin="0" aria-valuemax="100" aria-label="${escapeHtml(node.label ?? '进度')}"${leafPickAttrs(mode, selected !== '', true)}>${header}<div class="od-progress-track"><div class="od-progress-fill" style="width:${pct}%"></div></div></div>`
    }
    case 'field': {
      const req = node.required ? '<span class="od-field-req" aria-hidden="true">*</span>' : ''
      const helper = node.helper ? `<span class="od-field-helper">${escapeHtml(node.helper)}</span>` : ''
      if (node.fieldType === 'toggle') {
        const on = node.checked === true
        return `<div class="od-node od-field od-field--toggle${stateClasses}" ${idAttr} data-field-type="toggle"${leafPickAttrs(mode, selected !== '')}><div class="od-field-toggle-copy"><span class="od-field-label">${escapeHtml(node.label)}${req}</span>${helper}</div><span class="od-toggle-track"${dataAttr('checked', on ? 'true' : 'false')} aria-hidden="true"><span class="od-toggle-thumb"></span></span></div>`
      }
      const displayValue = node.value !== undefined && node.value.length > 0
        ? `<span class="od-field-val">${escapeHtml(node.value)}</span>`
        : `<span class="od-field-placeholder">${escapeHtml(node.placeholder ?? '')}</span>`
      const suffix = node.fieldType === 'select'
        ? '<span class="od-field-chevron" aria-hidden="true">▾</span>'
        : node.fieldType === 'date'
          ? `<span class="od-field-icon" aria-hidden="true">${renderIcon('clock')}</span>`
          : ''
      return `<div class="od-node od-field${stateClasses}" ${idAttr}${dataAttr('field-type', node.fieldType)}${leafPickAttrs(mode, selected !== '')}><span class="od-field-label">${escapeHtml(node.label)}${req}</span><div class="od-field-control">${displayValue}${suffix}</div>${helper}</div>`
    }
    case 'divider': {
      return `<hr class="od-node od-divider${stateClasses}" ${idAttr}${dataAttr('orientation', node.orientation ?? 'horizontal')} />`
    }
    case 'avatar': {
      const labelHtml = node.label ? `<span class="od-avatar-label">${escapeHtml(node.label)}</span>` : ''
      return `<span class="od-node od-avatar${stateClasses}" ${idAttr}${dataAttr('tone', node.tone ?? 'accent')}${dataAttr('size', node.size ?? 'md')}${leafPickAttrs(mode, selected !== '')}><span class="od-avatar-circle">${escapeHtml(node.initials)}</span>${labelHtml}</span>`
    }
    case 'kv': {
      const valueHtml = node.badgeTone
        ? `<span class="od-badge" data-tone="${escapeHtml(node.badgeTone)}" data-variant="soft"><span class="od-badge-dot" aria-hidden="true"></span><span>${escapeHtml(node.value)}</span></span>`
        : `<span class="od-kv-value"${dataAttr('tone', node.tone ?? 'default')}>${escapeHtml(node.value)}</span>`
      return `<div class="od-node od-kv${stateClasses}" ${idAttr}${leafPickAttrs(mode, selected !== '')}><span class="od-kv-label">${escapeHtml(node.label)}</span>${valueHtml}</div>`
    }
    case 'image': {
      const src = pngDataUrl(node.pngBase64)
      const attrs = [
        idAttr,
        dataAttr('kind', 'image'),
        dataAttr('fit', node.fit ?? 'contain'),
        dataAttr('max-height', node.maxHeight ?? 'none')
      ].join('')
      const frameAttrs = [
        dataAttr('image-border', node.border ?? 'subtle'),
        dataAttr('image-radius', node.radius ?? 'sm')
      ].join('')
      const captionHtml =
        node.caption && node.caption.trim().length > 0
          ? `<figcaption class="od-image-caption">${escapeHtml(node.caption)}</figcaption>`
          : ''
      return `<figure class="od-node od-image${stateClasses}"${attrs}${leafPickAttrs(mode, selected !== '')}><div class="od-image-frame"${frameAttrs}><img class="od-image-img" src="${src}" alt="${escapeHtml(node.alt)}" width="${node.width}" height="${node.height}" decoding="async" /></div>${captionHtml}</figure>`
    }
  }
}

function artboardHtmlV2(
  document: DesignDocument,
  screen: DesignScreenV2,
  selectedId: string | null,
  mode: 'preview' | 'pick' | 'review',
  isEntry = false,
  highlightedIds?: ReadonlySet<string>
): string {
  const id = escapeHtml(screen.id)
  const docId = escapeHtml(document.documentId)
  const fragment = mode === 'review' ? ` id="${id}" tabindex="-1"` : ''
  const entry = isEntry ? ' is-entry' : ''
  const body = renderNodeV2(screen.root, selectedId, mode, highlightedIds)
  return `<section class="artboard artboard--v2${entry}" data-document-id="${docId}" data-screen-id="${id}" data-schema-version="2" aria-label="${escapeHtml(screen.name)}"${fragment}>${body}</section>`
}

export function renderDesignTokenCss(document: DesignDocument): string {
  if (!isV2Document(document)) {
    return ''
  }
  const { tokens } = document
  const c = tokens.colors
  const typo = tokens.typography ?? {}
  const sp = tokens.spacing ?? {}
  const rad = tokens.radius ?? {}
  const borders = tokens.borders ?? {}

  const fontStack = FONT_STACKS[typo.fontFamily ?? 'sans']
  const baseSize = typo.baseSize ?? 14
  const scale = typo.scale ?? 'default'
  const scaleDelta = scale === 'compact' ? -2 : scale === 'relaxed' ? 3 : 0
  const h1 = Math.max(18, baseSize + 8 + scaleDelta)
  const h2 = Math.max(15, baseSize + 3 + Math.round(scaleDelta * 0.5))
  const h3 = Math.max(13, baseSize + 1)
  const h4 = Math.max(12, baseSize - 1)
  const headingWeight = typo.headingWeight ?? 600
  const headingTracking = typo.headingTracking === 'wide' ? '0.015em' : typo.headingTracking === 'normal' ? '-0.005em' : '-0.022em'

  const unit = sp.unit ?? 4
  const spaceXs = sp.xs ?? Math.round(unit * 1.5)
  const spaceSm = sp.sm ?? Math.round(unit * 2.5)
  const spaceMd = sp.md ?? unit * 4
  const spaceLg = sp.lg ?? unit * 6
  const spaceXl = sp.xl ?? unit * 8

  const radiusSm = rad.sm ?? 6
  const radiusMd = rad.md ?? 10
  const radiusLg = rad.lg ?? 14

  const borderWidth = borders.style === 'none' ? 0 : (borders.width ?? 1)
  const elevation = tokens.elevation ?? 'subtle'
  const shadowXs = elevation === 'flat' ? 'none' : elevation === 'layered' ? '0 1px 3px rgba(15, 23, 42, 0.08), 0 1px 2px rgba(15, 23, 42, 0.05)' : '0 1px 2px rgba(15, 23, 42, 0.04)'
  const shadowSm = elevation === 'flat' ? 'none' : elevation === 'layered' ? '0 6px 18px -4px rgba(15, 23, 42, 0.12), 0 2px 6px -2px rgba(15, 23, 42, 0.06)' : '0 2px 8px -2px rgba(15, 23, 42, 0.06), 0 1px 2px rgba(15, 23, 42, 0.04)'
  const shadowMd = elevation === 'flat' ? 'none' : elevation === 'layered' ? '0 14px 32px -6px rgba(15, 23, 42, 0.16), 0 4px 10px -2px rgba(15, 23, 42, 0.07)' : '0 8px 24px -6px rgba(15, 23, 42, 0.09), 0 2px 6px -2px rgba(15, 23, 42, 0.04)'
  const artboardWidth = tokens.artboardWidth ?? 1080

  const textSubtle = c.textSubtle ?? `color-mix(in srgb, ${c.textMuted} 76%, ${c.surface})`
  const borderSubtle = c.borderSubtle ?? `color-mix(in srgb, ${c.border} 62%, transparent)`
  const accentSoft = c.accentSoft ?? `color-mix(in srgb, var(--od-accent) 11%, ${c.surface})`
  const success = c.success ?? '#15803D'
  const warning = c.warning ?? '#B45309'
  const danger = c.danger ?? '#B91C1C'
  const info = c.info ?? '#1D4ED8'

  return `.artboard--v2[data-document-id="${document.documentId}"] {
  --od-canvas: ${c.canvas};
  --od-surface: var(--odesign-surface, ${c.surface});
  --od-surface-muted: ${c.surfaceMuted};
  --od-text: var(--odesign-on-surface, ${c.text});
  --od-text-muted: ${c.textMuted};
  --od-text-subtle: ${textSubtle};
  --od-border: ${c.border};
  --od-border-subtle: ${borderSubtle};
  --od-accent: var(--odesign-primary, ${c.accent});
  --od-on-accent: var(--odesign-on-primary, ${c.onAccent});
  --od-accent-soft: ${accentSoft};
  --od-success: ${success};
  --od-warning: ${warning};
  --od-danger: ${danger};
  --od-info: ${info};
  --od-font-body: ${fontStack.body};
  --od-font-heading: ${fontStack.heading};
  --od-base-size: ${baseSize}px;
  --od-h1: ${h1}px;
  --od-h2: ${h2}px;
  --od-h3: ${h3}px;
  --od-h4: ${h4}px;
  --od-heading-weight: ${headingWeight};
  --od-heading-tracking: ${headingTracking};
  --od-space-xs: ${spaceXs}px;
  --od-space-sm: ${spaceSm}px;
  --od-space-md: ${spaceMd}px;
  --od-space-lg: ${spaceLg}px;
  --od-space-xl: ${spaceXl}px;
  --od-radius-sm: ${radiusSm}px;
  --od-radius-md: ${radiusMd}px;
  --od-radius-lg: ${radiusLg}px;
  --od-border-width: ${borderWidth}px;
  --od-shadow-xs: ${shadowXs};
  --od-shadow-sm: ${shadowSm};
  --od-shadow-md: ${shadowMd};
  --od-artboard-width: ${artboardWidth}px;
}
`
}

export function renderScreenHtml(
  document: DesignDocument,
  screenId: string,
  selectedElementId: string | null = null,
  picking = false,
  highlightedNodeIds?: ReadonlySet<string>
): string {
  const screen = findScreen(document, screenId)
  if (!screen) {
    return `<p class="error">Unknown screen ${escapeHtml(screenId)}</p>`
  }
  const mode = picking ? 'pick' : 'preview'
  if (isV2Screen(screen)) {
    return artboardHtmlV2(document, screen, selectedElementId, mode, false, highlightedNodeIds)
  }
  return artboardHtmlV1(screen, selectedElementId, mode)
}

export function renderReviewArtboards(document: DesignDocument): string {
  return document.screens
    .map((screen: DesignScreen) => {
      const isEntry = screen.id === document.entryScreenId
      if (isV2Screen(screen)) {
        return artboardHtmlV2(document, screen, null, 'review', isEntry)
      }
      return artboardHtmlV1(screen, null, 'review', isEntry)
    })
    .join('\n')
}

export const prototypeStyles = `
:root { color-scheme: light dark; }
html, body { margin: 0; height: 100%; }
body {
  font: 14px/1.45 var(--orca-font-sans, -apple-system, BlinkMacSystemFont, "SF Pro Text", "PingFang SC", ui-sans-serif, system-ui, sans-serif);
  color: var(--orca-foreground, CanvasText);
  background: var(--orca-background, Canvas);
}
.shell { display: flex; flex-direction: column; min-height: 100%; }
.chrome, .editor-pane, .import-pane {
  padding: 10px 14px;
  border-bottom: 1px solid var(--orca-border, ButtonBorder);
  background: var(--orca-card, Canvas);
  color: var(--orca-card-foreground, CanvasText);
}
.editor-pane, .import-pane { border-bottom: 0; border-top: 1px solid var(--orca-border, ButtonBorder); display: grid; gap: 8px; }
.chrome { display: flex; gap: 12px; align-items: center; justify-content: space-between; flex-wrap: wrap; }
.chrome-lead { display: flex; gap: 10px; align-items: baseline; flex-wrap: wrap; }
.chrome-tabs { display: flex; gap: 6px; align-items: center; flex-wrap: wrap; }
.chrome-tab {
  font: inherit;
  font-size: 12.5px;
  padding: 4px 10px;
  border: 1px solid var(--orca-border, ButtonBorder);
  border-radius: 6px;
  background: transparent;
  color: inherit;
  cursor: pointer;
}
.chrome-tab[aria-current="page"] {
  background: var(--orca-primary, Highlight);
  color: var(--orca-primary-foreground, HighlightText);
  border-color: transparent;
}
.stage { padding: 24px; display: grid; place-items: start center; overflow-x: auto; }
main.stage { flex: 1; }

/* --- Legacy V1 Artboard Styles (preserved) --- */
.artboard {
  width: min(360px, 100%);
  min-height: 420px;
  padding: 24px;
  border: 1px solid var(--orca-border, ButtonBorder);
  border-radius: var(--orca-radius, 12px);
  background: var(--odesign-surface, var(--orca-card, Canvas));
  color: var(--odesign-on-surface, var(--orca-foreground, CanvasText));
  display: grid;
  align-content: start;
  gap: 12px;
  box-sizing: border-box;
}
.artboard--two-column {
  width: min(680px, 100%);
  grid-template-columns: minmax(0, 1fr) minmax(0, 1fr);
  align-items: start;
  gap: 20px;
}
.artboard-column {
  display: grid;
  align-content: start;
  gap: 12px;
  min-width: 0;
}
.artboard-column[data-column="right"] {
  border-inline-start: 1px solid var(--orca-border, ButtonBorder);
  padding-inline-start: 16px;
}
.el.heading { margin: 0; font-size: 22px; color: var(--odesign-on-surface, inherit); }
.el.text { margin: 0; color: var(--odesign-on-surface, var(--orca-muted-foreground, GrayText)); }
.el.button {
  justify-self: start;
  padding: 8px 14px;
  border: 0;
  border-radius: 8px;
  background: var(--odesign-primary, var(--orca-primary, Highlight));
  color: var(--odesign-on-primary, var(--orca-primary-foreground, HighlightText));
  cursor: pointer;
}
.el.is-selected { outline: 2px solid var(--orca-ring, Highlight); outline-offset: 2px; }

/* --- V2 High-Fidelity Composable Artboard --- */
.artboard.artboard--v2 {
  width: min(var(--od-artboard-width, 1080px), 100%);
  min-height: 540px;
  padding: 0;
  gap: 0;
  display: block;
  overflow: hidden;
  container-type: inline-size;
  container-name: artboard;
  font-family: var(--od-font-body);
  font-size: var(--od-base-size, 14px);
  line-height: 1.5;
  color: var(--od-text);
  background: var(--od-canvas);
  border: var(--od-border-width, 1px) solid var(--od-border);
  border-radius: var(--od-radius-lg, 14px);
  box-shadow: var(--od-shadow-md);
  -webkit-font-smoothing: antialiased;
  box-sizing: border-box;
}
.artboard--v2 *, .artboard--v2 *::before, .artboard--v2 *::after {
  box-sizing: border-box;
}

/* Container spacing & surface utilities */
.od-node[data-padding="none"] { padding: 0; }
.od-node[data-padding="xs"] { padding: var(--od-space-xs); }
.od-node[data-padding="sm"] { padding: var(--od-space-sm); }
.od-node[data-padding="md"] { padding: var(--od-space-md); }
.od-node[data-padding="lg"] { padding: var(--od-space-lg); }
.od-node[data-padding="xl"] { padding: var(--od-space-xl); }

.od-node[data-gap="none"] { gap: 0; }
.od-node[data-gap="xs"] { gap: var(--od-space-xs); }
.od-node[data-gap="sm"] { gap: var(--od-space-sm); }
.od-node[data-gap="md"] { gap: var(--od-space-md); }
.od-node[data-gap="lg"] { gap: var(--od-space-lg); }
.od-node[data-gap="xl"] { gap: var(--od-space-xl); }

.od-node[data-surface="transparent"] { background: transparent; }
.od-node[data-surface="canvas"] { background: var(--od-canvas); }
.od-node[data-surface="surface"] { background: var(--od-surface); }
.od-node[data-surface="muted"] { background: var(--od-surface-muted); }
.od-node[data-surface="accent-soft"] { background: var(--od-accent-soft); }

.od-node[data-border="none"] { border: 0; }
.od-node[data-border="subtle"] { border: var(--od-border-width, 1px) solid var(--od-border-subtle); }
.od-node[data-border="default"] { border: var(--od-border-width, 1px) solid var(--od-border); }
.od-node[data-border="strong"] { border: var(--od-border-width, 1px) solid color-mix(in srgb, var(--od-text) 24%, var(--od-border)); }
.od-node[data-border="accent"] { border: var(--od-border-width, 1px) solid color-mix(in srgb, var(--od-accent) 42%, var(--od-border)); }

.od-node[data-radius="none"] { border-radius: 0; }
.od-node[data-radius="sm"] { border-radius: var(--od-radius-sm); }
.od-node[data-radius="md"] { border-radius: var(--od-radius-md); }
.od-node[data-radius="lg"] { border-radius: var(--od-radius-lg); }
.od-node[data-radius="pill"] { border-radius: 999px; }

.od-node[data-shadow="none"] { box-shadow: none; }
.od-node[data-shadow="xs"] { box-shadow: var(--od-shadow-xs); }
.od-node[data-shadow="sm"] { box-shadow: var(--od-shadow-sm); }
.od-node[data-shadow="md"] { box-shadow: var(--od-shadow-md); }

/* Stack */
.od-stack {
  display: flex;
  flex-direction: column;
  gap: var(--od-space-sm);
  min-width: 0;
}
.od-stack[data-direction="horizontal"] {
  flex-direction: row;
  align-items: center;
}
.od-stack[data-wrap="true"] { flex-wrap: wrap; }
.od-stack[data-align="start"], .od-card[data-align="start"], .od-grid[data-align="start"] { align-items: flex-start; }
.od-stack[data-align="center"], .od-card[data-align="center"], .od-grid[data-align="center"] { align-items: center; }
.od-stack[data-align="end"], .od-card[data-align="end"], .od-grid[data-align="end"] { align-items: flex-end; }
.od-stack[data-align="stretch"], .od-card[data-align="stretch"], .od-grid[data-align="stretch"] { align-items: stretch; }
.od-stack[data-align="baseline"], .od-card[data-align="baseline"] { align-items: baseline; }
.od-stack[data-justify="start"], .od-card[data-justify="start"] { justify-content: flex-start; }
.od-stack[data-justify="center"], .od-card[data-justify="center"] { justify-content: center; }
.od-stack[data-justify="end"], .od-card[data-justify="end"] { justify-content: flex-end; }
.od-stack[data-justify="between"], .od-card[data-justify="between"] { justify-content: space-between; }
.od-stack[data-width="full"] { width: 100%; }
.od-stack[data-width="grow"] { flex: 1 1 0%; min-width: 0; }
.od-stack[data-width="narrow"] { width: min(680px, 100%); margin-inline: auto; }

/* Grid */
.od-grid {
  display: grid;
  gap: var(--od-space-md);
  min-width: 0;
}
.od-grid > * { min-width: 0; }
.od-grid[data-columns="2"] { grid-template-columns: repeat(2, minmax(0, 1fr)); }
.od-grid[data-columns="3"] { grid-template-columns: repeat(3, minmax(0, 1fr)); }
.od-grid[data-columns="4"] { grid-template-columns: repeat(4, minmax(0, 1fr)); }
.od-grid[data-columns="sidebar-main"] {
  grid-template-columns: 240px minmax(0, 1fr);
  gap: 0;
  min-height: 560px;
  align-items: stretch;
}
.od-grid[data-columns="sidebar-main"] > :first-child {
  border-inline-end: var(--od-border-width, 1px) solid var(--od-border);
}
.od-grid[data-columns="main-aside"] {
  grid-template-columns: minmax(0, 1.85fr) minmax(248px, 1fr);
  align-items: start;
}
.od-grid[data-columns="aside-main"] {
  grid-template-columns: minmax(220px, 0.9fr) minmax(0, 1.85fr);
  align-items: start;
}

/* Card */
.od-card {
  display: flex;
  flex-direction: column;
  min-width: 0;
}
.od-card[data-direction="horizontal"] {
  flex-direction: row;
  align-items: center;
}
.od-card[data-density="compact"] {
  padding: var(--od-space-sm) var(--od-space-md);
  gap: var(--od-space-xs);
}
.od-card[data-density="comfortable"] {
  padding: var(--od-space-md) calc(var(--od-space-md) + 4px);
  gap: var(--od-space-sm);
}
.od-card[data-density="spacious"] {
  padding: var(--od-space-lg);
  gap: var(--od-space-md);
}
.od-card[data-density="compact"] .od-metric-value { font-size: calc(var(--od-base-size, 14px) + 5px); }
.od-card[data-density="compact"] .od-heading[data-level="2"] { font-size: calc(var(--od-h2) - 1px); }
.od-card[data-padding="none"] { padding: 0; }
.od-card[data-padding="xs"] { padding: var(--od-space-xs); }
.od-card[data-padding="sm"] { padding: var(--od-space-sm); }
.od-card[data-padding="md"] { padding: var(--od-space-md); }
.od-card[data-padding="lg"] { padding: var(--od-space-lg); }
.od-card[data-padding="xl"] { padding: var(--od-space-xl); }
.od-card[data-gap="none"] { gap: 0; }
.od-card[data-gap="xs"] { gap: var(--od-space-xs); }
.od-card[data-gap="sm"] { gap: var(--od-space-sm); }
.od-card[data-gap="md"] { gap: var(--od-space-md); }
.od-card[data-gap="lg"] { gap: var(--od-space-lg); }
.od-card[data-gap="xl"] { gap: var(--od-space-xl); }
.od-card[data-direction="horizontal"][data-density="compact"] > .od-text,
.od-card[data-direction="horizontal"][data-density="compact"] > .od-heading {
  flex: 1 1 0%;
  min-width: 0;
}
.od-card[data-direction="horizontal"][data-density="compact"] > .od-button,
.od-card[data-direction="horizontal"][data-density="compact"] > .od-badge,
.od-card[data-direction="horizontal"][data-density="compact"] > .od-field,
.od-card[data-direction="horizontal"][data-density="compact"] > .od-avatar,
.od-card[data-direction="horizontal"][data-density="compact"] > .od-nav-item {
  flex-shrink: 0;
}


/* Headings & Text */
.od-heading {
  margin: 0;
  font-family: var(--od-font-heading);
  font-weight: var(--od-heading-weight, 600);
  letter-spacing: var(--od-heading-tracking, -0.022em);
  line-height: 1.28;
  color: var(--od-text);
  overflow-wrap: break-word;
}
.od-heading[data-level="1"] { font-size: var(--od-h1); }
.od-heading[data-level="2"] { font-size: var(--od-h2); }
.od-heading[data-level="3"] { font-size: var(--od-h3); }
.od-heading[data-level="4"] { font-size: var(--od-h4); text-transform: none; letter-spacing: -0.005em; }
.od-heading[data-tone="muted"] { color: var(--od-text-muted); }
.od-heading[data-tone="accent"] { color: var(--od-accent); }

.od-text {
  margin: 0;
  color: var(--od-text);
  overflow-wrap: break-word;
}
.od-text[data-size="xs"] { font-size: calc(var(--od-base-size, 14px) - 2px); line-height: 1.45; }
.od-text[data-size="sm"] { font-size: calc(var(--od-base-size, 14px) - 1px); line-height: 1.48; }
.od-text[data-size="md"] { font-size: var(--od-base-size, 14px); line-height: 1.55; }
.od-text[data-size="lg"] { font-size: calc(var(--od-base-size, 14px) + 1.5px); line-height: 1.55; }
.od-text[data-weight="regular"] { font-weight: 400; }
.od-text[data-weight="medium"] { font-weight: 500; }
.od-text[data-weight="semibold"] { font-weight: 600; }
.od-text[data-tone="muted"] { color: var(--od-text-muted); }
.od-text[data-tone="subtle"] { color: var(--od-text-subtle); }
.od-text[data-tone="accent"] { color: var(--od-accent); }
.od-text[data-tone="success"] { color: var(--od-success); }
.od-text[data-tone="warning"] { color: var(--od-warning); }
.od-text[data-tone="danger"] { color: var(--od-danger); }
.od-text[data-tone="info"] { color: var(--od-info); }

/* Buttons */
.od-icon { flex-shrink: 0; display: inline-block; vertical-align: middle; }
.od-button {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  align-self: flex-start;
  gap: 6px;
  font-family: inherit;
  font-weight: 500;
  line-height: 1;
  white-space: nowrap;
  flex-shrink: 0;
  text-decoration: none;
  border-radius: var(--od-radius-sm, 6px);
  border: var(--od-border-width, 1px) solid transparent;
  cursor: pointer;
  transition: background-color 120ms ease, border-color 120ms ease, opacity 120ms ease;
}
.od-button[data-size="sm"] { height: 30px; padding: 0 11px; font-size: calc(var(--od-base-size, 14px) - 1.5px); }
.od-button[data-size="md"] { height: 34px; padding: 0 14px; font-size: calc(var(--od-base-size, 14px) - 0.5px); }
.od-button[data-size="lg"] { height: 40px; padding: 0 18px; font-size: var(--od-base-size, 14px); }
.od-button[data-full-width="true"] { width: 100%; align-self: stretch; }

.od-button[data-variant="primary"] {
  background: var(--od-accent);
  color: var(--od-on-accent);
  box-shadow: 0 1px 2px rgba(15, 23, 42, 0.08);
}
.od-button[data-variant="primary"]:hover { filter: brightness(0.94); }
.od-button[data-variant="secondary"] {
  background: var(--od-surface-muted);
  color: var(--od-text);
  border-color: var(--od-border);
}
.od-button[data-variant="secondary"]:hover { background: color-mix(in srgb, var(--od-surface-muted) 80%, var(--od-text) 6%); }
.od-button[data-variant="outline"] {
  background: var(--od-surface);
  color: var(--od-text);
  border-color: var(--od-border);
}
.od-button[data-variant="outline"]:hover { background: var(--od-surface-muted); }
.od-button[data-variant="ghost"] {
  background: transparent;
  color: var(--od-text-muted);
  border-color: transparent;
}
.od-button[data-variant="ghost"]:hover { background: var(--od-surface-muted); color: var(--od-text); }
.od-button[data-variant="danger"] {
  background: color-mix(in srgb, var(--od-danger) 12%, var(--od-surface));
  color: var(--od-danger);
  border-color: color-mix(in srgb, var(--od-danger) 28%, var(--od-border));
}

/* Nav Items */
.od-nav-item {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  width: 100%;
  padding: 7px 10px;
  border: 0;
  border-radius: var(--od-radius-sm, 6px);
  background: transparent;
  color: var(--od-text-muted);
  font-family: inherit;
  font-size: calc(var(--od-base-size, 14px) - 0.5px);
  font-weight: 500;
  text-align: start;
  text-decoration: none;
  cursor: pointer;
  white-space: nowrap;
}
.od-nav-item:hover { background: color-mix(in srgb, var(--od-text) 5%, transparent); color: var(--od-text); }
.od-nav-item[data-active="true"] {
  background: var(--od-surface);
  color: var(--od-text);
  font-weight: 600;
  box-shadow: var(--od-shadow-xs);
  border: var(--od-border-width, 1px) solid var(--od-border-subtle);
}
.od-nav-lead { display: inline-flex; align-items: center; gap: 8px; min-width: 0; }
.od-nav-label { overflow: hidden; text-overflow: ellipsis; }
.od-nav-badge {
  font-size: 11px;
  font-variant-numeric: tabular-nums;
  padding: 1px 6px;
  border-radius: 999px;
  background: color-mix(in srgb, var(--od-text) 7%, transparent);
  color: var(--od-text-muted);
}
.od-stack[data-direction="horizontal"] > .od-nav-item {
  width: auto;
  padding: 5px 10px;
}

/* Badges */
.od-badge {
  display: inline-flex;
  align-items: center;
  align-self: flex-start;
  gap: 6px;
  padding: 3px 9px;
  border-radius: 999px;
  font-size: calc(var(--od-base-size, 14px) - 2px);
  font-weight: 500;
  line-height: 1.25;
  white-space: nowrap;
  flex-shrink: 0;
  border: 1px solid transparent;
  --od-tone: var(--od-text-muted);
}
.od-badge[data-tone="accent"] { --od-tone: var(--od-accent); }
.od-badge[data-tone="success"] { --od-tone: var(--od-success); }
.od-badge[data-tone="warning"] { --od-tone: var(--od-warning); }
.od-badge[data-tone="danger"] { --od-tone: var(--od-danger); }
.od-badge[data-tone="info"] { --od-tone: var(--od-info); }
.od-badge[data-variant="soft"] {
  color: var(--od-tone);
  background: color-mix(in srgb, var(--od-tone) 11%, var(--od-surface));
  border-color: color-mix(in srgb, var(--od-tone) 22%, transparent);
}
.od-badge[data-tone="neutral"][data-variant="soft"] {
  color: var(--od-text-muted);
  background: var(--od-surface-muted);
  border-color: var(--od-border);
}
.od-badge[data-variant="outline"] {
  color: var(--od-tone);
  background: transparent;
  border-color: color-mix(in srgb, var(--od-tone) 38%, var(--od-border));
}
.od-badge[data-variant="solid"] {
  color: var(--od-on-accent);
  background: var(--od-tone);
}
.od-badge-dot {
  width: 6px;
  height: 6px;
  border-radius: 999px;
  background: currentColor;
  flex-shrink: 0;
}

/* Metrics */
.od-metric {
  display: flex;
  flex-direction: column;
  gap: 3px;
  min-width: 0;
}
.od-metric-label {
  font-size: calc(var(--od-base-size, 14px) - 2px);
  font-weight: 500;
  color: var(--od-text-muted);
}
.od-metric-row {
  display: flex;
  align-items: baseline;
  gap: 8px;
  flex-wrap: wrap;
}
.od-metric-value {
  font-family: var(--od-font-heading);
  font-size: calc(var(--od-base-size, 14px) + 8px);
  font-weight: var(--od-heading-weight, 600);
  letter-spacing: -0.025em;
  line-height: 1.2;
  font-variant-numeric: tabular-nums;
  color: var(--od-text);
}
.od-metric-delta {
  font-size: calc(var(--od-base-size, 14px) - 2.5px);
  font-weight: 500;
  font-variant-numeric: tabular-nums;
  color: var(--od-text-muted);
}
.od-metric-delta[data-tone="success"] { color: var(--od-success); }
.od-metric-delta[data-tone="warning"] { color: var(--od-warning); }
.od-metric-delta[data-tone="danger"] { color: var(--od-danger); }
.od-metric-caption {
  font-size: calc(var(--od-base-size, 14px) - 2.5px);
  color: var(--od-text-subtle);
}

/* Progress */
.od-progress {
  display: flex;
  flex-direction: column;
  gap: 6px;
  width: 100%;
  min-width: 0;
  --od-p-color: var(--od-accent);
}
.od-progress[data-tone="success"] { --od-p-color: var(--od-success); }
.od-progress[data-tone="warning"] { --od-p-color: var(--od-warning); }
.od-progress[data-tone="danger"] { --od-p-color: var(--od-danger); }
.od-progress[data-tone="neutral"] { --od-p-color: var(--od-text-muted); }
.od-progress-head {
  display: flex;
  justify-content: space-between;
  align-items: baseline;
  gap: 8px;
  font-size: calc(var(--od-base-size, 14px) - 1.5px);
}
.od-progress-label { color: var(--od-text-muted); font-weight: 500; }
.od-progress-value { color: var(--od-text); font-weight: 600; font-variant-numeric: tabular-nums; }
.od-progress-track {
  width: 100%;
  height: 7px;
  border-radius: 999px;
  background: var(--od-surface-muted);
  border: 1px solid var(--od-border-subtle);
  overflow: hidden;
}
.od-progress[data-size="sm"] .od-progress-track { height: 5px; }
.od-progress-fill {
  height: 100%;
  border-radius: 999px;
  background: var(--od-p-color);
}

/* Visual Form Fields (non-submitting design chrome) */
.od-field {
  display: flex;
  flex-direction: column;
  gap: 5px;
  min-width: 0;
}
.od-field-label {
  font-size: calc(var(--od-base-size, 14px) - 1px);
  font-weight: 500;
  color: var(--od-text);
}
.od-field-req { color: var(--od-danger); margin-inline-start: 3px; }
.od-field-control {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  min-height: 36px;
  padding: 7px 11px;
  border-radius: var(--od-radius-sm, 6px);
  border: var(--od-border-width, 1px) solid var(--od-border);
  background: var(--od-surface);
  color: var(--od-text);
  font-size: calc(var(--od-base-size, 14px) - 0.5px);
  box-shadow: inset 0 1px 1px rgba(15, 23, 42, 0.03);
}
.od-field[data-field-type="textarea"] .od-field-control {
  align-items: flex-start;
  min-height: 78px;
  padding-block: 9px;
  line-height: 1.5;
}
.od-field-val { color: var(--od-text); overflow-wrap: break-word; }
.od-field-placeholder { color: var(--od-text-subtle); }
.od-field-chevron, .od-field-icon { color: var(--od-text-muted); flex-shrink: 0; font-size: 12px; display: inline-flex; }
.od-field-helper {
  font-size: calc(var(--od-base-size, 14px) - 2px);
  color: var(--od-text-subtle);
  line-height: 1.4;
}
.od-field--toggle {
  flex-direction: row;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 10px 12px;
  border-radius: var(--od-radius-sm, 6px);
  border: var(--od-border-width, 1px) solid var(--od-border-subtle);
  background: var(--od-surface-muted);
}
.od-field-toggle-copy { display: flex; flex-direction: column; gap: 2px; min-width: 0; }
.od-toggle-track {
  width: 36px;
  height: 20px;
  border-radius: 999px;
  padding: 2px;
  background: var(--od-border);
  display: inline-flex;
  align-items: center;
  flex-shrink: 0;
}
.od-toggle-track[data-checked="true"] {
  background: var(--od-accent);
  justify-content: flex-end;
}
.od-toggle-thumb {
  width: 16px;
  height: 16px;
  border-radius: 999px;
  background: #FFFFFF;
  box-shadow: 0 1px 2px rgba(15, 23, 42, 0.22);
}

/* Divider, Avatar, Key-Value */
.od-divider {
  border: 0;
  margin: 0;
  height: var(--od-border-width, 1px);
  width: 100%;
  background: var(--od-border-subtle);
}
.od-divider[data-orientation="vertical"] {
  width: var(--od-border-width, 1px);
  height: 18px;
}

.od-avatar {
  display: inline-flex;
  align-items: center;
  align-self: flex-start;
  gap: 8px;
  min-width: 0;
  --od-av-tone: var(--od-accent);
}
.od-avatar[data-tone="neutral"] { --od-av-tone: var(--od-text-muted); }
.od-avatar[data-tone="success"] { --od-av-tone: var(--od-success); }
.od-avatar[data-tone="warning"] { --od-av-tone: var(--od-warning); }
.od-avatar[data-tone="danger"] { --od-av-tone: var(--od-danger); }
.od-avatar[data-tone="info"] { --od-av-tone: var(--od-info); }
.od-avatar-circle {
  width: 28px;
  height: 28px;
  border-radius: 999px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  font-size: 11px;
  font-weight: 600;
  letter-spacing: 0.02em;
  background: color-mix(in srgb, var(--od-av-tone) 15%, var(--od-surface));
  color: var(--od-av-tone);
  border: 1px solid color-mix(in srgb, var(--od-av-tone) 24%, transparent);
  flex-shrink: 0;
}
.od-avatar[data-size="sm"] .od-avatar-circle { width: 22px; height: 22px; font-size: 10px; }
.od-avatar-label {
  font-size: calc(var(--od-base-size, 14px) - 1px);
  font-weight: 500;
  color: var(--od-text);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.od-kv {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 5px 0;
  font-size: calc(var(--od-base-size, 14px) - 1px);
}
.od-kv-label { color: var(--od-text-muted); flex-shrink: 0; }
.od-kv-value { color: var(--od-text); font-weight: 500; text-align: end; overflow-wrap: break-word; }
.od-kv-value[data-tone="muted"] { color: var(--od-text-muted); }
.od-kv-value[data-tone="accent"] { color: var(--od-accent); }
.od-kv-value[data-tone="success"] { color: var(--od-success); }
.od-kv-value[data-tone="warning"] { color: var(--od-warning); }
.od-kv-value[data-tone="danger"] { color: var(--od-danger); }

/* Embedded Local PNG Image (preserves aspect ratio, never overflows parent) */
.od-image {
  margin: 0;
  display: flex;
  flex-direction: column;
  gap: 6px;
  width: 100%;
  max-width: 100%;
  min-width: 0;
  flex-shrink: 1;
}
.od-image-frame {
  width: 100%;
  max-width: 100%;
  min-width: 0;
  overflow: hidden;
  display: flex;
  align-items: center;
  justify-content: center;
  background: var(--od-surface-muted);
  border: var(--od-border-width, 1px) solid var(--od-border-subtle);
  border-radius: var(--od-radius-sm, 6px);
}
.od-image-frame[data-image-border="none"] { border: 0; }
.od-image-frame[data-image-border="subtle"] { border: var(--od-border-width, 1px) solid var(--od-border-subtle); }
.od-image-frame[data-image-border="default"] { border: var(--od-border-width, 1px) solid var(--od-border); }
.od-image-frame[data-image-border="strong"] { border: var(--od-border-width, 1px) solid color-mix(in srgb, var(--od-text) 24%, var(--od-border)); }
.od-image-frame[data-image-border="accent"] { border: var(--od-border-width, 1px) solid color-mix(in srgb, var(--od-accent) 42%, var(--od-border)); }
.od-image-frame[data-image-radius="none"] { border-radius: 0; }
.od-image-frame[data-image-radius="sm"] { border-radius: var(--od-radius-sm); }
.od-image-frame[data-image-radius="md"] { border-radius: var(--od-radius-md); }
.od-image-frame[data-image-radius="lg"] { border-radius: var(--od-radius-lg); }
.od-image[data-max-height="sm"] .od-image-frame { max-height: 200px; }
.od-image[data-max-height="md"] .od-image-frame { max-height: 360px; }
.od-image[data-max-height="lg"] .od-image-frame { max-height: 540px; }
.od-image-img {
  display: block;
  max-width: 100%;
  width: auto;
  height: auto;
  object-fit: contain;
}
.od-image[data-max-height="sm"] .od-image-img { max-height: 200px; }
.od-image[data-max-height="md"] .od-image-img { max-height: 360px; }
.od-image[data-max-height="lg"] .od-image-img { max-height: 540px; }
.od-image[data-fit="cover"] .od-image-img {
  width: 100%;
  height: 100%;
  object-fit: cover;
}
.od-image[data-fit="cover"][data-max-height="sm"] .od-image-frame { height: 200px; }
.od-image[data-fit="cover"][data-max-height="md"] .od-image-frame { height: 360px; }
.od-image[data-fit="cover"][data-max-height="lg"] .od-image-frame { height: 540px; }
.od-image-caption {
  margin: 0;
  font-size: calc(var(--od-base-size, 14px) - 2px);
  color: var(--od-text-muted);
  line-height: 1.4;
  overflow-wrap: break-word;
}

/* Selection & Candidate Diff Highlight */
.od-node.is-selected { outline: 2px solid var(--orca-ring, Highlight); outline-offset: 2px; }
.od-node.is-candidate-changed {
  outline: 2px solid var(--od-accent, #2563EB);
  outline-offset: 2px;
  box-shadow: 0 0 0 4px color-mix(in srgb, var(--od-accent, #2563EB) 14%, transparent);
}

/* Container-responsive narrow viewport adaptation (keeps cards/progress/forms & primary actions intact) */
@container artboard (max-width: 780px) {
  .od-grid[data-columns="sidebar-main"] {
    grid-template-columns: minmax(0, 1fr);
    min-height: 0;
  }
  .od-grid[data-columns="sidebar-main"] > :first-child {
    border-inline-end: 0;
    border-bottom: var(--od-border-width, 1px) solid var(--od-border);
  }
  .od-grid[data-columns="main-aside"],
  .od-grid[data-columns="aside-main"] {
    grid-template-columns: minmax(0, 1fr);
  }
  .od-grid[data-columns="4"] {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
}

@container artboard (max-width: 560px) {
  .od-grid[data-columns="2"],
  .od-grid[data-columns="3"],
  .od-grid[data-columns="4"] {
    grid-template-columns: minmax(0, 1fr);
  }
  .od-stack[data-direction="horizontal"] {
    flex-wrap: wrap;
  }
  .od-card[data-direction="horizontal"] {
    flex-wrap: wrap;
  }
}

/* Candidate Diff UI */
.candidate-diff-list {
  margin: 0;
  padding-inline-start: 1.25em;
  display: grid;
  gap: 4px;
  font-size: 13px;
}
.candidate-compare-grid {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: 16px;
}
.candidate-compare-grid[data-view="split"]:not([data-narrow="true"]) {
  grid-template-columns: repeat(2, minmax(0, 1fr));
  align-items: start;
}
.candidate-compare-grid[data-view="split"][data-narrow="true"] {
  grid-template-columns: minmax(0, 1fr);
}
.candidate-compare-col {
  display: grid;
  gap: 8px;
  min-width: 0;
}
.candidate-compare-col[hidden],
.candidate-compare-badge[hidden],
.candidate-diff-list[hidden] {
  display: none;
}
.candidate-compare-badge {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  font-size: 12px;
  font-weight: 600;
  color: var(--orca-muted-foreground, GrayText);
}
button.commit[aria-pressed="true"] {
  background: var(--orca-primary, Highlight);
  color: var(--orca-primary-foreground, HighlightText);
  border-color: transparent;
}

/* --- Editor Chrome & Panes --- */
.banner {
  margin: 0;
  padding: 8px 14px;
  background: var(--orca-destructive, Maroon);
  color: var(--orca-destructive-foreground, white);
}
.banner[hidden], .error[hidden], .import-status[hidden], .hint[hidden], .import-stage[hidden] { display: none; }
.import-pane h2 { margin: 0; font-size: 14px; }
.hint, .import-status { margin: 0; color: var(--orca-muted-foreground, GrayText); }
.import-status { color: var(--orca-foreground, CanvasText); }
.import-actions { display: flex; gap: 8px; flex-wrap: wrap; }
textarea {
  font: inherit;
  padding: 6px 8px;
  border: 1px solid var(--orca-input, ButtonBorder);
  border-radius: 6px;
  background: var(--orca-background, Canvas);
  color: inherit;
  resize: vertical;
  min-height: 4.5em;
}
label { display: grid; gap: 4px; }
input, select, button.commit {
  font: inherit;
  padding: 6px 8px;
  border: 1px solid var(--orca-input, ButtonBorder);
  border-radius: 6px;
  background: var(--orca-background, Canvas);
  color: inherit;
}
button.commit {
  background: var(--orca-secondary, ButtonFace);
  color: var(--orca-secondary-foreground, ButtonText);
  cursor: pointer;
  justify-self: start;
}
button.commit:disabled {
  opacity: 0.55;
  cursor: not-allowed;
}
`

export function designSystemOverrideCss(colors: DesignSystemColors): string {
  return `.stage {
  --odesign-surface: ${colors.surface};
  --odesign-on-surface: ${colors.onSurface};
  --odesign-primary: ${colors.primary};
  --odesign-on-primary: ${colors.onPrimary};
}
`
}
