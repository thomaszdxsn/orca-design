import {
  createDocumentImageBudget,
  MAX_DOCUMENT_BYTES,
  MAX_DOCUMENT_IMAGE_PNG_BYTES,
  MAX_DOCUMENT_IMAGES,
  MAX_IMAGE_DECOMPRESSED_BYTES,
  MAX_IMAGE_DIMENSION,
  MAX_IMAGE_PIXELS,
  MAX_IMAGE_PNG_BYTES,
  MAX_PNG_ANCILLARY_BYTES,
  MAX_PNG_ICCP_DECOMPRESSED_BYTES,
  PngError,
  utf8ByteLength,
  validateEmbeddedPngBase64,
  verifyEmbeddedPngBase64Async,
  type ImageBudget
} from './png'

export {
  MAX_DOCUMENT_BYTES,
  MAX_DOCUMENT_IMAGE_PNG_BYTES,
  MAX_DOCUMENT_IMAGES,
  MAX_IMAGE_DECOMPRESSED_BYTES,
  MAX_IMAGE_DIMENSION,
  MAX_IMAGE_PIXELS,
  MAX_IMAGE_PNG_BYTES,
  MAX_PNG_ANCILLARY_BYTES,
  MAX_PNG_ICCP_DECOMPRESSED_BYTES
}

export const SCHEMA_VERSION = 1 as const
export const SCHEMA_VERSION_V2 = 2 as const
export const SUPPORTED_SCHEMA_VERSIONS = [SCHEMA_VERSION, SCHEMA_VERSION_V2] as const

export const ELEMENT_KINDS = ['heading', 'text', 'button'] as const
export type ElementKind = (typeof ELEMENT_KINDS)[number]

export const SCREEN_LAYOUTS = ['stack', 'two-column'] as const
export type ScreenLayout = (typeof SCREEN_LAYOUTS)[number]

export const ELEMENT_COLUMNS = ['left', 'right'] as const
export type ElementColumn = (typeof ELEMENT_COLUMNS)[number]

export const ID_PATTERN = /^[A-Za-z][A-Za-z0-9_-]{0,63}$/
export const HEX_COLOR_PATTERN = /^#[0-9A-Fa-f]{6}$/

export const MAX_SCREENS = 20
export const MAX_NODE_DEPTH = 12
export const MAX_NODES_PER_SCREEN = 300
export const MAX_TEXT_LENGTH = 2000

// --- V2 Bounded Design Tokens ---

export const FONT_FAMILIES = ['sans', 'serif', 'mono', 'editorial'] as const
export type FontFamilyToken = (typeof FONT_FAMILIES)[number]

export const TYPE_SCALES = ['compact', 'default', 'relaxed'] as const
export type TypeScaleToken = (typeof TYPE_SCALES)[number]

export const HEADING_WEIGHTS = [500, 600, 700] as const
export type HeadingWeightToken = (typeof HEADING_WEIGHTS)[number]

export const HEADING_TRACKINGS = ['tight', 'normal', 'wide'] as const
export type HeadingTrackingToken = (typeof HEADING_TRACKINGS)[number]

export const SPACING_UNITS = [4, 6, 8] as const
export type SpacingUnitToken = (typeof SPACING_UNITS)[number]

export const BORDER_WIDTHS = [1, 2] as const
export type BorderWidthToken = (typeof BORDER_WIDTHS)[number]

export const BORDER_STYLES = ['solid', 'none'] as const
export type BorderStyleToken = (typeof BORDER_STYLES)[number]

export const ELEVATION_MODES = ['flat', 'subtle', 'layered'] as const
export type ElevationToken = (typeof ELEVATION_MODES)[number]

export type DesignColorTokens = {
  canvas: string
  surface: string
  surfaceMuted: string
  text: string
  textMuted: string
  textSubtle?: string
  border: string
  borderSubtle?: string
  accent: string
  onAccent: string
  accentSoft?: string
  success?: string
  warning?: string
  danger?: string
  info?: string
}

export type DesignTypographyTokens = {
  fontFamily?: FontFamilyToken
  scale?: TypeScaleToken
  baseSize?: number
  headingWeight?: HeadingWeightToken
  headingTracking?: HeadingTrackingToken
}

export type DesignSpacingTokens = {
  unit?: SpacingUnitToken
  xs?: number
  sm?: number
  md?: number
  lg?: number
  xl?: number
}

export type DesignRadiusTokens = {
  sm?: number
  md?: number
  lg?: number
}

export type DesignBorderTokens = {
  width?: BorderWidthToken
  style?: BorderStyleToken
}

export type DesignTokens = {
  colors: DesignColorTokens
  typography?: DesignTypographyTokens
  spacing?: DesignSpacingTokens
  radius?: DesignRadiusTokens
  borders?: DesignBorderTokens
  elevation?: ElevationToken
  artboardWidth?: number
}

// --- V2 Bounded Composable Primitives ---

export const SPACE_SCALES = ['none', 'xs', 'sm', 'md', 'lg', 'xl'] as const
export type SpaceScale = (typeof SPACE_SCALES)[number]

export const RADIUS_SCALES = ['none', 'sm', 'md', 'lg', 'pill'] as const
export type RadiusScale = (typeof RADIUS_SCALES)[number]

export const SURFACE_ROLES = ['transparent', 'canvas', 'surface', 'muted', 'accent-soft'] as const
export type SurfaceRole = (typeof SURFACE_ROLES)[number]

export const BORDER_ROLES = ['none', 'subtle', 'default', 'strong', 'accent'] as const
export type BorderRole = (typeof BORDER_ROLES)[number]

export const SHADOW_ROLES = ['none', 'xs', 'sm', 'md'] as const
export type ShadowRole = (typeof SHADOW_ROLES)[number]

export const DENSITY_MODES = ['compact', 'comfortable', 'spacious'] as const
export type DensityMode = (typeof DENSITY_MODES)[number]

export const STACK_DIRECTIONS = ['vertical', 'horizontal'] as const
export type StackDirection = (typeof STACK_DIRECTIONS)[number]

export const ALIGN_MODES = ['start', 'center', 'end', 'stretch', 'baseline'] as const
export type AlignMode = (typeof ALIGN_MODES)[number]

export const JUSTIFY_MODES = ['start', 'center', 'end', 'between'] as const
export type JustifyMode = (typeof JUSTIFY_MODES)[number]

export const WIDTH_MODES = ['auto', 'full', 'grow', 'narrow'] as const
export type WidthMode = (typeof WIDTH_MODES)[number]

export const GRID_COLUMNS = ['2', '3', '4', 'sidebar-main', 'main-aside', 'aside-main'] as const
export type GridColumns = (typeof GRID_COLUMNS)[number]

export const HEADING_LEVELS = [1, 2, 3, 4] as const
export type HeadingLevel = (typeof HEADING_LEVELS)[number]

export const HEADING_TONES = ['default', 'muted', 'accent'] as const
export type HeadingTone = (typeof HEADING_TONES)[number]

export const TEXT_SIZES = ['xs', 'sm', 'md', 'lg'] as const
export type TextSize = (typeof TEXT_SIZES)[number]

export const TEXT_WEIGHTS = ['regular', 'medium', 'semibold'] as const
export type TextWeight = (typeof TEXT_WEIGHTS)[number]

export const TEXT_TONES = ['default', 'muted', 'subtle', 'accent', 'success', 'warning', 'danger', 'info'] as const
export type TextTone = (typeof TEXT_TONES)[number]

export const BADGE_TONES = ['neutral', 'accent', 'success', 'warning', 'danger', 'info'] as const
export type BadgeTone = (typeof BADGE_TONES)[number]

export const BADGE_VARIANTS = ['soft', 'outline', 'solid'] as const
export type BadgeVariant = (typeof BADGE_VARIANTS)[number]

export const BUTTON_VARIANTS = ['primary', 'secondary', 'outline', 'ghost', 'danger'] as const
export type ButtonVariant = (typeof BUTTON_VARIANTS)[number]

export const CONTROL_SIZES = ['sm', 'md', 'lg'] as const
export type ControlSize = (typeof CONTROL_SIZES)[number]

export const PROGRESS_TONES = ['accent', 'success', 'warning', 'danger', 'neutral'] as const
export type ProgressTone = (typeof PROGRESS_TONES)[number]

export const PROGRESS_SIZES = ['sm', 'md'] as const
export type ProgressSize = (typeof PROGRESS_SIZES)[number]

export const FIELD_TYPES = ['text', 'textarea', 'select', 'date', 'toggle'] as const
export type FieldType = (typeof FIELD_TYPES)[number]

export const DELTA_TONES = ['neutral', 'success', 'warning', 'danger'] as const
export type DeltaTone = (typeof DELTA_TONES)[number]

export const DIVIDER_ORIENTATIONS = ['horizontal', 'vertical'] as const
export type DividerOrientation = (typeof DIVIDER_ORIENTATIONS)[number]

export const AVATAR_SIZES = ['sm', 'md'] as const
export type AvatarSize = (typeof AVATAR_SIZES)[number]

export const IMAGE_FITS = ['contain', 'cover'] as const
export type ImageFit = (typeof IMAGE_FITS)[number]

export const IMAGE_MAX_HEIGHTS = ['none', 'sm', 'md', 'lg'] as const
export type ImageMaxHeight = (typeof IMAGE_MAX_HEIGHTS)[number]

export const IMAGE_RADIUS_SCALES = ['none', 'sm', 'md', 'lg'] as const
export type ImageRadiusScale = (typeof IMAGE_RADIUS_SCALES)[number]

export const MAX_IMAGE_ALT_LENGTH = 240
export const MAX_IMAGE_CAPTION_LENGTH = 240

export const ICON_GLYPHS = [
  'folder',
  'layers',
  'check',
  'clock',
  'flag',
  'users',
  'sliders',
  'spark',
  'alert',
  'plus',
  'edit',
  'arrow-left',
  'arrow-right',
  'archive',
  'search',
  'shield',
  'file'
] as const
export type IconGlyph = (typeof ICON_GLYPHS)[number]

export const CONTAINER_NODE_KINDS = ['stack', 'grid', 'card'] as const
export const LEAF_NODE_KINDS = [
  'heading',
  'text',
  'button',
  'nav-item',
  'badge',
  'metric',
  'progress',
  'field',
  'divider',
  'avatar',
  'kv',
  'image'
] as const
export const NODE_KINDS = [...CONTAINER_NODE_KINDS, ...LEAF_NODE_KINDS] as const
export type NodeKind = (typeof NODE_KINDS)[number]

export type StackNode = {
  id: string
  kind: 'stack'
  label?: string
  direction?: StackDirection
  gap?: SpaceScale
  padding?: SpaceScale
  align?: AlignMode
  justify?: JustifyMode
  wrap?: boolean
  surface?: SurfaceRole
  border?: BorderRole
  radius?: RadiusScale
  shadow?: ShadowRole
  width?: WidthMode
  children: DesignNode[]
}

export type GridNode = {
  id: string
  kind: 'grid'
  label?: string
  columns: GridColumns
  gap?: SpaceScale
  padding?: SpaceScale
  align?: AlignMode
  surface?: SurfaceRole
  border?: BorderRole
  radius?: RadiusScale
  children: DesignNode[]
}

export type CardNode = {
  id: string
  kind: 'card'
  label?: string
  density?: DensityMode
  direction?: StackDirection
  gap?: SpaceScale
  padding?: SpaceScale
  align?: AlignMode
  justify?: JustifyMode
  surface?: SurfaceRole
  border?: BorderRole
  radius?: RadiusScale
  shadow?: ShadowRole
  children: DesignNode[]
}

export type ContainerDesignNode = StackNode | GridNode | CardNode

export type HeadingNode = {
  id: string
  kind: 'heading'
  text: string
  level?: HeadingLevel
  tone?: HeadingTone
}

export type TextNode = {
  id: string
  kind: 'text'
  text: string
  size?: TextSize
  weight?: TextWeight
  tone?: TextTone
}

export type ButtonNode = {
  id: string
  kind: 'button'
  text: string
  variant?: ButtonVariant
  size?: ControlSize
  icon?: IconGlyph
  fullWidth?: boolean
  targetScreenId?: string
}

export type NavItemNode = {
  id: string
  kind: 'nav-item'
  text: string
  active?: boolean
  badge?: string
  icon?: IconGlyph
  targetScreenId?: string
}

export type BadgeNode = {
  id: string
  kind: 'badge'
  text: string
  tone?: BadgeTone
  variant?: BadgeVariant
  dot?: boolean
}

export type MetricNode = {
  id: string
  kind: 'metric'
  label: string
  value: string
  delta?: string
  deltaTone?: DeltaTone
  caption?: string
}

export type ProgressNode = {
  id: string
  kind: 'progress'
  label?: string
  value: number
  valueLabel?: string
  tone?: ProgressTone
  size?: ProgressSize
}

export type FieldNode = {
  id: string
  kind: 'field'
  label: string
  fieldType: FieldType
  value?: string
  placeholder?: string
  helper?: string
  required?: boolean
  checked?: boolean
  options?: string[]
}

export type DividerNode = {
  id: string
  kind: 'divider'
  orientation?: DividerOrientation
}

export type AvatarNode = {
  id: string
  kind: 'avatar'
  initials: string
  label?: string
  tone?: BadgeTone
  size?: AvatarSize
}

export type KvNode = {
  id: string
  kind: 'kv'
  label: string
  value: string
  tone?: TextTone
  badgeTone?: BadgeTone
}

export type ImageNode = {
  id: string
  kind: 'image'
  alt: string
  width: number
  height: number
  pngBase64: string
  fit?: ImageFit
  maxHeight?: ImageMaxHeight
  radius?: ImageRadiusScale
  border?: BorderRole
  caption?: string
}

export type LeafDesignNode =
  | HeadingNode
  | TextNode
  | ButtonNode
  | NavItemNode
  | BadgeNode
  | MetricNode
  | ProgressNode
  | FieldNode
  | DividerNode
  | AvatarNode
  | KvNode
  | ImageNode

export type DesignNode = ContainerDesignNode | LeafDesignNode

// --- V1 Legacy Types (100% preserved) ---

export type DesignElement = {
  id: string
  kind: ElementKind
  text: string
  targetScreenId?: string
  column?: ElementColumn
}

export type DesignScreenV1 = {
  id: string
  name: string
  layout?: ScreenLayout
  elements: DesignElement[]
}

export type DesignDocumentV1 = {
  schemaVersion: typeof SCHEMA_VERSION
  documentId: string
  name: string
  entryScreenId: string
  screens: DesignScreenV1[]
}

export type DesignScreenV2 = {
  id: string
  name: string
  root: ContainerDesignNode
}

export type DesignDocumentV2 = {
  schemaVersion: typeof SCHEMA_VERSION_V2
  documentId: string
  name: string
  entryScreenId: string
  tokens: DesignTokens
  screens: DesignScreenV2[]
}

export type DesignScreen = DesignScreenV1 | DesignScreenV2
export type DesignDocument = DesignDocumentV1 | DesignDocumentV2

export type FlatDesignItem = {
  id: string
  kind: string
  text: string
  targetScreenId?: string
  column?: ElementColumn
}

export function isV2Document(document: DesignDocument): document is DesignDocumentV2 {
  return document.schemaVersion === SCHEMA_VERSION_V2
}

export function isV2Screen(screen: DesignScreen): screen is DesignScreenV2 {
  return 'root' in screen
}

export function isContainerNode(node: DesignNode): node is ContainerDesignNode {
  return node.kind === 'stack' || node.kind === 'grid' || node.kind === 'card'
}

export class DesignDocumentError extends Error {
  readonly code: string

  constructor(code: string, message: string) {
    super(message)
    this.name = 'DesignDocumentError'
    this.code = code
  }
}

/**
 * Checks raw JSON text for duplicate keys in any object (including escaped spellings).
 * Assumes the caller has already parsed or will parse the text with JSON.parse.
 */
export function assertNoDuplicateJsonKeys(text: string): void {
  let index = 0
  const length = text.length

  const skipWhitespace = () => {
    while (index < length) {
      const code = text.charCodeAt(index)
      if (code === 0x20 || code === 0x09 || code === 0x0a || code === 0x0d) {
        index++
      } else {
        break
      }
    }
  }

  const skipString = (): void => {
    index++ // opening quote
    while (index < length) {
      const code = text.charCodeAt(index)
      if (code === 0x5c) {
        index += 2
      } else if (code === 0x22) {
        index++
        return
      } else {
        index++
      }
    }
    throw new DesignDocumentError('invalid_json', 'unterminated JSON string')
  }

  const readKeyString = (): string => {
    const start = index
    let hasEscape = false
    index++ // opening quote
    while (index < length) {
      const code = text.charCodeAt(index)
      if (code === 0x5c) {
        hasEscape = true
        index += 2
      } else if (code === 0x22) {
        const end = index
        index++
        return hasEscape ? (JSON.parse(text.slice(start, index)) as string) : text.slice(start + 1, end)
      } else {
        index++
      }
    }
    throw new DesignDocumentError('invalid_json', 'unterminated JSON string')
  }

  const scanValue = () => {
    skipWhitespace()
    if (index >= length) return
    const ch = text[index]
    if (ch === '"') {
      skipString()
      return
    }
    if (ch === '{') {
      index++
      skipWhitespace()
      const keys = new Set<string>()
      if (text[index] === '}') {
        index++
        return
      }
      while (index < length) {
        skipWhitespace()
        if (text[index] !== '"') return
        const key = readKeyString()
        if (keys.has(key)) {
          throw new DesignDocumentError('duplicate_key', `duplicate JSON key ${key}`)
        }
        keys.add(key)
        skipWhitespace()
        if (text[index] !== ':') return
        index++
        scanValue()
        skipWhitespace()
        if (text[index] === ',') {
          index++
          continue
        }
        if (text[index] === '}') {
          index++
          return
        }
        return
      }
      return
    }
    if (ch === '[') {
      index++
      skipWhitespace()
      if (text[index] === ']') {
        index++
        return
      }
      while (index < length) {
        scanValue()
        skipWhitespace()
        if (text[index] === ',') {
          index++
          continue
        }
        if (text[index] === ']') {
          index++
          return
        }
        return
      }
      return
    }
    while (index < length && !' \t\r\n,]}'.includes(text[index])) {
      index++
    }
  }

  scanValue()
}

function asRecord(value: unknown, code: string, message: string): Record<string, unknown> {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    throw new DesignDocumentError(code, message)
  }
  return value as Record<string, unknown>
}

function expectString(value: unknown, field: string, maxLength = MAX_TEXT_LENGTH): string {
  if (typeof value !== 'string') {
    throw new DesignDocumentError('invalid_field', `${field} must be a string`)
  }
  if (value.length > maxLength) {
    throw new DesignDocumentError('invalid_field', `${field} exceeds ${maxLength} chars`)
  }
  return value
}

function expectNonEmptyString(value: unknown, field: string, maxLength = MAX_TEXT_LENGTH): string {
  const str = expectString(value, field, maxLength)
  if (str.trim().length === 0) {
    throw new DesignDocumentError('invalid_field', `${field} must not be empty`)
  }
  return str
}

function expectOptionalString(value: unknown, field: string, maxLength = MAX_TEXT_LENGTH): string | undefined {
  if (value === undefined) return undefined
  return expectString(value, field, maxLength)
}

function expectOptionalBoolean(value: unknown, field: string): boolean | undefined {
  if (value === undefined) return undefined
  if (typeof value !== 'boolean') {
    throw new DesignDocumentError('invalid_field', `${field} must be a boolean`)
  }
  return value
}

function expectId(value: unknown, field: string): string {
  const id = expectString(value, field, 64)
  if (!ID_PATTERN.test(id)) {
    throw new DesignDocumentError('invalid_id', `${field} is not a stable id`)
  }
  return id
}

function expectHexColor(value: unknown, field: string): string {
  if (typeof value !== 'string' || !HEX_COLOR_PATTERN.test(value)) {
    throw new DesignDocumentError('invalid_token', `${field} must be a #RRGGBB color`)
  }
  return value
}

function expectOptionalHexColor(value: unknown, field: string): string | undefined {
  if (value === undefined) return undefined
  return expectHexColor(value, field)
}

function expectBoundedInt(value: unknown, field: string, min: number, max: number, code = 'invalid_field'): number {
  if (typeof value !== 'number' || !Number.isInteger(value) || value < min || value > max) {
    throw new DesignDocumentError(code, `${field} must be an integer between ${min} and ${max}`)
  }
  return value
}

function expectOptionalBoundedInt(value: unknown, field: string, min: number, max: number, code = 'invalid_token'): number | undefined {
  if (value === undefined) return undefined
  return expectBoundedInt(value, field, min, max, code)
}

function expectEnum<T extends string | number>(
  value: unknown,
  allowed: readonly T[],
  field: string,
  code = 'invalid_field'
): T {
  if (!(allowed as readonly unknown[]).includes(value)) {
    throw new DesignDocumentError(code, `${field} must be one of ${allowed.join(', ')}`)
  }
  return value as T
}

function expectOptionalEnum<T extends string | number>(
  value: unknown,
  allowed: readonly T[],
  field: string,
  code = 'invalid_field'
): T | undefined {
  if (value === undefined) return undefined
  return expectEnum(value, allowed, field, code)
}

function expectKind(value: unknown, field: string): ElementKind {
  const kind = expectString(value, field)
  if (!(ELEMENT_KINDS as readonly string[]).includes(kind)) {
    throw new DesignDocumentError('invalid_kind', `${field} is not a built-in element`)
  }
  return kind as ElementKind
}

function expectLayout(value: unknown, field: string): ScreenLayout {
  const layout = expectString(value, field)
  if (!(SCREEN_LAYOUTS as readonly string[]).includes(layout)) {
    throw new DesignDocumentError('invalid_layout', `${field} must be one of ${SCREEN_LAYOUTS.join(', ')}`)
  }
  return layout as ScreenLayout
}

function expectColumn(value: unknown, field: string): ElementColumn {
  const column = expectString(value, field)
  if (!(ELEMENT_COLUMNS as readonly string[]).includes(column)) {
    throw new DesignDocumentError('invalid_layout', `${field} must be one of ${ELEMENT_COLUMNS.join(', ')}`)
  }
  return column as ElementColumn
}

function rejectUnknownKeys(record: Record<string, unknown>, allowed: readonly string[], label: string) {
  for (const key of Object.keys(record)) {
    if (!allowed.includes(key)) {
      throw new DesignDocumentError('unknown_field', `${label} has unknown field ${key}`)
    }
  }
}

export function validateDesignTokens(value: unknown, label = 'tokens'): DesignTokens {
  const root = asRecord(value, 'invalid_token', `${label} must be an object`)
  rejectUnknownKeys(root, ['colors', 'typography', 'spacing', 'radius', 'borders', 'elevation', 'artboardWidth'], label)

  const colorsRec = asRecord(root.colors, 'invalid_token', `${label}.colors must be an object`)
  rejectUnknownKeys(
    colorsRec,
    [
      'canvas',
      'surface',
      'surfaceMuted',
      'text',
      'textMuted',
      'textSubtle',
      'border',
      'borderSubtle',
      'accent',
      'onAccent',
      'accentSoft',
      'success',
      'warning',
      'danger',
      'info'
    ],
    `${label}.colors`
  )
  const colors: DesignColorTokens = {
    canvas: expectHexColor(colorsRec.canvas, `${label}.colors.canvas`),
    surface: expectHexColor(colorsRec.surface, `${label}.colors.surface`),
    surfaceMuted: expectHexColor(colorsRec.surfaceMuted, `${label}.colors.surfaceMuted`),
    text: expectHexColor(colorsRec.text, `${label}.colors.text`),
    textMuted: expectHexColor(colorsRec.textMuted, `${label}.colors.textMuted`),
    border: expectHexColor(colorsRec.border, `${label}.colors.border`),
    accent: expectHexColor(colorsRec.accent, `${label}.colors.accent`),
    onAccent: expectHexColor(colorsRec.onAccent, `${label}.colors.onAccent`)
  }
  const optionalColors = ['textSubtle', 'borderSubtle', 'accentSoft', 'success', 'warning', 'danger', 'info'] as const
  for (const key of optionalColors) {
    const c = expectOptionalHexColor(colorsRec[key], `${label}.colors.${key}`)
    if (c !== undefined) colors[key] = c
  }

  const tokens: DesignTokens = { colors }

  if (root.typography !== undefined) {
    const typoRec = asRecord(root.typography, 'invalid_token', `${label}.typography must be an object`)
    rejectUnknownKeys(typoRec, ['fontFamily', 'scale', 'baseSize', 'headingWeight', 'headingTracking'], `${label}.typography`)
    const typography: DesignTypographyTokens = {}
    const fontFamily = expectOptionalEnum(typoRec.fontFamily, FONT_FAMILIES, `${label}.typography.fontFamily`, 'invalid_token')
    const scale = expectOptionalEnum(typoRec.scale, TYPE_SCALES, `${label}.typography.scale`, 'invalid_token')
    const baseSize = expectOptionalBoundedInt(typoRec.baseSize, `${label}.typography.baseSize`, 12, 16, 'invalid_token')
    const headingWeight = expectOptionalEnum(typoRec.headingWeight, HEADING_WEIGHTS, `${label}.typography.headingWeight`, 'invalid_token')
    const headingTracking = expectOptionalEnum(typoRec.headingTracking, HEADING_TRACKINGS, `${label}.typography.headingTracking`, 'invalid_token')
    if (fontFamily !== undefined) typography.fontFamily = fontFamily
    if (scale !== undefined) typography.scale = scale
    if (baseSize !== undefined) typography.baseSize = baseSize
    if (headingWeight !== undefined) typography.headingWeight = headingWeight
    if (headingTracking !== undefined) typography.headingTracking = headingTracking
    tokens.typography = typography
  }

  if (root.spacing !== undefined) {
    const spRec = asRecord(root.spacing, 'invalid_token', `${label}.spacing must be an object`)
    rejectUnknownKeys(spRec, ['unit', 'xs', 'sm', 'md', 'lg', 'xl'], `${label}.spacing`)
    const spacing: DesignSpacingTokens = {}
    const unit = expectOptionalEnum(spRec.unit, SPACING_UNITS, `${label}.spacing.unit`, 'invalid_token')
    const xs = expectOptionalBoundedInt(spRec.xs, `${label}.spacing.xs`, 2, 12, 'invalid_token')
    const sm = expectOptionalBoundedInt(spRec.sm, `${label}.spacing.sm`, 4, 20, 'invalid_token')
    const md = expectOptionalBoundedInt(spRec.md, `${label}.spacing.md`, 8, 32, 'invalid_token')
    const lg = expectOptionalBoundedInt(spRec.lg, `${label}.spacing.lg`, 12, 48, 'invalid_token')
    const xl = expectOptionalBoundedInt(spRec.xl, `${label}.spacing.xl`, 16, 64, 'invalid_token')
    if (unit !== undefined) spacing.unit = unit
    if (xs !== undefined) spacing.xs = xs
    if (sm !== undefined) spacing.sm = sm
    if (md !== undefined) spacing.md = md
    if (lg !== undefined) spacing.lg = lg
    if (xl !== undefined) spacing.xl = xl
    tokens.spacing = spacing
  }

  if (root.radius !== undefined) {
    const radRec = asRecord(root.radius, 'invalid_token', `${label}.radius must be an object`)
    rejectUnknownKeys(radRec, ['sm', 'md', 'lg'], `${label}.radius`)
    const radius: DesignRadiusTokens = {}
    const sm = expectOptionalBoundedInt(radRec.sm, `${label}.radius.sm`, 0, 12, 'invalid_token')
    const md = expectOptionalBoundedInt(radRec.md, `${label}.radius.md`, 0, 20, 'invalid_token')
    const lg = expectOptionalBoundedInt(radRec.lg, `${label}.radius.lg`, 0, 28, 'invalid_token')
    if (sm !== undefined) radius.sm = sm
    if (md !== undefined) radius.md = md
    if (lg !== undefined) radius.lg = lg
    tokens.radius = radius
  }

  if (root.borders !== undefined) {
    const borderRec = asRecord(root.borders, 'invalid_token', `${label}.borders must be an object`)
    rejectUnknownKeys(borderRec, ['width', 'style'], `${label}.borders`)
    const borders: DesignBorderTokens = {}
    const width = expectOptionalEnum(borderRec.width, BORDER_WIDTHS, `${label}.borders.width`, 'invalid_token')
    const style = expectOptionalEnum(borderRec.style, BORDER_STYLES, `${label}.borders.style`, 'invalid_token')
    if (width !== undefined) borders.width = width
    if (style !== undefined) borders.style = style
    tokens.borders = borders
  }

  const elevation = expectOptionalEnum(root.elevation, ELEVATION_MODES, `${label}.elevation`, 'invalid_token')
  if (elevation !== undefined) tokens.elevation = elevation

  const artboardWidth = expectOptionalBoundedInt(root.artboardWidth, `${label}.artboardWidth`, 720, 1280, 'invalid_token')
  if (artboardWidth !== undefined) tokens.artboardWidth = artboardWidth

  return tokens
}

export function validateDesignNode(
  value: unknown,
  label: string,
  nodeIds: Set<string>,
  state: { depth: number; count: number; imageBudget?: ImageBudget }
): DesignNode {
  if (state.depth > MAX_NODE_DEPTH) {
    throw new DesignDocumentError('max_depth', `${label} exceeds maximum nesting depth ${MAX_NODE_DEPTH}`)
  }
  state.count++
  if (state.count > MAX_NODES_PER_SCREEN) {
    throw new DesignDocumentError('max_nodes', `${label} exceeds maximum ${MAX_NODES_PER_SCREEN} nodes per screen`)
  }

  const rec = asRecord(value, 'invalid_node', `${label} must be an object`)
  const id = expectId(rec.id, `${label}.id`)
  if (nodeIds.has(id)) {
    throw new DesignDocumentError('duplicate_id', `duplicate node id ${id}`)
  }
  nodeIds.add(id)

  const kind = expectEnum(rec.kind, NODE_KINDS, `${label}.kind`, 'invalid_kind')

  const validateChildren = (): DesignNode[] => {
    if (!Array.isArray(rec.children)) {
      throw new DesignDocumentError('invalid_children', `${label}.children must be an array`)
    }
    return rec.children.map((child, idx) =>
      validateDesignNode(child, `${label}.children[${idx}]`, nodeIds, {
        depth: state.depth + 1,
        get count() {
          return state.count
        },
        set count(next: number) {
          state.count = next
        },
        imageBudget: state.imageBudget
      })
    )
  }

  switch (kind) {
    case 'stack': {
      rejectUnknownKeys(
        rec,
        ['id', 'kind', 'label', 'direction', 'gap', 'padding', 'align', 'justify', 'wrap', 'surface', 'border', 'radius', 'shadow', 'width', 'children'],
        label
      )
      const node: StackNode = { id, kind, children: validateChildren() }
      const nodeLabel = expectOptionalString(rec.label, `${label}.label`, 120)
      const direction = expectOptionalEnum(rec.direction, STACK_DIRECTIONS, `${label}.direction`)
      const gap = expectOptionalEnum(rec.gap, SPACE_SCALES, `${label}.gap`)
      const padding = expectOptionalEnum(rec.padding, SPACE_SCALES, `${label}.padding`)
      const align = expectOptionalEnum(rec.align, ALIGN_MODES, `${label}.align`)
      const justify = expectOptionalEnum(rec.justify, JUSTIFY_MODES, `${label}.justify`)
      const wrap = expectOptionalBoolean(rec.wrap, `${label}.wrap`)
      const surface = expectOptionalEnum(rec.surface, SURFACE_ROLES, `${label}.surface`)
      const border = expectOptionalEnum(rec.border, BORDER_ROLES, `${label}.border`)
      const radius = expectOptionalEnum(rec.radius, RADIUS_SCALES, `${label}.radius`)
      const shadow = expectOptionalEnum(rec.shadow, SHADOW_ROLES, `${label}.shadow`)
      const width = expectOptionalEnum(rec.width, WIDTH_MODES, `${label}.width`)
      if (nodeLabel !== undefined) node.label = nodeLabel
      if (direction !== undefined) node.direction = direction
      if (gap !== undefined) node.gap = gap
      if (padding !== undefined) node.padding = padding
      if (align !== undefined) node.align = align
      if (justify !== undefined) node.justify = justify
      if (wrap !== undefined) node.wrap = wrap
      if (surface !== undefined) node.surface = surface
      if (border !== undefined) node.border = border
      if (radius !== undefined) node.radius = radius
      if (shadow !== undefined) node.shadow = shadow
      if (width !== undefined) node.width = width
      return node
    }
    case 'grid': {
      rejectUnknownKeys(
        rec,
        ['id', 'kind', 'label', 'columns', 'gap', 'padding', 'align', 'surface', 'border', 'radius', 'children'],
        label
      )
      const columns = expectEnum(rec.columns, GRID_COLUMNS, `${label}.columns`, 'invalid_layout')
      const node: GridNode = { id, kind, columns, children: validateChildren() }
      const nodeLabel = expectOptionalString(rec.label, `${label}.label`, 120)
      const gap = expectOptionalEnum(rec.gap, SPACE_SCALES, `${label}.gap`)
      const padding = expectOptionalEnum(rec.padding, SPACE_SCALES, `${label}.padding`)
      const align = expectOptionalEnum(rec.align, ALIGN_MODES, `${label}.align`)
      const surface = expectOptionalEnum(rec.surface, SURFACE_ROLES, `${label}.surface`)
      const border = expectOptionalEnum(rec.border, BORDER_ROLES, `${label}.border`)
      const radius = expectOptionalEnum(rec.radius, RADIUS_SCALES, `${label}.radius`)
      if (nodeLabel !== undefined) node.label = nodeLabel
      if (gap !== undefined) node.gap = gap
      if (padding !== undefined) node.padding = padding
      if (align !== undefined) node.align = align
      if (surface !== undefined) node.surface = surface
      if (border !== undefined) node.border = border
      if (radius !== undefined) node.radius = radius
      return node
    }
    case 'card': {
      rejectUnknownKeys(
        rec,
        ['id', 'kind', 'label', 'density', 'direction', 'gap', 'padding', 'align', 'justify', 'surface', 'border', 'radius', 'shadow', 'children'],
        label
      )
      const node: CardNode = { id, kind, children: validateChildren() }
      const nodeLabel = expectOptionalString(rec.label, `${label}.label`, 120)
      const density = expectOptionalEnum(rec.density, DENSITY_MODES, `${label}.density`)
      const direction = expectOptionalEnum(rec.direction, STACK_DIRECTIONS, `${label}.direction`)
      const gap = expectOptionalEnum(rec.gap, SPACE_SCALES, `${label}.gap`)
      const padding = expectOptionalEnum(rec.padding, SPACE_SCALES, `${label}.padding`)
      const align = expectOptionalEnum(rec.align, ALIGN_MODES, `${label}.align`)
      const justify = expectOptionalEnum(rec.justify, JUSTIFY_MODES, `${label}.justify`)
      const surface = expectOptionalEnum(rec.surface, SURFACE_ROLES, `${label}.surface`)
      const border = expectOptionalEnum(rec.border, BORDER_ROLES, `${label}.border`)
      const radius = expectOptionalEnum(rec.radius, RADIUS_SCALES, `${label}.radius`)
      const shadow = expectOptionalEnum(rec.shadow, SHADOW_ROLES, `${label}.shadow`)
      if (nodeLabel !== undefined) node.label = nodeLabel
      if (density !== undefined) node.density = density
      if (direction !== undefined) node.direction = direction
      if (gap !== undefined) node.gap = gap
      if (padding !== undefined) node.padding = padding
      if (align !== undefined) node.align = align
      if (justify !== undefined) node.justify = justify
      if (surface !== undefined) node.surface = surface
      if (border !== undefined) node.border = border
      if (radius !== undefined) node.radius = radius
      if (shadow !== undefined) node.shadow = shadow
      return node
    }
    case 'heading': {
      rejectUnknownKeys(rec, ['id', 'kind', 'text', 'level', 'tone'], label)
      const node: HeadingNode = { id, kind, text: expectString(rec.text, `${label}.text`) }
      const level = expectOptionalEnum(rec.level, HEADING_LEVELS, `${label}.level`)
      const tone = expectOptionalEnum(rec.tone, HEADING_TONES, `${label}.tone`)
      if (level !== undefined) node.level = level
      if (tone !== undefined) node.tone = tone
      return node
    }
    case 'text': {
      rejectUnknownKeys(rec, ['id', 'kind', 'text', 'size', 'weight', 'tone'], label)
      const node: TextNode = { id, kind, text: expectString(rec.text, `${label}.text`) }
      const size = expectOptionalEnum(rec.size, TEXT_SIZES, `${label}.size`)
      const weight = expectOptionalEnum(rec.weight, TEXT_WEIGHTS, `${label}.weight`)
      const tone = expectOptionalEnum(rec.tone, TEXT_TONES, `${label}.tone`)
      if (size !== undefined) node.size = size
      if (weight !== undefined) node.weight = weight
      if (tone !== undefined) node.tone = tone
      return node
    }
    case 'button': {
      rejectUnknownKeys(rec, ['id', 'kind', 'text', 'variant', 'size', 'icon', 'fullWidth', 'targetScreenId'], label)
      const node: ButtonNode = { id, kind, text: expectString(rec.text, `${label}.text`) }
      const variant = expectOptionalEnum(rec.variant, BUTTON_VARIANTS, `${label}.variant`)
      const size = expectOptionalEnum(rec.size, CONTROL_SIZES, `${label}.size`)
      const icon = expectOptionalEnum(rec.icon, ICON_GLYPHS, `${label}.icon`)
      const fullWidth = expectOptionalBoolean(rec.fullWidth, `${label}.fullWidth`)
      const targetScreenId = rec.targetScreenId === undefined ? undefined : expectId(rec.targetScreenId, `${label}.targetScreenId`)
      if (variant !== undefined) node.variant = variant
      if (size !== undefined) node.size = size
      if (icon !== undefined) node.icon = icon
      if (fullWidth !== undefined) node.fullWidth = fullWidth
      if (targetScreenId !== undefined) node.targetScreenId = targetScreenId
      return node
    }
    case 'nav-item': {
      rejectUnknownKeys(rec, ['id', 'kind', 'text', 'active', 'badge', 'icon', 'targetScreenId'], label)
      const node: NavItemNode = { id, kind, text: expectNonEmptyString(rec.text, `${label}.text`, 120) }
      const active = expectOptionalBoolean(rec.active, `${label}.active`)
      const badge = expectOptionalString(rec.badge, `${label}.badge`, 32)
      const icon = expectOptionalEnum(rec.icon, ICON_GLYPHS, `${label}.icon`)
      const targetScreenId = rec.targetScreenId === undefined ? undefined : expectId(rec.targetScreenId, `${label}.targetScreenId`)
      if (active !== undefined) node.active = active
      if (badge !== undefined) node.badge = badge
      if (icon !== undefined) node.icon = icon
      if (targetScreenId !== undefined) node.targetScreenId = targetScreenId
      return node
    }
    case 'badge': {
      rejectUnknownKeys(rec, ['id', 'kind', 'text', 'tone', 'variant', 'dot'], label)
      const node: BadgeNode = { id, kind, text: expectNonEmptyString(rec.text, `${label}.text`, 64) }
      const tone = expectOptionalEnum(rec.tone, BADGE_TONES, `${label}.tone`)
      const variant = expectOptionalEnum(rec.variant, BADGE_VARIANTS, `${label}.variant`)
      const dot = expectOptionalBoolean(rec.dot, `${label}.dot`)
      if (tone !== undefined) node.tone = tone
      if (variant !== undefined) node.variant = variant
      if (dot !== undefined) node.dot = dot
      return node
    }
    case 'metric': {
      rejectUnknownKeys(rec, ['id', 'kind', 'label', 'value', 'delta', 'deltaTone', 'caption'], label)
      const node: MetricNode = {
        id,
        kind,
        label: expectNonEmptyString(rec.label, `${label}.label`, 120),
        value: expectNonEmptyString(rec.value, `${label}.value`, 64)
      }
      const delta = expectOptionalString(rec.delta, `${label}.delta`, 64)
      const deltaTone = expectOptionalEnum(rec.deltaTone, DELTA_TONES, `${label}.deltaTone`)
      const caption = expectOptionalString(rec.caption, `${label}.caption`, 160)
      if (delta !== undefined) node.delta = delta
      if (deltaTone !== undefined) node.deltaTone = deltaTone
      if (caption !== undefined) node.caption = caption
      return node
    }
    case 'progress': {
      rejectUnknownKeys(rec, ['id', 'kind', 'label', 'value', 'valueLabel', 'tone', 'size'], label)
      const valueNum = expectBoundedInt(rec.value, `${label}.value`, 0, 100)
      const node: ProgressNode = { id, kind, value: valueNum }
      const pLabel = expectOptionalString(rec.label, `${label}.label`, 120)
      const valueLabel = expectOptionalString(rec.valueLabel, `${label}.valueLabel`, 48)
      const tone = expectOptionalEnum(rec.tone, PROGRESS_TONES, `${label}.tone`)
      const size = expectOptionalEnum(rec.size, PROGRESS_SIZES, `${label}.size`)
      if (pLabel !== undefined) node.label = pLabel
      if (valueLabel !== undefined) node.valueLabel = valueLabel
      if (tone !== undefined) node.tone = tone
      if (size !== undefined) node.size = size
      return node
    }
    case 'field': {
      rejectUnknownKeys(rec, ['id', 'kind', 'label', 'fieldType', 'value', 'placeholder', 'helper', 'required', 'checked', 'options'], label)
      const fieldType = expectEnum(rec.fieldType, FIELD_TYPES, `${label}.fieldType`)
      const node: FieldNode = {
        id,
        kind,
        label: expectNonEmptyString(rec.label, `${label}.label`, 120),
        fieldType
      }
      const val = expectOptionalString(rec.value, `${label}.value`)
      const placeholder = expectOptionalString(rec.placeholder, `${label}.placeholder`, 240)
      const helper = expectOptionalString(rec.helper, `${label}.helper`, 300)
      const required = expectOptionalBoolean(rec.required, `${label}.required`)
      const checked = expectOptionalBoolean(rec.checked, `${label}.checked`)
      if (val !== undefined) node.value = val
      if (placeholder !== undefined) node.placeholder = placeholder
      if (helper !== undefined) node.helper = helper
      if (required !== undefined) node.required = required
      if (checked !== undefined) node.checked = checked
      if (rec.options !== undefined) {
        if (!Array.isArray(rec.options) || rec.options.length === 0 || rec.options.length > 20) {
          throw new DesignDocumentError('invalid_field', `${label}.options must be an array of 1..20 strings`)
        }
        node.options = rec.options.map((opt, idx) => expectNonEmptyString(opt, `${label}.options[${idx}]`, 120))
      }
      return node
    }
    case 'divider': {
      rejectUnknownKeys(rec, ['id', 'kind', 'orientation'], label)
      const node: DividerNode = { id, kind }
      const orientation = expectOptionalEnum(rec.orientation, DIVIDER_ORIENTATIONS, `${label}.orientation`)
      if (orientation !== undefined) node.orientation = orientation
      return node
    }
    case 'avatar': {
      rejectUnknownKeys(rec, ['id', 'kind', 'initials', 'label', 'tone', 'size'], label)
      const initials = expectNonEmptyString(rec.initials, `${label}.initials`, 3)
      const node: AvatarNode = { id, kind, initials }
      const aLabel = expectOptionalString(rec.label, `${label}.label`, 120)
      const tone = expectOptionalEnum(rec.tone, BADGE_TONES, `${label}.tone`)
      const size = expectOptionalEnum(rec.size, AVATAR_SIZES, `${label}.size`)
      if (aLabel !== undefined) node.label = aLabel
      if (tone !== undefined) node.tone = tone
      if (size !== undefined) node.size = size
      return node
    }
    case 'kv': {
      rejectUnknownKeys(rec, ['id', 'kind', 'label', 'value', 'tone', 'badgeTone'], label)
      const node: KvNode = {
        id,
        kind,
        label: expectNonEmptyString(rec.label, `${label}.label`, 120),
        value: expectNonEmptyString(rec.value, `${label}.value`, 240)
      }
      const tone = expectOptionalEnum(rec.tone, TEXT_TONES, `${label}.tone`)
      const badgeTone = expectOptionalEnum(rec.badgeTone, BADGE_TONES, `${label}.badgeTone`)
      if (tone !== undefined) node.tone = tone
      if (badgeTone !== undefined) node.badgeTone = badgeTone
      return node
    }
    case 'image': {
      rejectUnknownKeys(
        rec,
        ['id', 'kind', 'alt', 'width', 'height', 'pngBase64', 'fit', 'maxHeight', 'radius', 'border', 'caption'],
        label
      )
      const alt = expectNonEmptyString(rec.alt, `${label}.alt`, MAX_IMAGE_ALT_LENGTH)
      const width = expectBoundedInt(rec.width, `${label}.width`, 1, MAX_IMAGE_DIMENSION)
      const height = expectBoundedInt(rec.height, `${label}.height`, 1, MAX_IMAGE_DIMENSION)
      if (width * height > MAX_IMAGE_PIXELS) {
        throw new DesignDocumentError(
          'invalid_png_dimensions',
          `${label} pixel count ${width * height} exceeds maximum ${MAX_IMAGE_PIXELS}`
        )
      }
      try {
        validateEmbeddedPngBase64(rec.pngBase64, { width, height }, state.imageBudget, label)
      } catch (error) {
        if (error instanceof PngError) {
          throw new DesignDocumentError(error.code, error.message)
        }
        throw error
      }
      const node: ImageNode = {
        id,
        kind,
        alt,
        width,
        height,
        pngBase64: rec.pngBase64 as string
      }
      const fit = expectOptionalEnum(rec.fit, IMAGE_FITS, `${label}.fit`)
      const maxHeight = expectOptionalEnum(rec.maxHeight, IMAGE_MAX_HEIGHTS, `${label}.maxHeight`)
      const radius = expectOptionalEnum(rec.radius, IMAGE_RADIUS_SCALES, `${label}.radius`)
      const border = expectOptionalEnum(rec.border, BORDER_ROLES, `${label}.border`)
      const caption = expectOptionalString(rec.caption, `${label}.caption`, MAX_IMAGE_CAPTION_LENGTH)
      if (fit !== undefined) node.fit = fit
      if (maxHeight !== undefined) node.maxHeight = maxHeight
      if (radius !== undefined) node.radius = radius
      if (border !== undefined) node.border = border
      if (caption !== undefined) node.caption = caption
      return node
    }
  }
}

export function validateDesignScreen(
  screenValue: unknown,
  label: string,
  screenIds: Set<string>,
  elementIds: Set<string>
): DesignScreenV1 {
  const screen = asRecord(screenValue, 'invalid_screen', `${label} must be an object`)
  rejectUnknownKeys(screen, ['id', 'name', 'layout', 'elements'], label)
  const id = expectId(screen.id, `${label}.id`)
  if (screenIds.has(id)) {
    throw new DesignDocumentError('duplicate_id', `duplicate screen id ${id}`)
  }
  screenIds.add(id)
  const screenName = expectString(screen.name, `${label}.name`)
  if (screenName.length === 0) {
    throw new DesignDocumentError('invalid_field', `${label}.name must not be empty`)
  }
  const layout = screen.layout === undefined ? undefined : expectLayout(screen.layout, `${label}.layout`)
  if (!Array.isArray(screen.elements)) {
    throw new DesignDocumentError('invalid_elements', `${label}.elements must be an array`)
  }
  const elements: DesignElement[] = []
  let leftCount = 0
  let rightCount = 0
  for (const [elementIndex, elementValue] of screen.elements.entries()) {
    const elementLabel = `${label}.elements[${elementIndex}]`
    const element = asRecord(elementValue, 'invalid_element', `${elementLabel} must be an object`)
    rejectUnknownKeys(element, ['id', 'kind', 'text', 'targetScreenId', 'column'], elementLabel)
    const elementId = expectId(element.id, `${elementLabel}.id`)
    if (elementIds.has(elementId)) {
      throw new DesignDocumentError('duplicate_id', `duplicate element id ${elementId}`)
    }
    elementIds.add(elementId)
    const kind = expectKind(element.kind, `${elementLabel}.kind`)
    const text = expectString(element.text, `${elementLabel}.text`)
    let targetScreenId: string | undefined
    if (element.targetScreenId !== undefined) {
      if (kind !== 'button') {
        throw new DesignDocumentError('invalid_target', `${elementLabel} cannot declare a jump target`)
      }
      targetScreenId = expectId(element.targetScreenId, `${elementLabel}.targetScreenId`)
    }
    let column: ElementColumn | undefined
    if (layout === 'two-column') {
      if (element.column === undefined) {
        throw new DesignDocumentError('invalid_layout', `${elementLabel}.column is required for two-column layout`)
      }
      column = expectColumn(element.column, `${elementLabel}.column`)
      if (column === 'left') leftCount++
      else rightCount++
    } else if (element.column !== undefined) {
      throw new DesignDocumentError('invalid_layout', `${elementLabel}.column is only allowed on two-column screens`)
    }
    const normalized: DesignElement = { id: elementId, kind, text }
    if (targetScreenId !== undefined) normalized.targetScreenId = targetScreenId
    if (column !== undefined) normalized.column = column
    elements.push(normalized)
  }
  if (layout === 'two-column' && (leftCount === 0 || rightCount === 0)) {
    throw new DesignDocumentError('invalid_layout', `${label} two-column layout requires at least one left and one right element`)
  }
  return layout === undefined ? { id, name: screenName, elements } : { id, name: screenName, layout, elements }
}

export function validateDesignScreenV2(
  screenValue: unknown,
  label: string,
  screenIds: Set<string>,
  nodeIds: Set<string>,
  imageBudget?: ImageBudget
): DesignScreenV2 {
  const screen = asRecord(screenValue, 'invalid_screen', `${label} must be an object`)
  rejectUnknownKeys(screen, ['id', 'name', 'root'], label)
  const id = expectId(screen.id, `${label}.id`)
  if (screenIds.has(id)) {
    throw new DesignDocumentError('duplicate_id', `duplicate screen id ${id}`)
  }
  screenIds.add(id)
  const screenName = expectString(screen.name, `${label}.name`)
  if (screenName.length === 0) {
    throw new DesignDocumentError('invalid_field', `${label}.name must not be empty`)
  }
  const rootNode = validateDesignNode(screen.root, `${label}.root`, nodeIds, {
    depth: 0,
    count: 0,
    imageBudget: imageBudget ?? createDocumentImageBudget()
  })
  if (!isContainerNode(rootNode)) {
    throw new DesignDocumentError('invalid_screen', `${label}.root must be a container node (stack, grid, or card)`)
  }
  return { id, name: screenName, root: rootNode }
}

export function walkDesignNodes(
  node: DesignNode,
  visitor: (node: DesignNode, parent: ContainerDesignNode | null, index: number) => void,
  parent: ContainerDesignNode | null = null,
  index = 0
): void {
  visitor(node, parent, index)
  if (isContainerNode(node)) {
    for (const [childIdx, child] of node.children.entries()) {
      walkDesignNodes(child, visitor, node, childIdx)
    }
  }
}

export function validateDesignDocument(value: unknown): DesignDocument {
  const root = asRecord(value, 'invalid_document', 'document must be an object')

  if (root.schemaVersion === SCHEMA_VERSION) {
    rejectUnknownKeys(root, ['schemaVersion', 'documentId', 'name', 'entryScreenId', 'screens'], 'document')
    const documentId = expectId(root.documentId, 'documentId')
    const name = expectString(root.name, 'name')
    if (name.length === 0) {
      throw new DesignDocumentError('invalid_field', 'name must not be empty')
    }
    const entryScreenId = expectId(root.entryScreenId, 'entryScreenId')

    if (!Array.isArray(root.screens) || root.screens.length === 0 || root.screens.length > MAX_SCREENS) {
      throw new DesignDocumentError('invalid_screens', 'screens must be a non-empty array')
    }

    const screens: DesignScreenV1[] = []
    const screenIds = new Set<string>()
    const elementIds = new Set<string>()

    for (const [screenIndex, screenValue] of root.screens.entries()) {
      screens.push(validateDesignScreen(screenValue, `screens[${screenIndex}]`, screenIds, elementIds))
    }

    if (!screenIds.has(entryScreenId)) {
      throw new DesignDocumentError('dangling_entry', `entryScreenId ${entryScreenId} does not exist`)
    }

    for (const screen of screens) {
      for (const element of screen.elements) {
        if (element.targetScreenId !== undefined && !screenIds.has(element.targetScreenId)) {
          throw new DesignDocumentError(
            'dangling_jump',
            `element ${element.id} jumps to missing screen ${element.targetScreenId}`
          )
        }
      }
    }

    return { schemaVersion: SCHEMA_VERSION, documentId, name, entryScreenId, screens }
  }

  if (root.schemaVersion === SCHEMA_VERSION_V2) {
    rejectUnknownKeys(root, ['schemaVersion', 'documentId', 'name', 'entryScreenId', 'tokens', 'screens'], 'document')
    const documentId = expectId(root.documentId, 'documentId')
    const name = expectString(root.name, 'name')
    if (name.length === 0) {
      throw new DesignDocumentError('invalid_field', 'name must not be empty')
    }
    const entryScreenId = expectId(root.entryScreenId, 'entryScreenId')
    const tokens = validateDesignTokens(root.tokens, 'tokens')

    if (!Array.isArray(root.screens) || root.screens.length === 0 || root.screens.length > MAX_SCREENS) {
      throw new DesignDocumentError('invalid_screens', 'screens must be a non-empty array')
    }

    const screens: DesignScreenV2[] = []
    const screenIds = new Set<string>()
    const nodeIds = new Set<string>()
    const imageBudget = createDocumentImageBudget()

    for (const [screenIndex, screenValue] of root.screens.entries()) {
      screens.push(validateDesignScreenV2(screenValue, `screens[${screenIndex}]`, screenIds, nodeIds, imageBudget))
    }

    if (!screenIds.has(entryScreenId)) {
      throw new DesignDocumentError('dangling_entry', `entryScreenId ${entryScreenId} does not exist`)
    }

    for (const screen of screens) {
      walkDesignNodes(screen.root, (node) => {
        if ((node.kind === 'button' || node.kind === 'nav-item') && node.targetScreenId !== undefined) {
          if (!screenIds.has(node.targetScreenId)) {
            throw new DesignDocumentError(
              'dangling_jump',
              `element ${node.id} jumps to missing screen ${node.targetScreenId}`
            )
          }
        }
      })
    }

    return { schemaVersion: SCHEMA_VERSION_V2, documentId, name, entryScreenId, tokens, screens }
  }

  throw new DesignDocumentError('unsupported_version', `schemaVersion must be ${SCHEMA_VERSION} or ${SCHEMA_VERSION_V2}`)
}

export function parseDesignDocument(text: string): DesignDocument {
  if (text.length > MAX_DOCUMENT_BYTES || (text.length > MAX_DOCUMENT_BYTES / 3 && utf8ByteLength(text) > MAX_DOCUMENT_BYTES)) {
    throw new DesignDocumentError('too_large', `document exceeds maximum ${MAX_DOCUMENT_BYTES} bytes`)
  }
  let parsed: unknown
  try {
    parsed = JSON.parse(text) as unknown
  } catch {
    throw new DesignDocumentError('invalid_json', 'document is not JSON')
  }
  assertNoDuplicateJsonKeys(text)
  return validateDesignDocument(parsed)
}

export function serializeDesignDocument(document: DesignDocument): string {
  const serialized = `${JSON.stringify(validateDesignDocument(document), null, 2)}\n`
  if (
    serialized.length > MAX_DOCUMENT_BYTES ||
    (serialized.length > MAX_DOCUMENT_BYTES / 3 && utf8ByteLength(serialized) > MAX_DOCUMENT_BYTES)
  ) {
    throw new DesignDocumentError('too_large', `document exceeds maximum ${MAX_DOCUMENT_BYTES} bytes`)
  }
  return serialized
}

export function hasImageNodes(document: DesignDocument): boolean {
  if (!isV2Document(document)) return false
  let found = false
  for (const screen of document.screens) {
    walkDesignNodes(screen.root, (node) => {
      if (node.kind === 'image') found = true
    })
    if (found) return true
  }
  return false
}

export function collectDocumentImages(
  document: DesignDocument
): { screenId: string; node: ImageNode }[] {
  if (!isV2Document(document)) return []
  const items: { screenId: string; node: ImageNode }[] = []
  for (const screen of document.screens) {
    walkDesignNodes(screen.root, (node) => {
      if (node.kind === 'image') {
        items.push({ screenId: screen.id, node })
      }
    })
  }
  return items
}

export function findScreen(document: DesignDocument, screenId: string): DesignScreen | undefined {
  return document.screens.find((screen) => screen.id === screenId)
}

export function nodeDisplayText(node: DesignNode): string {
  switch (node.kind) {
    case 'heading':
    case 'text':
    case 'button':
    case 'nav-item':
    case 'badge':
      return node.text
    case 'metric':
      return `${node.label}: ${node.value}`
    case 'progress':
      return node.label ? `${node.label} (${node.valueLabel ?? `${node.value}%`})` : (node.valueLabel ?? `${node.value}%`)
    case 'field':
      return node.label
    case 'avatar':
      return node.label ?? node.initials
    case 'kv':
      return `${node.label}: ${node.value}`
    case 'image':
      return node.alt
    case 'divider':
      return '分隔线'
    case 'stack':
    case 'grid':
    case 'card':
      return node.label ?? ''
  }
}

export function findNodeInScreen(
  screen: DesignScreenV2,
  nodeId: string
): { node: DesignNode; parent: ContainerDesignNode | null; index: number } | undefined {
  let found: { node: DesignNode; parent: ContainerDesignNode | null; index: number } | undefined
  walkDesignNodes(screen.root, (node, parent, index) => {
    if (!found && node.id === nodeId) {
      found = { node, parent, index }
    }
  })
  return found
}

export function listScreenElements(screen: DesignScreen): FlatDesignItem[] {
  if (!isV2Screen(screen)) {
    return screen.elements.map((el) => ({
      id: el.id,
      kind: el.kind,
      text: el.text,
      ...(el.targetScreenId !== undefined ? { targetScreenId: el.targetScreenId } : {}),
      ...(el.column !== undefined ? { column: el.column } : {})
    }))
  }
  const items: FlatDesignItem[] = []
  walkDesignNodes(screen.root, (node) => {
    const targetScreenId = node.kind === 'button' || node.kind === 'nav-item' ? node.targetScreenId : undefined
    items.push({
      id: node.id,
      kind: node.kind,
      text: nodeDisplayText(node),
      ...(targetScreenId !== undefined ? { targetScreenId } : {})
    })
  })
  return items
}

export function findElement(
  document: DesignDocument,
  elementId: string
): { screen: DesignScreen; element: FlatDesignItem } | undefined {
  if (!isV2Document(document)) {
    for (const screen of document.screens) {
      const element = screen.elements.find((item) => item.id === elementId)
      if (element) {
        return { screen, element }
      }
    }
    return undefined
  }
  for (const screen of document.screens) {
    const found = findNodeInScreen(screen, elementId)
    if (found) {
      const node = found.node
      const targetScreenId = node.kind === 'button' || node.kind === 'nav-item' ? node.targetScreenId : undefined
      return {
        screen,
        element: {
          id: node.id,
          kind: node.kind,
          text: nodeDisplayText(node),
          ...(targetScreenId !== undefined ? { targetScreenId } : {})
        }
      }
    }
  }
  return undefined
}

export function editableElements(document: DesignDocument): FlatDesignItem[] {
  if (!isV2Document(document)) {
    return document.screens.flatMap((screen) =>
      screen.elements.filter((element) => element.kind === 'heading' || element.kind === 'button')
    )
  }
  const items: FlatDesignItem[] = []
  for (const screen of document.screens) {
    walkDesignNodes(screen.root, (node) => {
      if (node.kind === 'heading' || node.kind === 'button') {
        items.push({
          id: node.id,
          kind: node.kind,
          text: node.text,
          ...(node.kind === 'button' && node.targetScreenId !== undefined ? { targetScreenId: node.targetScreenId } : {})
        })
      }
    })
  }
  return items
}

function cloneNodeWithCopyEdit(node: DesignNode, elementId: string, text: string): DesignNode {
  if (node.id === elementId && (node.kind === 'heading' || node.kind === 'button')) {
    return { ...node, text }
  }
  if (isContainerNode(node)) {
    return {
      ...node,
      children: node.children.map((child) => cloneNodeWithCopyEdit(child, elementId, text))
    }
  }
  return node
}

export function applyCopyEdit(document: DesignDocument, elementId: string, text: string): DesignDocument {
  if (typeof text !== 'string') {
    throw new DesignDocumentError('invalid_field', 'text must be a string')
  }
  const found = findElement(document, elementId)
  if (!found) {
    throw new DesignDocumentError('unknown_element', `element ${elementId} does not exist`)
  }
  if (found.element.kind !== 'heading' && found.element.kind !== 'button') {
    throw new DesignDocumentError('not_editable', `element ${elementId} is not a heading or button`)
  }

  if (!isV2Document(document)) {
    const next: DesignDocumentV1 = {
      schemaVersion: document.schemaVersion,
      documentId: document.documentId,
      name: document.name,
      entryScreenId: document.entryScreenId,
      screens: document.screens.map((screen) => {
        const elements = screen.elements.map((element) => {
          if (element.id !== elementId) {
            return element
          }
          const updated: DesignElement = { id: element.id, kind: element.kind, text }
          if (element.targetScreenId !== undefined) updated.targetScreenId = element.targetScreenId
          if (element.column !== undefined) updated.column = element.column
          return updated
        })
        return screen.layout === undefined
          ? { id: screen.id, name: screen.name, elements }
          : { id: screen.id, name: screen.name, layout: screen.layout, elements }
      })
    }
    return validateDesignDocument(next)
  }

  const next: DesignDocumentV2 = {
    schemaVersion: SCHEMA_VERSION_V2,
    documentId: document.documentId,
    name: document.name,
    entryScreenId: document.entryScreenId,
    tokens: document.tokens,
    screens: document.screens.map((screen) => ({
      id: screen.id,
      name: screen.name,
      root: cloneNodeWithCopyEdit(screen.root, elementId, text) as ContainerDesignNode
    }))
  }
  return validateDesignDocument(next)
}

export function findNode(
  document: DesignDocument,
  nodeId: string
): { screen: DesignScreenV2; node: DesignNode; parent: ContainerDesignNode | null; index: number } | undefined {
  if (!isV2Document(document)) {
    return undefined
  }
  for (const screen of document.screens) {
    const found = findNodeInScreen(screen, nodeId)
    if (found) {
      return { screen, ...found }
    }
  }
  return undefined
}

const SELECTION_KIND_LABELS: Record<string, string> = {
  stack: '容器',
  grid: '网格区',
  card: '卡片',
  heading: '标题',
  text: '文案',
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

export function selectionKindLabel(kind: string): string {
  return SELECTION_KIND_LABELS[kind] ?? '元素'
}


/**
 * Returns a human-readable selection name without exposing internal IDs, hashes, or schema terms.
 */
export function describeSelectionTarget(
  document: DesignDocument,
  screenId: string,
  elementId: string
): { kind: string; kindLabel: string; name: string; displayLabel: string } | undefined {
  if (isV2Document(document)) {
    const screen = document.screens.find((item) => item.id === screenId)
    if (!screen) return undefined
    const found = findNodeInScreen(screen, elementId)
    if (!found) return undefined
    const { node } = found
    const kindLabel = selectionKindLabel(node.kind)
    let rawName = ''
    switch (node.kind) {
      case 'card':
      case 'stack':
      case 'grid': {
        if (node.label?.trim()) {
          rawName = node.label
        } else {
          const firstHeading = node.children.find((child) => child.kind === 'heading')
          if (firstHeading && firstHeading.kind === 'heading' && firstHeading.text.trim()) {
            rawName = firstHeading.text
          }
        }
        break
      }
      case 'heading':
      case 'text':
      case 'button':
      case 'nav-item':
      case 'badge':
        rawName = node.text
        break
      case 'metric':
      case 'field':
      case 'kv':
        rawName = node.label
        break
      case 'progress':
        rawName = node.label ?? ''
        break
      case 'avatar':
        rawName = node.label ?? node.initials
        break
      case 'image':
        rawName = node.alt
        break
      case 'divider':
        rawName = ''
        break
    }
    const name = rawName.replace(/\s+/g, ' ').trim()
    return {
      kind: node.kind,
      kindLabel,
      name,
      displayLabel: name ? `${kindLabel} · ${name}` : kindLabel
    }
  }
  const found = findElement(document, elementId)
  if (!found || found.screen.id !== screenId) return undefined
  const kindLabel = selectionKindLabel(found.element.kind)
  const name = found.element.text.replace(/\s+/g, ' ').trim()
  return {
    kind: found.element.kind,
    kindLabel,
    name,
    displayLabel: name ? `${kindLabel} · ${name}` : kindLabel
  }
}

export type SelectionTargetInfo = {
  kind: string
  kindLabel: string
  name: string
  displayLabel: string
}

export type SelectionAncestor = SelectionTargetInfo & { id: string }

/**
 * Design-document container ancestors of the current node (outermost first).
 * Uses stable node ids and existing labels/kinds. v1 flat screens return [].
 * Never invents parents from renderer wrappers such as `.artboard`.
 */
export function listSelectionAncestors(
  document: DesignDocument,
  screenId: string,
  elementId: string
): SelectionAncestor[] {
  if (!isV2Document(document)) {
    return []
  }
  const screen = document.screens.find((item) => item.id === screenId)
  if (!screen) return []
  const found = findNodeInScreen(screen, elementId)
  if (!found) return []
  const chain: ContainerDesignNode[] = []
  let parent = found.parent
  while (parent) {
    chain.push(parent)
    parent = findNodeInScreen(screen, parent.id)?.parent ?? null
  }
  chain.reverse()
  const ancestors: SelectionAncestor[] = []
  for (const node of chain) {
    const described = describeSelectionTarget(document, screenId, node.id)
    if (!described) continue
    ancestors.push({ id: node.id, ...described })
  }
  return ancestors
}

export type CardLayoutPatch = {
  density?: DensityMode
  padding?: SpaceScale | null
  gap?: SpaceScale | null
  surface?: SurfaceRole | null
  border?: BorderRole | null
}

function cloneNodeWithCardLayoutEdit(node: DesignNode, cardId: string, patch: CardLayoutPatch): DesignNode {
  if (node.id === cardId && node.kind === 'card') {
    const next: CardNode = { ...node, children: node.children }
    if (patch.density !== undefined) {
      next.density = patch.density
    }
    if (patch.padding === null) {
      delete next.padding
    } else if (patch.padding !== undefined) {
      next.padding = patch.padding
    }
    if (patch.gap === null) {
      delete next.gap
    } else if (patch.gap !== undefined) {
      next.gap = patch.gap
    }
    if (patch.surface === null) {
      delete next.surface
    } else if (patch.surface !== undefined) {
      next.surface = patch.surface
    }
    if (patch.border === null) {
      delete next.border
    } else if (patch.border !== undefined) {
      next.border = patch.border
    }
    return next
  }
  if (isContainerNode(node)) {
    return {
      ...node,
      children: node.children.map((child) => cloneNodeWithCardLayoutEdit(child, cardId, patch))
    }
  }
  return node
}

export function applyCardLayoutEdit(
  document: DesignDocument,
  cardId: string,
  patch: CardLayoutPatch
): DesignDocumentV2 {
  if (!isV2Document(document)) {
    throw new DesignDocumentError('not_editable', 'card layout properties are only supported on v2 documents')
  }
  const found = findNode(document, cardId)
  if (!found) {
    throw new DesignDocumentError('unknown_element', `element ${cardId} does not exist`)
  }
  if (found.node.kind !== 'card') {
    throw new DesignDocumentError('not_editable', `element ${cardId} is not a card`)
  }
  const next: DesignDocumentV2 = {
    schemaVersion: SCHEMA_VERSION_V2,
    documentId: document.documentId,
    name: document.name,
    entryScreenId: document.entryScreenId,
    tokens: document.tokens,
    screens: document.screens.map((screen) => ({
      id: screen.id,
      name: screen.name,
      root: cloneNodeWithCardLayoutEdit(screen.root, cardId, patch) as ContainerDesignNode
    }))
  }
  return validateDesignDocument(next) as DesignDocumentV2
}

export type BadgeAppearancePatch = {
  tone?: BadgeTone
  variant?: BadgeVariant
  dot?: boolean
}

function cloneNodeWithBadgeAppearanceEdit(
  node: DesignNode,
  badgeId: string,
  patch: BadgeAppearancePatch
): DesignNode {
  if (node.id === badgeId && node.kind === 'badge') {
    const next: BadgeNode = { ...node }
    if (patch.tone !== undefined) next.tone = patch.tone
    if (patch.variant !== undefined) next.variant = patch.variant
    if (patch.dot !== undefined) next.dot = patch.dot
    return next
  }
  if (isContainerNode(node)) {
    return {
      ...node,
      children: node.children.map((child) => cloneNodeWithBadgeAppearanceEdit(child, badgeId, patch))
    }
  }
  return node
}

export function applyBadgeAppearanceEdit(
  document: DesignDocument,
  badgeId: string,
  patch: BadgeAppearancePatch
): DesignDocumentV2 {
  if (!isV2Document(document)) {
    throw new DesignDocumentError('not_editable', 'badge appearance properties are only supported on v2 documents')
  }
  const found = findNode(document, badgeId)
  if (!found) {
    throw new DesignDocumentError('unknown_element', `element ${badgeId} does not exist`)
  }
  if (found.node.kind !== 'badge') {
    throw new DesignDocumentError('not_editable', `element ${badgeId} is not a badge`)
  }
  const next: DesignDocumentV2 = {
    schemaVersion: SCHEMA_VERSION_V2,
    documentId: document.documentId,
    name: document.name,
    entryScreenId: document.entryScreenId,
    tokens: document.tokens,
    screens: document.screens.map((screen) => ({
      id: screen.id,
      name: screen.name,
      root: cloneNodeWithBadgeAppearanceEdit(screen.root, badgeId, patch) as ContainerDesignNode
    }))
  }
  return validateDesignDocument(next) as DesignDocumentV2
}

export type TextAppearancePatch = {
  text?: string
  size?: TextSize | null
  tone?: TextTone | null
}

function cloneNodeWithTextAppearanceEdit(
  node: DesignNode,
  textId: string,
  patch: TextAppearancePatch
): DesignNode {
  if (node.id === textId && node.kind === 'text') {
    const next: TextNode = { ...node }
    if (patch.text !== undefined) next.text = patch.text
    if (patch.size === null) {
      delete next.size
    } else if (patch.size !== undefined) {
      next.size = patch.size
    }
    if (patch.tone === null) {
      delete next.tone
    } else if (patch.tone !== undefined) {
      next.tone = patch.tone
    }
    return next
  }
  if (isContainerNode(node)) {
    return {
      ...node,
      children: node.children.map((child) => cloneNodeWithTextAppearanceEdit(child, textId, patch))
    }
  }
  return node
}

export function applyTextAppearanceEdit(
  document: DesignDocument,
  textId: string,
  patch: TextAppearancePatch
): DesignDocumentV2 {
  if (!isV2Document(document)) {
    throw new DesignDocumentError('not_editable', 'text appearance properties are only supported on v2 documents')
  }
  const found = findNode(document, textId)
  if (!found) {
    throw new DesignDocumentError('unknown_element', `element ${textId} does not exist`)
  }
  if (found.node.kind !== 'text') {
    throw new DesignDocumentError('not_editable', `element ${textId} is not text`)
  }
  const next: DesignDocumentV2 = {
    schemaVersion: SCHEMA_VERSION_V2,
    documentId: document.documentId,
    name: document.name,
    entryScreenId: document.entryScreenId,
    tokens: document.tokens,
    screens: document.screens.map((screen) => ({
      id: screen.id,
      name: screen.name,
      root: cloneNodeWithTextAppearanceEdit(screen.root, textId, patch) as ContainerDesignNode
    }))
  }
  return validateDesignDocument(next) as DesignDocumentV2
}

export type NavigateResult =
  | { ok: true; screenId: string }
  | { ok: false; code: 'unknown_element' | 'not_a_jump' | 'dangling_jump' }

export function navigate(document: DesignDocument, elementId: string): NavigateResult {
  const found = findElement(document, elementId)
  if (!found) {
    return { ok: false, code: 'unknown_element' }
  }
  const canJump = found.element.kind === 'button' || found.element.kind === 'nav-item'
  if (!canJump || found.element.targetScreenId === undefined) {
    return { ok: false, code: 'not_a_jump' }
  }
  if (!findScreen(document, found.element.targetScreenId)) {
    return { ok: false, code: 'dangling_jump' }
  }
  return { ok: true, screenId: found.element.targetScreenId }
}

/**
 * Verifies every embedded static PNG pixel stream inside a validated document
 * using platform-native bounded streaming decompression.
 * Image-free v1/v2 documents resolve immediately without allocation.
 */
export async function verifyDesignDocumentImages(document: DesignDocument): Promise<void> {
  if (!hasImageNodes(document)) {
    return
  }
  const budget = createDocumentImageBudget()
  for (const { screenId, node } of collectDocumentImages(document)) {
    try {
      await verifyEmbeddedPngBase64Async(
        node.pngBase64,
        { width: node.width, height: node.height },
        budget,
        `screen ${screenId} image ${node.id}`
      )
    } catch (error) {
      if (error instanceof PngError) {
        throw new DesignDocumentError(error.code, error.message)
      }
      throw error
    }
  }
}

export async function parseAndVerifyDesignDocument(text: string): Promise<DesignDocument> {
  const document = parseDesignDocument(text)
  await verifyDesignDocumentImages(document)
  return document
}
