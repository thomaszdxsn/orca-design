import { ID_PATTERN, listScreenElements, type DesignDocument, type FlatDesignItem } from './document'

export const COMPONENT_MAPPING_EXTENSION = '.odesign-components.json'

export type ButtonMapping = { elementId: string; sourcePath: string; exportName: string }
export type ComponentMapping = { schemaVersion: 1; documentId: string; buttons: ButtonMapping[] }

// Canonical, slash-separated ASCII identifiers with a source-file extension, not filesystem paths to resolve.
const segment = '[A-Za-z0-9_][A-Za-z0-9_-]*(?:\\.[A-Za-z0-9_][A-Za-z0-9_-]*)*'
const sourcePathPattern = new RegExp(`^(?:${segment}/)*${segment}\\.(?:[jt]sx?|[cm][jt]s)$`)
const exportNamePattern = /^[A-Za-z_$][A-Za-z0-9_$]*$/

function objectWithKeys(value: unknown, keys: readonly string[], label: string): Record<string, unknown> {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    throw new Error(`${label} must be an object`)
  }
  const record = value as Record<string, unknown>
  if (Object.keys(record).length !== keys.length || !keys.every((key) => Object.hasOwn(record, key))) {
    throw new Error(`${label} must contain exactly: ${keys.join(', ')}`)
  }
  return record
}

function field(value: unknown, pattern: RegExp, label: string): string {
  if (typeof value !== 'string' || pattern.exec(value)?.[0] !== value) throw new Error(`Invalid ${label}`)
  return value
}

export function assertComponentMappingFileName(name: string): void {
  if (!name.endsWith(COMPONENT_MAPPING_EXTENSION)) throw new Error(`请选择 ${COMPONENT_MAPPING_EXTENSION} 文件`)
}

export function parseComponentMappingBytes(bytes: BufferSource): ComponentMapping {
  const text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes)
  let value: unknown
  try {
    value = JSON.parse(text)
  } catch {
    throw new Error('Component mapping must be valid JSON')
  }
  const root = objectWithKeys(value, ['schemaVersion', 'documentId', 'buttons'], 'component mapping')
  if (root.schemaVersion !== 1) throw new Error('Component mapping schemaVersion must be 1')
  const documentId = field(root.documentId, ID_PATTERN, 'documentId')
  if (!Array.isArray(root.buttons) || root.buttons.length === 0) throw new Error('buttons must be a non-empty array')

  const ids = new Set<string>()
  const buttons = root.buttons.map((value: unknown, index: number): ButtonMapping => {
    const label = `buttons[${index}]`
    const button = objectWithKeys(value, ['elementId', 'sourcePath', 'exportName'], label)
    const elementId = field(button.elementId, ID_PATTERN, `${label}.elementId`)
    if (ids.has(elementId)) throw new Error(`Duplicate button mapping: ${elementId}`)
    ids.add(elementId)
    return {
      elementId,
      sourcePath: field(button.sourcePath, sourcePathPattern, `${label}.sourcePath`),
      exportName: field(button.exportName, exportNamePattern, `${label}.exportName`)
    }
  })
  // The schema only allows scalars and flat button records. Count member separators
  // outside strings, since JSON.parse silently takes the last duplicate member.
  const expectedMembers = 3 + 3 * buttons.length
  let members = 0
  for (const [token] of text.matchAll(/"(?:[^"\\]|\\.)*"|:/g)) {
    if (token === ':' && ++members > expectedMembers) throw new Error('Duplicate component mapping field')
  }
  return { schemaVersion: 1, documentId, buttons }
}

export class ComponentMappingTargetError extends Error {}

/** null means this file is for another document. For the same document, all targets must resolve. */
export function matchButtonMappings(mapping: ComponentMapping, document: DesignDocument): readonly ButtonMapping[] | null {
  if (mapping.documentId !== document.documentId) return null
  const elements = new Map<string, FlatDesignItem | null>()
  for (const screen of document.screens) {
    for (const element of listScreenElements(screen)) {
      elements.set(element.id, elements.has(element.id) ? null : element)
    }
  }
  for (const { elementId } of mapping.buttons) {
    const element = elements.get(elementId)
    if (element === undefined) throw new ComponentMappingTargetError(`Missing mapping target: ${elementId}`)
    if (element === null) throw new ComponentMappingTargetError(`Ambiguous mapping target: ${elementId}`)
    if (element.kind !== 'button') throw new ComponentMappingTargetError(`Mapping target is not a button: ${elementId}`)
  }
  return mapping.buttons
}
