import {
  COMPONENT_MAPPING_EXTENSION,
  assertComponentMappingFileName,
  matchButtonMappings,
  parseComponentMappingBytes,
  type ButtonMapping,
  type ComponentMapping
} from './component-mapping'
import type { DesignDocument } from './document'

export type ComponentMappingSource = { bytes: ArrayBuffer; fileName: string }
type LoadedMapping = ComponentMappingSource & { mapping: ComponentMapping }

export function mountComponentMappingPicker(root: HTMLElement, onChange: (source: ComponentMappingSource | null) => void) {
  const pane = document.createElement('section')
  pane.className = 'import-pane'
  pane.innerHTML = `
    <h2>项目按钮映射</h2>
    <p class="hint">选择 ${COMPONENT_MAPPING_EXTENSION}。源码引用只用于交接，不读取或执行项目代码，也不写入设计稿。</p>
    <label>选择按钮映射 <input type="file" accept="${COMPONENT_MAPPING_EXTENSION},application/json" /></label>
    <div class="import-actions">
      <button type="button" class="commit" data-role="clear-mapping" disabled>清除按钮映射</button>
    </div>
    <p class="import-status" data-role="mapping-status" role="status"></p>
    <p class="import-status" data-role="mapping-error" role="status" hidden></p>
    <p class="hint" data-role="mapping-reference" role="status" style="overflow-wrap: anywhere"></p>
  `
  root.append(pane)

  const input = pane.querySelector('input')!
  const clear = pane.querySelector<HTMLButtonElement>('[data-role="clear-mapping"]')!
  const status = pane.querySelector<HTMLElement>('[data-role="mapping-status"]')!
  const errorStatus = pane.querySelector<HTMLElement>('[data-role="mapping-error"]')!
  const reference = pane.querySelector<HTMLElement>('[data-role="mapping-reference"]')!
  let applied: LoadedMapping | null = null
  let currentDocument: DesignDocument | null = null
  let selectedId = ''
  let matches: readonly ButtonMapping[] | null = null
  let revision = 0

  function showError(message: string) {
    errorStatus.textContent = message
    errorStatus.hidden = message === ''
  }

  function showSelection() {
    const match = matches?.find(({ elementId }) => elementId === selectedId)
    reference.hidden = !selectedId || !matches
    reference.textContent = match
      ? `${match.elementId} → ${match.sourcePath} · ${match.exportName}`
      : `当前所选 ${selectedId} 没有匹配的按钮源码引用。`
  }

  function showMapping() {
    matches = null
    if (!applied) {
      status.textContent = '未选择按钮映射。'
    } else if (!currentDocument) {
      status.textContent = `已载入 ${applied.fileName}；当前没有有效设计稿。`
    } else {
      try {
        matches = matchButtonMappings(applied.mapping, currentDocument)
        status.textContent = matches
          ? `按钮映射 ${applied.fileName} 匹配当前稿（${matches.length} 个按钮）。`
          : `按钮映射 ${applied.fileName} 与当前稿不匹配（目标 ${applied.mapping.documentId}）。`
      } catch (error) {
        status.textContent = `按钮映射 ${applied.fileName} 不再适用于当前稿：${(error as Error).message}。`
      }
    }
    showSelection()
  }

  clear.addEventListener('click', () => {
    ++revision
    applied = null
    clear.disabled = true
    showError('')
    showMapping()
    onChange(null)
  })

  input.addEventListener('cancel', () => { ++revision })
  input.addEventListener('change', async () => {
    const file = input.files?.[0]
    input.value = ''
    const selected = ++revision
    if (!file) return
    try {
      assertComponentMappingFileName(file.name)
      const bytes = await file.arrayBuffer()
      if (selected !== revision) return
      const mapping = parseComponentMappingBytes(bytes)
      if (currentDocument) matchButtonMappings(mapping, currentDocument)
      applied = { mapping, bytes, fileName: file.name }
      clear.disabled = false
      showError('')
      showMapping()
      onChange(applied)
    } catch (error) {
      if (selected !== revision) return
      const message = error instanceof Error ? error.message : '无法读取文件'
      showError(`无法载入按钮映射：${message}。保留原选择。`)
    }
  })

  showMapping()
  return {
    update(document: DesignDocument | null, elementId: string) {
      const changed = currentDocument !== document
      currentDocument = document
      selectedId = elementId
      if (changed) showMapping()
      else showSelection()
    }
  }
}
