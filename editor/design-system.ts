export const DESIGN_SYSTEM_SCHEMA_VERSION = 1 as const
export const DESIGN_SYSTEM_EXTENSION = '.odesign-system.json'
export const COLOR_TOKEN_KEYS = ['surface', 'onSurface', 'primary', 'onPrimary'] as const

export type ColorTokenKey = (typeof COLOR_TOKEN_KEYS)[number]
export type DesignSystemColors = Record<ColorTokenKey, string>
export type DesignSystemDocument = {
  schemaVersion: typeof DESIGN_SYSTEM_SCHEMA_VERSION
  colors: DesignSystemColors
}

const HEX_COLOR = /^#[0-9A-Fa-f]{6}$/
const ROOT_KEYS = ['schemaVersion', 'colors'] as const

export class DesignSystemError extends Error {
  readonly code: string

  constructor(code: string, message: string) {
    super(message)
    this.name = 'DesignSystemError'
    this.code = code
  }
}

function asRecord(value: unknown, code: string, message: string): Record<string, unknown> {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    throw new DesignSystemError(code, message)
  }
  return value as Record<string, unknown>
}

function rejectUnknownKeys(record: Record<string, unknown>, allowed: readonly string[], label: string) {
  for (const key of Object.keys(record)) {
    if (!allowed.includes(key)) {
      throw new DesignSystemError('unknown_field', `${label} has unknown field ${key}`)
    }
  }
}

function expectHexColor(value: unknown, field: string): string {
  if (typeof value !== 'string' || !HEX_COLOR.test(value)) {
    throw new DesignSystemError('invalid_color', `${field} must be a #RRGGBB color`)
  }
  return value
}

export function validateDesignSystem(value: unknown): DesignSystemDocument {
  const root = asRecord(value, 'invalid_document', 'design system must be an object')
  rejectUnknownKeys(root, ROOT_KEYS, 'design system')

  if (root.schemaVersion !== DESIGN_SYSTEM_SCHEMA_VERSION) {
    throw new DesignSystemError('unsupported_version', `schemaVersion must be ${DESIGN_SYSTEM_SCHEMA_VERSION}`)
  }

  const colorsValue = asRecord(root.colors, 'invalid_colors', 'colors must be an object')
  rejectUnknownKeys(colorsValue, COLOR_TOKEN_KEYS, 'colors')

  const colors = {} as DesignSystemColors
  for (const key of COLOR_TOKEN_KEYS) {
    if (!Object.hasOwn(colorsValue, key)) {
      throw new DesignSystemError('missing_color', `colors.${key} is required`)
    }
    colors[key] = expectHexColor(colorsValue[key], `colors.${key}`)
  }

  return { schemaVersion: DESIGN_SYSTEM_SCHEMA_VERSION, colors }
}

export function parseDesignSystem(text: string): DesignSystemDocument {
  let parsed: unknown
  try {
    parsed = JSON.parse(text) as unknown
  } catch {
    throw new DesignSystemError('invalid_json', 'design system is not JSON')
  }
  return validateDesignSystem(parsed)
}

export function parseDesignSystemBytes(bytes: BufferSource): DesignSystemDocument {
  const text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes)
  return parseDesignSystem(text)
}

export function serializeDesignSystem(document: DesignSystemDocument): string {
  return `${JSON.stringify(validateDesignSystem(document), null, 2)}\n`
}

export function assertDesignSystemFileName(name: string): void {
  const base = name.split(/[/\\]/).pop() ?? name
  if (!base.endsWith(DESIGN_SYSTEM_EXTENSION) || base.length === DESIGN_SYSTEM_EXTENSION.length) {
    throw new DesignSystemError('invalid_filename', `file must be a *${DESIGN_SYSTEM_EXTENSION}`)
  }
}

export function sampleDesignSystem(): DesignSystemDocument {
  return {
    schemaVersion: DESIGN_SYSTEM_SCHEMA_VERSION,
    colors: {
      surface: '#F4F4F5',
      onSurface: '#18181B',
      primary: '#2563EB',
      onPrimary: '#FFFFFF'
    }
  }
}
