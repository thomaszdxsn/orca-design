import {
  DesignDocumentError,
  parseAndVerifyDesignDocument,
  parseDesignDocument,
  serializeDesignDocument,
  type DesignDocument
} from './document'

export type FilesSaveAs = {
  saveAs(options: {
    suggestedName?: string
    mimeType?: string
    data: string | ArrayBuffer
  }): Promise<{ status: 'saved' | 'cancelled' }>
}

export type ImportSaveResult =
  | { status: 'saved' }
  | { status: 'cancelled' }
  | { status: 'unavailable' }
  | { status: 'failed'; error: string }

function unwrapPastedJson(text: string): string {
  const trimmed = text.trim()
  const fenced = /^```(?:json)?\s*\n([\s\S]*?)\n```$/.exec(trimmed)
  return fenced ? fenced[1].trim() : trimmed
}

export function parseImportText(text: string): DesignDocument {
  const source = unwrapPastedJson(text)
  if (source.length === 0) {
    throw new DesignDocumentError('invalid_json', 'document is not JSON')
  }
  return parseDesignDocument(source)
}

export async function parseAndVerifyImportText(text: string): Promise<DesignDocument> {
  const source = unwrapPastedJson(text)
  if (source.length === 0) {
    throw new DesignDocumentError('invalid_json', 'document is not JSON')
  }
  return await parseAndVerifyDesignDocument(source)
}

export function suggestedOdesignName(document: DesignDocument): string {
  const base = document.documentId.slice(0, 48)
  return `${base}.odesign`
}

export async function saveImportedPrototype(
  files: FilesSaveAs | undefined,
  document: DesignDocument
): Promise<ImportSaveResult> {
  if (!files) {
    return { status: 'unavailable' }
  }
  const data = serializeDesignDocument(document)
  try {
    const result = await files.saveAs({
      suggestedName: suggestedOdesignName(document),
      mimeType: 'application/json',
      data
    })
    if (result.status === 'cancelled') {
      return { status: 'cancelled' }
    }
    return { status: 'saved' }
  } catch (error) {
    const message = error instanceof Error ? error.message : 'save failed'
    return { status: 'failed', error: message }
  }
}
