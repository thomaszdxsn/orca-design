import type { EditorDocumentApi } from 'orca/frame'
import {
  assertCandidateFileName,
  CANDIDATE_SUFFIX,
  CandidateError,
  commitCandidate,
  inspectCandidateAgainstEditor,
  MAX_CANDIDATE_BYTES,
  screenModeDisplayName,
  type PreparedCandidate
} from './candidate'
import { findScreen, navigate, type DesignDocument } from './document'
import { renderScreenHtml } from './render'

export type CandidateAppliedEvent = {
  document: DesignDocument
  version: number
  targetScreenId: string
}

export type CandidateApplyOptions = {
  documentApi: EditorDocumentApi
  canModify(): { ok: true } | { ok: false; reason: string }
  isAvailable(): { valid: boolean; readOnly: boolean; busy: boolean }
  onApplied(event: CandidateAppliedEvent): void
  onExternalUpdate(document: DesignDocument, version: number): void
  onActiveChange?(hasActive: boolean): void
  runExclusive(action: () => Promise<void>): Promise<void>
}

export type CandidateApplyControls = {
  invalidate(message?: string): void
  updateAvailability(): void
}

type DiffViewMode = 'after' | 'before' | 'split'

type ActivePreview = {
  prepared: PreparedCandidate
  version: number
  readOnly: boolean
  previewScreenId: string
  viewMode: DiffViewMode
}

const NARROW_COMPARE_MAX = 900

export function mountCandidateApply(root: HTMLElement, options: CandidateApplyOptions): CandidateApplyControls {
  const pane = document.createElement('section')
  pane.className = 'import-pane'
  pane.setAttribute('data-role', 'candidate-pane')
  pane.innerHTML = `
    <h2>应用设计候选</h2>
    <div class="candidate-toolbar" data-candidate="toolbar">
      <p class="hint">选择 agent 生成的独立候选文件，可先在下方对比视觉差异并点击预览；预览与取消都不会修改当前设计稿。</p>
      <label>选择候选文件 <input type="file" accept="${CANDIDATE_SUFFIX}" data-candidate="file" /></label>
      <p class="candidate-loaded-file" data-candidate="loaded-file" hidden></p>
      <p class="import-status" data-candidate="status" role="status">尚未选择候选文件。</p>
      <div class="import-actions" data-candidate="view-controls" hidden>
        <button type="button" class="commit" data-candidate="view-after" aria-pressed="true">改动后预览</button>
        <button type="button" class="commit" data-candidate="view-before" aria-pressed="false">改动前对照</button>
        <button type="button" class="commit" data-candidate="view-split" aria-pressed="false">前后对比</button>
        <button type="button" class="commit" data-candidate="back-target" hidden>回到改动画板</button>
      </div>
      <div class="import-actions" data-candidate="commit-actions">
        <button type="button" class="commit" data-candidate="cancel" disabled>取消候选</button>
        <button type="button" class="commit" data-candidate="apply" disabled>确认应用</button>
      </div>
    </div>
    <div data-candidate="preview" hidden>
      <p class="hint" data-candidate="summary"></p>
      <ul class="candidate-diff-list" data-candidate="diff-list" hidden></ul>
      <div class="candidate-preview-scroll" data-candidate="preview-scroll">
        <div class="candidate-compare-grid" data-candidate="compare-grid" data-view="after">
          <div class="candidate-compare-col" data-candidate="before-col" hidden>
            <span class="candidate-compare-badge">改动前（当前版本）</span>
            <div class="stage import-stage" data-candidate="before-stage"></div>
          </div>
          <div class="candidate-compare-col" data-candidate="after-col">
            <span class="candidate-compare-badge" data-candidate="after-badge" hidden>改动后（候选预览 · 高亮为变更区域）</span>
            <div class="stage import-stage" data-candidate="stage"></div>
          </div>
        </div>
      </div>
    </div>
  `
  root.append(pane)

  const fileInput = pane.querySelector<HTMLInputElement>('[data-candidate="file"]')!
  const loadedFileEl = pane.querySelector<HTMLParagraphElement>('[data-candidate="loaded-file"]')!
  const statusEl = pane.querySelector<HTMLParagraphElement>('[data-candidate="status"]')!
  const viewControls = pane.querySelector<HTMLDivElement>('[data-candidate="view-controls"]')!
  const previewBox = pane.querySelector<HTMLDivElement>('[data-candidate="preview"]')!
  const previewScroll = pane.querySelector<HTMLDivElement>('[data-candidate="preview-scroll"]')!
  const summaryEl = pane.querySelector<HTMLParagraphElement>('[data-candidate="summary"]')!
  const diffList = pane.querySelector<HTMLUListElement>('[data-candidate="diff-list"]')!
  const viewAfterButton = pane.querySelector<HTMLButtonElement>('[data-candidate="view-after"]')!
  const viewBeforeButton = pane.querySelector<HTMLButtonElement>('[data-candidate="view-before"]')!
  const viewSplitButton = pane.querySelector<HTMLButtonElement>('[data-candidate="view-split"]')!
  const backTargetButton = pane.querySelector<HTMLButtonElement>('[data-candidate="back-target"]')!
  const compareGrid = pane.querySelector<HTMLDivElement>('[data-candidate="compare-grid"]')!
  const beforeCol = pane.querySelector<HTMLDivElement>('[data-candidate="before-col"]')!
  const beforeStage = pane.querySelector<HTMLDivElement>('[data-candidate="before-stage"]')!
  const afterCol = pane.querySelector<HTMLDivElement>('[data-candidate="after-col"]')!
  const afterBadge = pane.querySelector<HTMLSpanElement>('[data-candidate="after-badge"]')!
  const previewStage = pane.querySelector<HTMLDivElement>('[data-candidate="stage"]')!
  const cancelButton = pane.querySelector<HTMLButtonElement>('[data-candidate="cancel"]')!
  const applyButton = pane.querySelector<HTMLButtonElement>('[data-candidate="apply"]')!

  let revision = 0
  let active: ActivePreview | null = null
  let loadedFileName = ''
  let narrowCompare = false

  function setLoadedFileName(name: string) {
    loadedFileName = name
    if (name) {
      loadedFileEl.hidden = false
      loadedFileEl.textContent = `已装载：${name}`
    } else {
      loadedFileEl.hidden = true
      loadedFileEl.textContent = ''
    }
  }

  function measureNarrow(): boolean {
    const width = pane.clientWidth
    if (width <= 0) return narrowCompare
    return width <= NARROW_COMPARE_MAX
  }

  function updateAvailability() {
    const state = options.isAvailable()
    const unavailable = state.busy || !state.valid
    fileInput.disabled = unavailable
    cancelButton.disabled = state.busy || active === null
    applyButton.disabled = unavailable || state.readOnly || active === null || active.readOnly
  }

  function revealChangedNodes() {
    if (!active) return
    const ids = active.prepared.affectedNodeIds
    if (ids.length === 0 || active.previewScreenId !== active.prepared.candidate.targetScreenId) return
    const scopes: HTMLElement[] = []
    if (!afterCol.hidden) scopes.push(previewStage)
    if (!beforeCol.hidden) scopes.push(beforeStage)
    const target = scopes
      .map((scope) => scope.querySelector<HTMLElement>(`[data-element-id="${CSS.escape(ids[0])}"]`))
      .find((node) => node !== null)
    if (!target) return
    const scrollerRect = previewScroll.getBoundingClientRect()
    const targetRect = target.getBoundingClientRect()
    if (targetRect.height <= 0 || scrollerRect.height <= 0) return
    const alreadyVisible =
      targetRect.top >= scrollerRect.top + 8 && targetRect.bottom <= scrollerRect.bottom - 8
    if (alreadyVisible) return
    const delta = targetRect.top - scrollerRect.top - Math.min(48, scrollerRect.height * 0.18)
    previewScroll.scrollTop += delta
  }

  function paintPreview(opts?: { preserveScroll?: boolean; revealChanged?: boolean }) {
    options.onActiveChange?.(active !== null)
    const savedTop = previewScroll.scrollTop
    const savedLeft = previewScroll.scrollLeft
    narrowCompare = measureNarrow()
    compareGrid.dataset.narrow = String(narrowCompare)
    if (!active) {
      previewBox.hidden = true
      viewControls.hidden = true
      summaryEl.textContent = ''
      diffList.hidden = true
      diffList.replaceChildren()
      backTargetButton.hidden = true
      beforeStage.replaceChildren()
      previewStage.replaceChildren()
      updateAvailability()
      return
    }
    const { prepared, previewScreenId, viewMode } = active
    const screen = findScreen(prepared.mergedDocument, previewScreenId)
    const screenLabel = screen ? screen.name : prepared.targetScreenName
    const layoutLabel = screenModeDisplayName(screen)
    const isTarget = previewScreenId === prepared.candidate.targetScreenId
    const note = isTarget && prepared.summary ? ` · ${prepared.summary}` : ''
    const scopeHint = isTarget
      ? (prepared.mode === 'patch' ? '（局部视觉迭代预览，高亮为变动区域，可点击测试跳转）' : '（改动画板预览，可点击按钮测试跳转）')
      : '（关联画板预览，未改动）'
    summaryEl.textContent = `候选预览 · ${screenLabel}（${layoutLabel}）${note}${scopeHint}`
    backTargetButton.hidden = isTarget

    if (isTarget && prepared.changeDescriptions.length > 0) {
      diffList.hidden = false
      diffList.replaceChildren(
        ...prepared.changeDescriptions.map((line) => {
          const li = document.createElement('li')
          li.textContent = line
          return li
        })
      )
    } else {
      diffList.hidden = true
      diffList.replaceChildren()
    }

    const requested: DiffViewMode = isTarget ? viewMode : 'after'
    const effectiveMode: DiffViewMode = narrowCompare && requested === 'split' ? 'after' : requested
    compareGrid.dataset.view = effectiveMode
    viewAfterButton.setAttribute('aria-pressed', String(effectiveMode === 'after'))
    viewBeforeButton.setAttribute('aria-pressed', String(effectiveMode === 'before'))
    viewSplitButton.setAttribute('aria-pressed', String(!narrowCompare && effectiveMode === 'split'))
    viewAfterButton.hidden = !isTarget
    viewBeforeButton.hidden = !isTarget
    viewSplitButton.hidden = !isTarget || narrowCompare
    viewControls.hidden = false

    const highlights = isTarget && prepared.affectedNodeIds.length > 0
      ? new Set(prepared.affectedNodeIds)
      : undefined

    const showBefore = effectiveMode === 'before' || effectiveMode === 'split'
    const showAfter = effectiveMode === 'after' || effectiveMode === 'split'
    beforeCol.hidden = !showBefore
    afterCol.hidden = !showAfter
    afterBadge.hidden = !(isTarget && (effectiveMode === 'split' || prepared.affectedNodeIds.length > 0))

    if (showBefore) {
      beforeStage.innerHTML = renderScreenHtml(prepared.sourceDocument, previewScreenId)
    } else {
      beforeStage.replaceChildren()
    }
    if (showAfter) {
      previewStage.innerHTML = renderScreenHtml(prepared.mergedDocument, previewScreenId, null, false, highlights)
    } else {
      previewStage.replaceChildren()
    }
    previewBox.hidden = false
    updateAvailability()
    const finish = () => {
      if (opts?.preserveScroll) {
        previewScroll.scrollTop = savedTop
        previewScroll.scrollLeft = savedLeft
      }
      if (opts?.revealChanged) revealChangedNodes()
    }
    requestAnimationFrame(() => requestAnimationFrame(finish))
  }

  function clearActive(statusMessage: string) {
    revision++
    active = null
    setLoadedFileName('')
    statusEl.textContent = statusMessage
    paintPreview()
  }

  function invalidate(message?: string) {
    revision++
    if (!active) {
      updateAvailability()
      return
    }
    active = null
    setLoadedFileName('')
    statusEl.textContent = message ?? '当前设计稿已变化，之前的候选预览已失效，请重新选择对应版本的候选。'
    paintPreview()
  }

  fileInput.addEventListener('cancel', () => {
    // Cancelling the native file picker preserves the current preview and writes nothing.
  })

  fileInput.addEventListener('change', async () => {
    const file = fileInput.files?.[0]
    // Keep the File for this turn, then clear the native value so the same file can be
    // chosen again. Empty native value is not the loaded-state indicator.
    fileInput.value = ''
    if (!file) {
      return
    }
    const selected = ++revision
    active = null
    setLoadedFileName('')
    paintPreview()
    statusEl.textContent = '正在校验候选文件…'
    try {
      assertCandidateFileName(file.name)
      if (file.size > MAX_CANDIDATE_BYTES) {
        throw new CandidateError('too_large', 'Candidate exceeds limit', '候选文件过大，未修改当前内容。')
      }
      const bytes = await file.arrayBuffer()
      if (selected !== revision) return
      const checked = await inspectCandidateAgainstEditor(options.documentApi, bytes)
      if (selected !== revision) return
      active = {
        prepared: checked.prepared,
        version: checked.version,
        readOnly: checked.readOnly,
        previewScreenId: checked.prepared.candidate.targetScreenId,
        viewMode: 'after'
      }
      setLoadedFileName(file.name)
      statusEl.textContent = checked.readOnly
        ? `仅可预览「${checked.prepared.targetScreenName}」候选：当前文档为只读，无法应用。`
        : `候选已就绪：可对比「${checked.prepared.targetScreenName}」改动前后效果并点击测试跳转，确认后再应用。`
      paintPreview({ revealChanged: true })
    } catch (error) {
      if (selected !== revision) return
      active = null
      setLoadedFileName('')
      statusEl.textContent = error instanceof CandidateError
        ? error.userMessage
        : '无法读取候选文件，未修改当前内容。'
      paintPreview()
    }
  })

  viewAfterButton.addEventListener('click', () => {
    if (!active) return
    active.viewMode = 'after'
    paintPreview({ preserveScroll: true })
  })

  viewBeforeButton.addEventListener('click', () => {
    if (!active) return
    active.viewMode = 'before'
    paintPreview({ preserveScroll: true })
  })

  viewSplitButton.addEventListener('click', () => {
    if (!active) return
    active.viewMode = 'split'
    paintPreview({ preserveScroll: true, revealChanged: true })
  })

  previewStage.addEventListener('click', (event) => {
    if (!active || !(event.target instanceof HTMLElement)) return
    const button = event.target.closest<HTMLElement>('[data-element-id]')
    const elementId = button?.dataset.elementId
    if (!elementId) return
    const result = navigate(active.prepared.mergedDocument, elementId)
    if (!result.ok) return
    active.previewScreenId = result.screenId
    paintPreview({ revealChanged: result.screenId === active.prepared.candidate.targetScreenId })
  })

  backTargetButton.addEventListener('click', () => {
    if (!active) return
    active.previewScreenId = active.prepared.candidate.targetScreenId
    paintPreview({ revealChanged: true })
  })

  cancelButton.addEventListener('click', () => {
    if (!active) return
    clearActive('已取消候选预览，未修改当前内容。')
  })

  applyButton.addEventListener('click', () => {
    void options.runExclusive(async () => {
      if (!active) return
      const allowed = options.canModify()
      if (!allowed.ok) {
        statusEl.textContent = allowed.reason
        return
      }
      const target = active
      const selected = revision
      const result = await commitCandidate(options.documentApi, target.prepared, target.version)
      if (selected !== revision) return
      if (result.status === 'applied') {
        active = null
        setLoadedFileName('')
        paintPreview()
        options.onApplied(result)
        statusEl.textContent = `已将「${target.prepared.targetScreenName}」候选应用到编辑缓冲。请使用 Orca 保存（Save）以写入文件。`
        return
      }
      if (result.status === 'stale') {
        active = null
        setLoadedFileName('')
        paintPreview()
        if (result.outside && result.version !== undefined) {
          options.onExternalUpdate(result.outside, result.version)
        }
        statusEl.textContent = result.userMessage
        return
      }
      statusEl.textContent = result.userMessage
      updateAvailability()
    })
  })

  const paneObserver = new ResizeObserver(() => {
    if (!active) {
      narrowCompare = measureNarrow()
      compareGrid.dataset.narrow = String(narrowCompare)
      return
    }
    const nextNarrow = measureNarrow()
    if (nextNarrow === narrowCompare) return
    paintPreview({ preserveScroll: true, revealChanged: true })
  })
  paneObserver.observe(pane)

  updateAvailability()
  return { invalidate, updateAvailability }
}
