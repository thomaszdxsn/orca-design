import {
  compareSavedDesigns,
  formatSavedDesignChange,
  parseAndVerifySavedDesignBytes,
  type SavedDesignCompareReport
} from './compare'
import { MAX_DOCUMENT_BYTES } from './document'
import { formatByteSize } from './png'

export type CompareFileRef = { name: string; size?: number; arrayBuffer(): Promise<ArrayBuffer> }
export type CompareSlot = 'baseline' | 'compare'

type SlotState = { revision: number; file: { name: string; bytes: ArrayBuffer } | null }

export type SavedVersionCompareState = {
  baselineName: string
  compareName: string
  status: string
  report: SavedDesignCompareReport | null
}

export type SavedVersionCompare = {
  select(slot: CompareSlot, file: CompareFileRef): Promise<void>
  cancel(): void
  clear(): void
  getState(): SavedVersionCompareState
}

function emptyState(status: string): SavedVersionCompareState {
  return { baselineName: '', compareName: '', status, report: null }
}

function assertOdesignName(name: string) {
  const base = name.split(/[/\\]/).pop() ?? name
  if (!base.endsWith('.odesign') || base === '.odesign') {
    throw new Error('请选择 .odesign 文件')
  }
}

export function createSavedVersionCompare(onChange?: (state: SavedVersionCompareState) => void): SavedVersionCompare {
  const slots: Record<CompareSlot, SlotState> = {
    baseline: { revision: 0, file: null },
    compare: { revision: 0, file: null }
  }
  let state = emptyState('尚未选择两份已保存的设计稿。')

  function publish(next: SavedVersionCompareState) {
    state = next
    onChange?.(next)
  }

  function names() {
    return {
      baselineName: slots.baseline.file?.name ?? '',
      compareName: slots.compare.file?.name ?? ''
    }
  }

  function waitingStatus() {
    const baseline = slots.baseline.file
    const compare = slots.compare.file
    if (!baseline && !compare) return '尚未选择两份已保存的设计稿。'
    if (!baseline) return `已选择对比稿 ${compare!.name}。请选择基准稿。`
    if (!compare) return `已选择基准稿 ${baseline.name}。请选择对比稿。`
    return `正在比较：${baseline.name} 与 ${compare.name}`
  }

  function recompute() {
    const baseline = slots.baseline.file
    const compare = slots.compare.file
    if (!baseline || !compare) {
      publish({ ...names(), status: waitingStatus(), report: null })
      return
    }
    const result = compareSavedDesigns(baseline.bytes, compare.bytes)
    if (!result.ok) {
      publish({ ...names(), status: `无法比较：${result.message}。`, report: null })
      return
    }
    publish({
      ...names(),
      status: result.identical
        ? `同一设计 ${result.documentId}：无差异。`
        : `同一设计 ${result.documentId}：${result.changes.length} 处变化。`,
      report: result
    })
  }

  return {
    async select(slot, file) {
      const selected = ++slots[slot].revision
      try {
        assertOdesignName(file.name)
        if (typeof file.size === 'number' && file.size > MAX_DOCUMENT_BYTES) {
          throw new Error(`设计稿超过大小上限（${formatByteSize(MAX_DOCUMENT_BYTES)}）`)
        }
        const bytes = await file.arrayBuffer()
        if (selected !== slots[slot].revision) return
        await parseAndVerifySavedDesignBytes(bytes)
        if (selected !== slots[slot].revision) return
        slots[slot].file = { name: file.name.split(/[/\\]/).pop() ?? file.name, bytes }
        recompute()
      } catch (error) {
        if (selected !== slots[slot].revision) return
        const message = error instanceof Error ? error.message : '无法读取文件'
        const label = slot === 'baseline' ? '基准稿' : '对比稿'
        publish({
          ...names(),
          status: `无法载入${label}：${message}。已清除比较结果，请重新选择有效文件。`,
          report: null
        })
      }
    },
    cancel() {
      publish(state)
    },
    clear() {
      ++slots.baseline.revision
      ++slots.compare.revision
      slots.baseline.file = null
      slots.compare.file = null
      publish(emptyState('已清除比较。尚未选择两份已保存的设计稿。'))
    },
    getState() {
      return state
    }
  }
}

export function mountSavedVersionCompare(root: HTMLElement): void {
  const pane = document.createElement('section')
  pane.className = 'import-pane'
  pane.setAttribute('data-role', 'version-compare')
  pane.innerHTML = `
    <h2>比较已保存版本</h2>
    <p class="hint">选择同一设计的两份已保存 .odesign。只读取所选文件，不读当前编辑缓冲，不写入任何稿，也不合并。</p>
    <label>基准稿 <input type="file" accept=".odesign" data-compare="baseline" /></label>
    <label>对比稿 <input type="file" accept=".odesign" data-compare="compare" /></label>
    <div class="import-actions">
      <button type="button" class="commit" data-role="clear-compare" disabled>清除比较</button>
    </div>
    <p class="import-status" data-role="compare-status" role="status">尚未选择两份已保存的设计稿。</p>
    <ol class="compare-report" data-role="compare-report" hidden></ol>
  `
  root.append(pane)

  const status = pane.querySelector<HTMLElement>('[data-role="compare-status"]')!
  const reportList = pane.querySelector<HTMLOListElement>('[data-role="compare-report"]')!
  const clearButton = pane.querySelector<HTMLButtonElement>('[data-role="clear-compare"]')!
  const baselineInput = pane.querySelector<HTMLInputElement>('[data-compare="baseline"]')!
  const compareInput = pane.querySelector<HTMLInputElement>('[data-compare="compare"]')!

  const session = createSavedVersionCompare((next) => {
    status.textContent = next.status
    clearButton.disabled = !next.baselineName && !next.compareName
    if (next.report && !next.report.identical) {
      reportList.hidden = false
      reportList.replaceChildren(
        ...next.report.changes.map((change) => {
          const item = document.createElement('li')
          item.textContent = formatSavedDesignChange(change)
          return item
        })
      )
    } else {
      reportList.hidden = true
      reportList.replaceChildren()
    }
  })

  function bind(input: HTMLInputElement, slot: CompareSlot) {
    input.addEventListener('cancel', () => {
      session.cancel()
    })
    input.addEventListener('change', () => {
      const file = input.files?.[0]
      input.value = ''
      if (!file) return
      void session.select(slot, file)
    })
  }

  bind(baselineInput, 'baseline')
  bind(compareInput, 'compare')
  clearButton.addEventListener('click', () => {
    baselineInput.value = ''
    compareInput.value = ''
    session.clear()
  })
}
