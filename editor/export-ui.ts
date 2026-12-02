import { ComponentMappingTargetError } from './component-mapping'
import type { ComponentMappingSource } from './component-mapping-ui'
import { MAX_DOCUMENT_BYTES } from './document'
import { buildDesignExport, type DesignExport } from './export'
import type { AppliedDesignSystemFile } from './design-system-ui'
import {
  assertDesignGuideFileName,
  assertHandoffNotesFileName,
  DESIGN_GUIDE_MAX_BYTES,
  DesignGuideError,
  HANDOFF_NOTES_SUFFIX,
  HandoffNotesError,
  MAX_HANDOFF_NOTES_BYTES
} from './handoff-notes'
import type { FilesSaveAs } from './import'
import { formatByteSize } from './png'

type ExportSources = {
  designSystem(): Pick<AppliedDesignSystemFile, 'bytes' | 'fileName'> | null
  componentMapping(): ComponentMappingSource | null
}

export function mountSavedDesignExport(
  root: HTMLElement,
  files: FilesSaveAs | undefined,
  sources: ExportSources
): { refresh(): Promise<void> } {
  const pane = document.createElement('section')
  pane.className = 'import-pane'
  pane.innerHTML = `
    <h2>导出已保存的设计稿</h2>
    <p class="hint">保存后选择磁盘上的 .odesign。配色来自上方选择；按钮映射按所选磁盘稿校验，不按当前打开稿校验。不读取编辑缓冲，也不修改原稿。</p>
    <label>选择已保存的 .odesign <input type="file" accept=".odesign" data-export="design" /></label>
    <p class="import-status" data-export="selection" role="status">尚未选择文件。</p>
    <label>选择交接说明（可选） <input type="file" accept="${HANDOFF_NOTES_SUFFIX}" data-export="notes" /></label>
    <p class="hint">说明仅适用于绑定的已保存版本，只写入交接 JSON。</p>
    <div class="import-actions">
      <button type="button" class="commit" data-export="clear-notes" disabled>清除交接说明</button>
    </div>
    <p class="import-status" data-export="notes-selection" role="status"></p>
    <label>选择项目设计规范（可选） <input type="file" data-export="guide" /></label>
    <p class="hint">仅只读校验规范原始字节并在交接 JSON 记录独立 SHA-256；不嵌入规范原文或本机路径，不进评审 HTML，不验证遵守情况。</p>
    <div class="import-actions">
      <button type="button" class="commit" data-export="clear-guide" disabled>清除设计规范</button>
    </div>
    <p class="import-status" data-export="guide-selection" role="status"></p>
    <div class="import-actions">
      <button type="button" class="commit" data-export="html" disabled>另存评审 HTML</button>
      <button type="button" class="commit" data-export="handoff" disabled>另存交接 JSON</button>
    </div>
    <p class="import-status" data-export="save" role="status"></p>
  `
  root.append(pane)

  const input = pane.querySelector<HTMLInputElement>('[data-export="design"]')!
  const notesInput = pane.querySelector<HTMLInputElement>('[data-export="notes"]')!
  const clearNotesButton = pane.querySelector<HTMLButtonElement>('[data-export="clear-notes"]')!
  const notesStatus = pane.querySelector('[data-export="notes-selection"]')!
  const guideInput = pane.querySelector<HTMLInputElement>('[data-export="guide"]')!
  const clearGuideButton = pane.querySelector<HTMLButtonElement>('[data-export="clear-guide"]')!
  const guideStatus = pane.querySelector('[data-export="guide-selection"]')!
  const htmlButton = pane.querySelector<HTMLButtonElement>('[data-export="html"]')!
  const handoffButton = pane.querySelector<HTMLButtonElement>('[data-export="handoff"]')!
  const selectionStatus = pane.querySelector('[data-export="selection"]')!
  const saveStatus = pane.querySelector('[data-export="save"]')!

  let revision = 0
  let snapshot: DesignExport | null = null
  let sourceBytes: ArrayBuffer | null = null
  let sourceName = ''
  let notesRead: Promise<{ bytes: ArrayBuffer } | { error: string }> | null = null
  let guideRead: Promise<{ bytes: ArrayBuffer; fileName: string } | { error: string }> | null = null
  let saving = false

  function updateButtons() {
    htmlButton.disabled = handoffButton.disabled = !files || !snapshot || saving
  }

  function readyMessage(prepared: DesignExport, paletteName?: string, mappingName?: string) {
    const palette = paletteName ? `，配色 ${paletteName}` : ''
    const mapping = prepared.componentMapping === 'matched'
      ? `交接 JSON 包含按钮映射 ${mappingName}。HTML 不含源码引用。`
      : prepared.componentMapping === 'document-mismatch'
        ? `按钮映射 ${mappingName} 与所选磁盘稿不匹配，交接 JSON 不含按钮映射。`
        : '两份产物都来自此快照。'
    const notes = notesRead ? ' 交接 JSON 包含交接说明，HTML 不含说明。' : ''
    const guide =
      prepared.designGuideStatus === 'declaration-matched'
        ? ' 交接 JSON 已核对规范字节与交接说明声明一致（不含原文与路径，不代表生成时用过或已遵守），HTML 不含规范。'
        : prepared.designGuideStatus === 'bytes-recorded'
          ? ' 交接 JSON 已记录规范文件提供字节摘要（不含原文与路径，无使用声明、不代表生成时用过或已遵守），HTML 不含规范。'
          : ''
    return `已就绪：${sourceName}${palette}。${mapping}${notes}${guide}`
  }

  function resetSelection(message: string) {
    snapshot = null
    sourceBytes = null
    sourceName = ''
    selectionStatus.textContent = message
    saveStatus.textContent = ''
    updateButtons()
    return ++revision
  }

  function cancelSelection() {
    resetSelection('已取消选择文件。请重新选择已保存的设计稿。')
  }

  async function readNotes(file: File) {
    try {
      assertHandoffNotesFileName(file.name)
      if (file.size > MAX_HANDOFF_NOTES_BYTES) throw new HandoffNotesError('交接说明不得超过 64 KiB')
      return { bytes: await file.arrayBuffer() }
    } catch (error) {
      return { error: error instanceof HandoffNotesError ? error.message : '无法读取交接说明文件' }
    }
  }

  async function readGuide(file: File) {
    try {
      assertDesignGuideFileName(file.name)
      if (file.size > DESIGN_GUIDE_MAX_BYTES) {
        throw new DesignGuideError(`设计规范超过 ${DESIGN_GUIDE_MAX_BYTES} 字节`)
      }
      return { bytes: await file.arrayBuffer(), fileName: file.name }
    } catch (error) {
      return { error: error instanceof DesignGuideError ? error.message : '无法读取设计规范文件' }
    }
  }

  async function rebuild(selected: number): Promise<boolean> {
    if (!sourceBytes) {
      snapshot = null
      updateButtons()
      return false
    }
    const system = sources.designSystem()
    const mapping = sources.componentMapping()
    const notes = notesRead ? await notesRead : undefined
    const guide = guideRead ? await guideRead : undefined
    if (selected !== revision) return false
    if (notes && 'error' in notes) throw new HandoffNotesError(notes.error)
    if (guide && 'error' in guide) throw new DesignGuideError(guide.error)
    const prepared = await buildDesignExport(
      sourceBytes,
      system ?? undefined,
      mapping ? { bytes: mapping.bytes, allowDocumentMismatch: true } : undefined,
      notes?.bytes,
      guide ? { bytes: guide.bytes, fileName: guide.fileName } : undefined
    )
    if (selected !== revision) return false
    snapshot = prepared
    selectionStatus.textContent = files
      ? readyMessage(prepared, system?.fileName, mapping?.fileName)
      : `已校验：${sourceName}。当前环境不能打开保存对话框。`
    updateButtons()
    return true
  }

  function exportFailure(error: unknown, action: '准备' | '刷新') {
    snapshot = null
    let recovery = '请重新选择已保存的设计稿。'
    if (error instanceof HandoffNotesError) {
      recovery = '更换或清除交接说明即可刷新。'
    } else if (error instanceof DesignGuideError) {
      recovery = '更换或清除设计规范或交接说明即可刷新。'
    } else if (error instanceof ComponentMappingTargetError) {
      recovery = '更换或清除按钮映射即可刷新。'
    } else {
      sourceBytes = null
      sourceName = ''
    }
    updateButtons()
    const message = error instanceof Error ? error.message : '无法读取文件'
    selectionStatus.textContent = `无法${action}导出：${message}。${recovery}`
  }

  input.addEventListener('cancel', cancelSelection)
  input.addEventListener('change', async () => {
    const file = input.files?.[0]
    input.value = '' // Let the same file be picked again after a disk save.
    if (!file) {
      cancelSelection()
      return
    }
    const selected = resetSelection(`正在读取并校验：${file.name}`)
    try {
      if (!file.name.endsWith('.odesign')) throw new Error('请选择 .odesign 文件')
      if (file.size > MAX_DOCUMENT_BYTES) throw new Error(`设计稿超过大小上限（${formatByteSize(MAX_DOCUMENT_BYTES)}）`)
      const bytes = await file.arrayBuffer()
      if (selected !== revision) return
      sourceBytes = bytes
      sourceName = file.name
      await rebuild(selected)
    } catch (error) {
      if (selected === revision) exportFailure(error, '准备')
    }
  })

  async function refresh() {
    if (!sourceBytes) return
    const selected = ++revision
    saveStatus.textContent = ''
    selectionStatus.textContent = `正在刷新导出快照：${sourceName}`
    snapshot = null
    updateButtons()
    try {
      await rebuild(selected)
    } catch (error) {
      if (selected === revision) exportFailure(error, '刷新')
    }
  }

  function selectNotes(file: File | null) {
    const reading = file ? readNotes(file) : null
    notesRead = reading
    const selectedLabel = file ? `已选交接说明：${file.name}` : ''
    notesStatus.textContent = selectedLabel
    clearNotesButton.disabled = !file
    void reading?.then((result) => {
      if (reading === notesRead && 'error' in result) {
        notesStatus.textContent = `${selectedLabel}。${result.error}；请更换或清除。`
      }
    })
    void refresh()
  }

  function selectGuide(file: File | null) {
    const reading = file ? readGuide(file) : null
    guideRead = reading
    const selectedLabel = file ? `已选设计规范：${file.name}` : ''
    guideStatus.textContent = selectedLabel
    clearGuideButton.disabled = !file
    void reading?.then((result) => {
      if (reading === guideRead && 'error' in result) {
        guideStatus.textContent = `${selectedLabel}。${result.error}；请更换或清除。`
      }
    })
    void refresh()
  }

  notesInput.addEventListener('change', () => {
    const file = notesInput.files?.[0]
    notesInput.value = ''
    if (file) selectNotes(file)
  })
  clearNotesButton.addEventListener('click', () => selectNotes(null))

  guideInput.addEventListener('change', () => {
    const file = guideInput.files?.[0]
    guideInput.value = ''
    if (file) selectGuide(file)
  })
  clearGuideButton.addEventListener('click', () => selectGuide(null))

  async function save(kind: 'html' | 'handoff', label: string, suggestedName: string, mimeType: string) {
    if (!files || !snapshot || saving) return
    const selected = revision
    saving = true
    updateButtons()
    saveStatus.textContent = `正在另存${label}…`
    try {
      // Invoke the host in the button's gesture, with no file read or hash awaited here.
      const prepared = snapshot
      const { status } = await files.saveAs({ suggestedName, mimeType, data: prepared[kind] })
      if (selected === revision) {
        const omitted = kind === 'handoff' && prepared.componentMapping === 'document-mismatch'
        saveStatus.textContent = status === 'saved'
          ? `已另存${label}。${omitted ? '所选磁盘稿不匹配，未包含按钮映射。' : ''}`
          : `已取消另存${label}。`
      }
    } catch (error) {
      if (selected === revision) {
        const message = error instanceof Error ? error.message : '保存对话框失败'
        saveStatus.textContent = `另存${label}失败：${message}。`
      }
    } finally {
      saving = false
      updateButtons()
    }
  }

  htmlButton.addEventListener('click', () => save('html', '评审 HTML', 'review.html', 'text/html'))
  handoffButton.addEventListener('click', () => save('handoff', '交接 JSON', 'handoff.json', 'application/json'))

  return { refresh }
}
