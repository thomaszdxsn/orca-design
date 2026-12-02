import {
  DESIGN_SYSTEM_EXTENSION,
  assertDesignSystemFileName,
  parseDesignSystemBytes,
  type DesignSystemDocument
} from './design-system'
import { designSystemOverrideCss } from './render'

export type AppliedDesignSystemFile = {
  document: DesignSystemDocument
  bytes: ArrayBuffer
  fileName: string
}

export function loadDesignSystemFile(name: string, bytes: BufferSource): AppliedDesignSystemFile {
  assertDesignSystemFileName(name)
  const document = parseDesignSystemBytes(bytes)
  const view = ArrayBuffer.isView(bytes)
    ? new Uint8Array(bytes.buffer, bytes.byteOffset, bytes.byteLength)
    : new Uint8Array(bytes)
  const fileName = name.split(/[/\\]/).pop() ?? name
  return { document, bytes: view.slice().buffer, fileName }
}

export function mountDesignSystemPicker(
  root: HTMLElement,
  options: {
    onChange: (applied: AppliedDesignSystemFile | null) => void
  }
): void {
  const pane = document.createElement('section')
  pane.className = 'import-pane'
  pane.setAttribute('data-role', 'design-system')
  pane.innerHTML = `
    <h2>项目配色</h2>
    <p class="hint">手动选择一份 ${DESIGN_SYSTEM_EXTENSION}。只作用于画板背景、文字和主按钮，不写入当前设计稿，也不改编辑器外壳。</p>
    <label>选择项目配色 <input type="file" accept="${DESIGN_SYSTEM_EXTENSION},application/json" /></label>
    <div class="import-actions">
      <button type="button" class="commit" data-role="design-system-restore" disabled>恢复默认配色</button>
    </div>
    <p class="import-status" data-role="design-system-status" role="status">未选择项目配色，画板使用默认颜色。</p>
  `
  root.append(pane)

  const input = pane.querySelector('input')!
  const restoreButton = pane.querySelector<HTMLButtonElement>('[data-role="design-system-restore"]')!
  const status = pane.querySelector('[data-role="design-system-status"]')!

  let applied: AppliedDesignSystemFile | null = null
  let revision = 0

  function showApplied(next: AppliedDesignSystemFile | null, message: string) {
    applied = next
    restoreButton.disabled = next === null
    status.textContent = message
    options.onChange(next)
  }

  function restoreDefault() {
    ++revision
    input.value = ''
    showApplied(null, '已恢复默认配色。画板不再使用项目配色文件。')
  }

  restoreButton.addEventListener('click', restoreDefault)

  input.addEventListener('cancel', () => {
    input.value = ''
  })

  input.addEventListener('change', async () => {
    const file = input.files?.[0]
    input.value = ''
    if (!file) return
    const selected = ++revision
    try {
      const loaded = loadDesignSystemFile(file.name, await file.arrayBuffer())
      if (selected !== revision) return
      showApplied(loaded, `已应用项目配色：${loaded.fileName}。未写入设计稿。`)
    } catch (error) {
      if (selected !== revision) return
      const message = error instanceof Error ? error.message : '无法读取文件'
      status.textContent = `无法应用配色：${message}。当前画板配色未更改。`
    }
  })
}

export function designSystemStyleText(applied: AppliedDesignSystemFile | null): string {
  return applied ? designSystemOverrideCss(applied.document.colors) : ''
}
