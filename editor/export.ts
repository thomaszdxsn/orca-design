import { matchButtonMappings, parseComponentMappingBytes, type ButtonMapping } from './component-mapping'
import {
  collectDocumentImages,
  DesignDocumentError,
  hasImageNodes,
  isContainerNode,
  isV2Document,
  MAX_DOCUMENT_BYTES,
  parseAndVerifyDesignDocument,
  type DesignDocument,
  type DesignNode,
  type DesignTokens,
  type ImageNode
} from './document'
import {
  parseDesignSystemBytes,
  type DesignSystemColors,
  type DesignSystemDocument
} from './design-system'
import {
  DesignGuideError,
  parseDesignGuideBytes,
  readHandoffStatements,
  type HandoffStatements,
  type ScreenDecisionEntry
} from './handoff-notes'
import { decodeStrictBase64, formatByteSize, MAX_IMAGE_PNG_BYTES } from './png'
import { designSystemOverrideCss, prototypeStyles, renderDesignTokenCss, renderReviewArtboards } from './render'

type MappingStatus = 'matched' | 'document-mismatch'
type MappingHandoff = { schemaVersion: 1; source: { sha256: string }; matches: readonly ButtonMapping[] }
type NotesHandoff = { sha256: string; statements: HandoffStatements }
type RecordedDesignGuide = { sha256: string }

export type ScreenDecisionProvenance = {
  screenId: string
  decision: 'approved' | 'not-covered' | 'not-declared'
  note?: string
}

export type DesignGuideProvenance =
  | { status: 'not-provided' }
  | { status: 'bytes-recorded'; sha256: string }
  | { status: 'declared-only'; declaredSha256: string }
  | { status: 'declaration-matched'; sha256: string }

export type HandoffProvenance = {
  decisions: {
    source: 'user-declared' | 'not-provided'
    screens: ScreenDecisionProvenance[]
  }
  designGuide: DesignGuideProvenance
  verificationBoundary: {
    authorOrApprovalVerified: false
    generatorGuideReadVerified: false
    guideComplianceVerified: false
  }
  nextStepCommand: 'bun scripts/odesign.ts open <saved.odesign>'
}

export type EmbeddedImageHandoffItem = {
  screenId: string
  nodeId: string
  alt: string
  width: number
  height: number
  mimeType: 'image/png'
  pngBytes: number
  pngSha256: string
  bytesIncluded: false
}
export type EmbeddedImagesHandoff = {
  bytesIncluded: false
  sourceNote: string
  items: EmbeddedImageHandoffItem[]
}
export type DesignExport = {
  html: string
  handoff: string
  componentMapping?: MappingStatus
  designGuideStatus?: DesignGuideProvenance['status']
}

export type DesignSystemExportInput = {
  bytes: BufferSource
  fileName?: string
}

export type DesignGuideExportInput = {
  bytes: BufferSource
  fileName?: string
}

const BASE_NOT_PROVIDED = ['designTokens', 'interactionStates', 'requirements'] as const

export async function sha256Hex(bytes: BufferSource): Promise<string> {
  const subtle = globalThis.crypto?.subtle
  if (!subtle) throw new Error('SHA-256 requires Web Crypto in a secure context')
  const hash = await subtle.digest('SHA-256', bytes)
  return Array.from(new Uint8Array(hash), (byte) => byte.toString(16).padStart(2, '0')).join('')
}

function escapeHtml(value: string): string {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
}

function reviewChrome(document: DesignDocument): { html: string; currentCss: string } {
  const links = document.screens
    .map((screen) => `<a href="#${escapeHtml(screen.id)}">${escapeHtml(screen.name)}</a>`)
    .join('')
  const currentSelectors = document.screens
    .map((screen) => `body:has(#${screen.id}:target) .review-nav a[href="#${screen.id}"]`)
    .join(',\n')
  const currentCss = `${currentSelectors} { font-weight: 600; text-decoration: underline; }
body:not(:has(.artboard:target)) .review-nav a[href="#${document.entryScreenId}"] { font-weight: 600; text-decoration: underline; }`
  return {
    html: `<header class="review-chrome">
<h1 class="review-title">${escapeHtml(document.name)}</h1>
<nav class="review-nav" aria-label="画板">${links}</nav>
</header>`,
    currentCss
  }
}


function reviewHtml(
  document: DesignDocument,
  sha256: string,
  system?: { sha256: string; colors: DesignSystemColors }
): string {
  const chrome = reviewChrome(document)
  const systemMeta = system
    ? `<meta name="odesign-system-sha256" content="${system.sha256}">\n`
    : ''
  const tokenCss = renderDesignTokenCss(document)
  const systemCss = system ? designSystemOverrideCss(system.colors) : ''
  const csp = hasImageNodes(document)
    ? "default-src 'none'; img-src data:; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'"
    : "default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'"
  return `<!doctype html>
<html>
<head>
<meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="${csp}">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="odesign-source-sha256" content="${sha256}">
${systemMeta}<title>${escapeHtml(document.name)} — Offline Review</title>
<style>
${prototypeStyles}
.artboard { box-sizing: border-box; overflow-wrap: anywhere; }
.artboard:not(:target):not(.is-entry), .stage:has(> .artboard:target) > .is-entry:not(:target) { display: none; }
a.el.button, a.od-button, a.od-nav-item { text-decoration: none; }
body { display: flex; flex-direction: column; }
.review-chrome {
  box-sizing: border-box;
  width: 100%;
  padding: 12px 16px;
  border-bottom: 1px solid var(--orca-border, ButtonBorder);
  background: var(--orca-card, Canvas);
  color: var(--orca-card-foreground, CanvasText);
}
.review-title {
  margin: 0 0 8px;
  font-size: 16px;
  font-weight: 600;
  line-height: 1.3;
  overflow-wrap: anywhere;
}
.review-nav { display: flex; flex-wrap: wrap; gap: 8px 12px; align-items: center; }
.review-nav a { color: inherit; text-decoration: none; padding: 4px 2px; border-radius: 4px; }
.review-nav a:focus-visible { outline: 2px solid var(--orca-primary, Highlight); outline-offset: 2px; }
${chrome.currentCss}
${tokenCss}${systemCss}</style>
</head>
<body>
${chrome.html}
<main class="stage">
${renderReviewArtboards(document)}
</main>
</body>
</html>
`
}

function redactImageNodeForHandoff(
  node: DesignNode,
  metaById: ReadonlyMap<string, EmbeddedImageHandoffItem>
): unknown {
  if (isContainerNode(node)) {
    return {
      ...node,
      children: node.children.map((child) => redactImageNodeForHandoff(child, metaById))
    }
  }
  if (node.kind === 'image') {
    const meta = metaById.get(node.id)
    const { pngBase64: _omitted, ...rest } = node satisfies ImageNode
    return {
      ...rest,
      pngBytes: meta?.pngBytes ?? 0,
      pngSha256: meta?.pngSha256 ?? '',
      bytesIncluded: false
    }
  }
  return node
}

async function buildEmbeddedImagesHandoff(
  document: DesignDocument
): Promise<{ embeddedImages?: EmbeddedImagesHandoff; handoffDocument: unknown }> {
  const images = collectDocumentImages(document)
  if (images.length === 0 || !isV2Document(document)) {
    return { handoffDocument: document }
  }
  const items: EmbeddedImageHandoffItem[] = []
  const metaById = new Map<string, EmbeddedImageHandoffItem>()
  for (const { screenId, node } of images) {
    const rawPng = decodeStrictBase64(node.pngBase64, MAX_IMAGE_PNG_BYTES)
    const pngSha256 = await sha256Hex(rawPng)
    const item: EmbeddedImageHandoffItem = {
      screenId,
      nodeId: node.id,
      alt: node.alt,
      width: node.width,
      height: node.height,
      mimeType: 'image/png',
      pngBytes: rawPng.byteLength,
      pngSha256,
      bytesIncluded: false
    }
    items.push(item)
    metaById.set(node.id, item)
  }
  const handoffDocument = {
    ...document,
    screens: document.screens.map((screen) => ({
      ...screen,
      root: redactImageNodeForHandoff(screen.root, metaById)
    }))
  }
  return {
    embeddedImages: {
      bytesIncluded: false,
      sourceNote: 'PNG 原始字节保留在 source.sha256 对应的已保存 .odesign 中；本交接 JSON 省略 base64 字节，可用 pngSha256 核验且不含本机路径。',
      items
    },
    handoffDocument
  }
}

function buildProvenance(
  document: DesignDocument,
  notes?: NotesHandoff,
  recordedGuide?: RecordedDesignGuide
): HandoffProvenance | undefined {
  const hasDecisions = Boolean(notes && notes.statements.decisions.length > 0)
  const declaredGuide = notes?.statements.designGuide
  if (!hasDecisions && !declaredGuide && !recordedGuide) {
    return undefined
  }
  const byScreen = new Map<string, ScreenDecisionEntry>()
  if (notes) {
    for (const entry of notes.statements.decisions) {
      byScreen.set(entry.screenId, entry)
    }
  }
  const screens: ScreenDecisionProvenance[] = document.screens.map((screen) => {
    const entry = byScreen.get(screen.id)
    if (!entry) return { screenId: screen.id, decision: 'not-declared' }
    return {
      screenId: screen.id,
      decision: entry.status,
      ...(entry.note !== undefined ? { note: entry.note } : {})
    }
  })

  let designGuide: DesignGuideProvenance
  if (recordedGuide && declaredGuide) {
    designGuide = { status: 'declaration-matched', sha256: recordedGuide.sha256 }
  } else if (recordedGuide) {
    designGuide = { status: 'bytes-recorded', sha256: recordedGuide.sha256 }
  } else if (declaredGuide) {
    designGuide = { status: 'declared-only', declaredSha256: declaredGuide.sha256 }
  } else {
    designGuide = { status: 'not-provided' }
  }

  return {
    decisions: {
      source: hasDecisions ? 'user-declared' : 'not-provided',
      screens
    },
    designGuide,
    verificationBoundary: {
      authorOrApprovalVerified: false,
      generatorGuideReadVerified: false,
      guideComplianceVerified: false
    },
    nextStepCommand: 'bun scripts/odesign.ts open <saved.odesign>'
  }
}

function handoffPayload(
  document: DesignDocument,
  handoffDocument: unknown,
  sha256: string,
  system?: { sha256: string; document: DesignSystemDocument },
  componentMapping?: MappingHandoff,
  notes?: NotesHandoff,
  embeddedImages?: EmbeddedImagesHandoff,
  provenance?: HandoffProvenance
) {
  const payload: {
    handoffVersion: 1
    source: { sha256: string }
    document: unknown
    embeddedImages?: EmbeddedImagesHandoff
    designTokens?: {
      colors?: DesignSystemColors
      tokens?: DesignTokens
      source?: { kind: 'document' }
    }
    designSystem?: { source: { sha256: string } }
    componentMapping?: MappingHandoff
    handoffNotes?: { schemaVersion: 1; source: { sha256: string } }
    requirements?: HandoffStatements['requirements']
    interactionStates?: HandoffStatements['interactionStates']
    provenance?: HandoffProvenance
    notProvided: string[]
  } = {
    handoffVersion: 1,
    source: { sha256 },
    document: handoffDocument,
    notProvided: [...BASE_NOT_PROVIDED]
  }
  if (embeddedImages) {
    payload.embeddedImages = embeddedImages
  }
  if (isV2Document(document)) {
    payload.designTokens = { tokens: document.tokens, source: { kind: 'document' } }
  }
  if (system) {
    payload.designTokens = { ...payload.designTokens, colors: system.document.colors }
    payload.designSystem = { source: { sha256: system.sha256 } }
  }
  if (payload.designTokens) {
    payload.notProvided = payload.notProvided.filter((key) => key !== 'designTokens')
  }
  if (componentMapping) payload.componentMapping = componentMapping
  if (notes) {
    payload.handoffNotes = { schemaVersion: 1, source: { sha256: notes.sha256 } }
    const { requirements, interactionStates } = notes.statements
    if (requirements.length) payload.requirements = requirements
    if (interactionStates.length) payload.interactionStates = interactionStates
    payload.notProvided = payload.notProvided.filter((key) =>
      (key !== 'requirements' || !payload.requirements) &&
      (key !== 'interactionStates' || !payload.interactionStates))
  }
  if (provenance) {
    payload.provenance = provenance
  }
  return payload
}

function isBoxedBytesInput<T extends { bytes: BufferSource }>(value: BufferSource | T): value is T {
  return typeof value === 'object' && value !== null && !ArrayBuffer.isView(value) && !(value instanceof ArrayBuffer) && 'bytes' in value
}

export async function buildDesignExport(
  bytes: BufferSource,
  designSystem?: BufferSource | DesignSystemExportInput,
  mapping?: { bytes: BufferSource; allowDocumentMismatch?: boolean },
  notesBytes?: BufferSource,
  designGuide?: BufferSource | DesignGuideExportInput
): Promise<DesignExport> {
  if (bytes.byteLength > MAX_DOCUMENT_BYTES) {
    throw new DesignDocumentError('too_large', `设计稿超过大小上限（${formatByteSize(MAX_DOCUMENT_BYTES)}）`)
  }
  const document = await parseAndVerifyDesignDocument(new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes))
  let mappingHandoff: MappingHandoff | undefined
  let mappingStatus: MappingStatus | undefined
  if (mapping) {
    const parsed = parseComponentMappingBytes(mapping.bytes)
    const matches = matchButtonMappings(parsed, document)
    if (matches) {
      mappingHandoff = { schemaVersion: parsed.schemaVersion, source: { sha256: await sha256Hex(mapping.bytes) }, matches }
      mappingStatus = 'matched'
    } else if (mapping.allowDocumentMismatch) {
      mappingStatus = 'document-mismatch'
    } else {
      throw new Error(`Component mapping documentId ${parsed.documentId} does not match saved document ${document.documentId}`)
    }
  }
  const sha256 = await sha256Hex(bytes)
  let notes: NotesHandoff | undefined
  if (notesBytes !== undefined) {
    const statements = readHandoffStatements(notesBytes, document, sha256)
    notes = { statements, sha256: await sha256Hex(notesBytes) }
  }
  let recordedGuide: RecordedDesignGuide | undefined
  if (designGuide !== undefined) {
    const guideBytes = isBoxedBytesInput(designGuide) ? designGuide.bytes : designGuide
    const guideFileName = isBoxedBytesInput(designGuide) ? designGuide.fileName : undefined
    parseDesignGuideBytes(guideBytes, guideFileName)
    const guideSha256 = await sha256Hex(guideBytes)
    if (notes?.statements.designGuide && notes.statements.designGuide.sha256 !== guideSha256) {
      throw new DesignGuideError('交接说明声明的设计规范摘要与所选设计规范文件的原始字节摘要不符')
    }
    recordedGuide = { sha256: guideSha256 }
  }
  let system:
    | { sha256: string; document: DesignSystemDocument; colors: DesignSystemColors }
    | undefined
  if (designSystem !== undefined) {
    const systemBytes = isBoxedBytesInput(designSystem) ? designSystem.bytes : designSystem
    const systemDocument = parseDesignSystemBytes(systemBytes)
    system = {
      document: systemDocument,
      colors: systemDocument.colors,
      sha256: await sha256Hex(systemBytes)
    }
  }
  const provenance = buildProvenance(document, notes, recordedGuide)
  const { embeddedImages, handoffDocument } = await buildEmbeddedImagesHandoff(document)
  const handoff = JSON.stringify(
    handoffPayload(document, handoffDocument, sha256, system, mappingHandoff, notes, embeddedImages, provenance),
    null,
    2
  )
  return {
    html: reviewHtml(document, sha256, system),
    handoff: `${handoff}\n`,
    ...(mappingStatus ? { componentMapping: mappingStatus } : {}),
    ...(provenance ? { designGuideStatus: provenance.designGuide.status } : {})
  }
}
