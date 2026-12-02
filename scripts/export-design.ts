import { constants } from 'node:fs'
import { mkdir, open, writeFile } from 'node:fs/promises'
import { basename, extname, join, resolve } from 'node:path'
import { assertComponentMappingFileName } from '../editor/component-mapping'
import { DESIGN_SYSTEM_EXTENSION, assertDesignSystemFileName } from '../editor/design-system'
import { MAX_DOCUMENT_BYTES } from '../editor/document'
import { buildDesignExport } from '../editor/export'
import {
  assertDesignGuideFileName,
  assertHandoffNotesFileName,
  DESIGN_GUIDE_MAX_BYTES,
  MAX_HANDOFF_NOTES_BYTES
} from '../editor/handoff-notes'
import { formatByteSize } from '../editor/png'

export const EXPORT_USAGE =
  'Usage: bun scripts/export-design.ts <saved.odesign> <new-directory> [--design-system <file.odesign-system.json>] [--component-mapping <file.odesign-components.json>] [--handoff-notes <file.odesign-handoff.json>] [--design-guide <guide-file>]'

export type ExportCliArgs = {
  input: string
  destination: string
  designSystem?: string
  componentMapping?: string
  handoffNotes?: string
  designGuide?: string
}

export function parseExportArgs(argv: readonly string[]): ExportCliArgs {
  const [input, destination, ...rest] = argv
  if (!input || !destination) {
    throw new Error(EXPORT_USAGE)
  }
  const args: ExportCliArgs = { input, destination }
  for (let index = 0; index < rest.length; index += 2) {
    const token = rest[index]
    const key = token === '--design-system' ? 'designSystem'
      : token === '--component-mapping' ? 'componentMapping'
      : token === '--handoff-notes' ? 'handoffNotes'
      : token === '--design-guide' ? 'designGuide'
      : undefined
    const path = rest[index + 1]
    if (!key || !path || path.startsWith('--') || args[key] !== undefined) throw new Error(EXPORT_USAGE)
    args[key] = path
  }
  return args
}

async function readRegularFile(input: string, maxBytes?: number, limitError?: string): Promise<Buffer> {
  const file = await open(input, constants.O_RDONLY | constants.O_NONBLOCK)
  try {
    const info = await file.stat()
    if (!info.isFile()) throw new Error('Input must be a regular file')
    if (maxBytes !== undefined && info.size > maxBytes) {
      throw new Error(limitError ?? `Input exceeds ${maxBytes} bytes`)
    }
    return await file.readFile()
  } finally {
    await file.close()
  }
}

async function readSavedDesign(input: string): Promise<Buffer> {
  if (extname(input) !== '.odesign') throw new Error('Input must be a saved .odesign file')
  return await readRegularFile(
    input,
    MAX_DOCUMENT_BYTES,
    `设计稿超过大小上限（${formatByteSize(MAX_DOCUMENT_BYTES)}）`
  )
}

async function readDesignSystemFile(input: string): Promise<Buffer> {
  assertDesignSystemFileName(input)
  if (extname(input) !== '.json') throw new Error(`Input must be a saved ${DESIGN_SYSTEM_EXTENSION} file`)
  return await readRegularFile(input)
}

async function readDesignGuideFile(input: string): Promise<{ bytes: Buffer; fileName: string }> {
  assertDesignGuideFileName(input)
  const bytes = await readRegularFile(
    input,
    DESIGN_GUIDE_MAX_BYTES,
    `设计规范超过 ${DESIGN_GUIDE_MAX_BYTES} 字节`
  )
  return { bytes, fileName: basename(input) }
}

export async function exportDesign(
  input: string,
  target: string,
  designSystemPath?: string,
  mappingPath?: string,
  notesPath?: string,
  designGuidePath?: string
): Promise<void> {
  const bytes = await readSavedDesign(input)
  const designSystemBytes = designSystemPath === undefined ? undefined : await readDesignSystemFile(designSystemPath)
  let mapping: { bytes: BufferSource } | undefined
  if (mappingPath !== undefined) {
    assertComponentMappingFileName(mappingPath)
    mapping = { bytes: await readRegularFile(mappingPath) }
  }
  let notes: BufferSource | undefined
  if (notesPath !== undefined) {
    assertHandoffNotesFileName(notesPath)
    notes = await readRegularFile(notesPath, MAX_HANDOFF_NOTES_BYTES, '交接说明不得超过 64 KiB')
  }
  const designGuide = designGuidePath === undefined ? undefined : await readDesignGuideFile(designGuidePath)
  const { html, handoff } = await buildDesignExport(bytes, designSystemBytes, mapping, notes, designGuide)

  // Non-recursive mkdir reserves the destination; exclusive writes never replace an existing file.
  const destination = resolve(target)
  await mkdir(destination)
  await writeFile(join(destination, 'review.html'), html, { flag: 'wx' })
  await writeFile(join(destination, 'handoff.json'), handoff, { flag: 'wx' })
}

function invokedAsCli(): boolean {
  const entry = process.argv[1]
  return entry !== undefined && /export-design\.(ts|js)$/.test(entry.replaceAll('\\', '/'))
}

if (invokedAsCli()) {
  try {
    const args = parseExportArgs(process.argv.slice(2))
    await exportDesign(
      args.input,
      args.destination,
      args.designSystem,
      args.componentMapping,
      args.handoffNotes,
      args.designGuide
    )
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    console.error(message === EXPORT_USAGE ? EXPORT_USAGE : `Export failed: ${message}`)
    process.exitCode = 1
  }
}
