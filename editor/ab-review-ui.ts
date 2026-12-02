import type { EditorDocumentApi } from 'orca/frame'
import {
  commitAbSelection,
  failedAbVerification,
  formatAbCheckLine,
  inspectAbCandidateAgainstEditor,
  MAX_AB_RATIONALE_LENGTH,
  normalizeAbRationale,
  passedAbVerification,
  unrunAbVerification,
  type AbDecision,
  type AbReviewAnchor,
  type AbSelectionScope,
  type AbSlot,
  type AbSlotVerification,
  type InspectedAbCandidate
} from './ab-review'
import {
  assertCandidateFileName,
  CANDIDATE_SUFFIX,
  CandidateError,
  MAX_CANDIDATE_BYTES
} from './candidate'
import type { CandidateAppliedEvent } from './candidate-ui'
import type { DesignDocument } from './document'
import { renderScreenHtml } from './render'

export type AbReviewOptions = {
  documentApi: EditorDocumentApi
  scopeBadgeEl: HTMLElement
  getCurrentDocument(): DesignDocument | null
  canLoad(): { ok: true; anchorVersion: number; anchorSha256: string | null } | { ok: false; reason: string }
  canModify(): { ok: true } | { ok: false; reason: string }
  isAvailable(): { valid: boolean; readOnly: boolean; busy: boolean }
  onApplied(event: CandidateAppliedEvent & { chosenSlot: AbSlot }): void
  onExternalUpdate(document: DesignDocument, version: number): void
  onCancel(): void
  runExclusive(action: () => Promise<void>): Promise<void>
}

export type AbReviewControls = {
  openForSelection(scope: AbSelectionScope, anchorVersion: number, anchorSha256: string | null): void
  reset(): void
  invalidate(message?: string): void
  updateAvailability(): void
  focusPrimary(): void
  isActive(): boolean
}

type AbViewMode = 'split' | 'a' | 'b' | 'original'

type LoadedSlot = {
  fileName: string
  inspected: InspectedAbCandidate
}

const NARROW_AB_MAX = 960

export function mountAbCandidateReview(root: HTMLElement, options: AbReviewOptions): AbReviewControls {
  const pane = document.createElement('section')
  pane.className = 'ab-pane'
  pane.setAttribute('data-role', 'ab-review-pane')
  pane.innerHTML = `
    <div class="ab-toolbar" data-ab="toolbar">
      <div class="ab-guard" data-ab="guard" role="alert" hidden></div>
      <div class="ab-loaders">
        <div class="ab-loader-card" data-ab="loader-a">
          <div class="ab-loader-head">
            <span class="ab-slot-tag">方案 A</span>
            <span class="ab-loaded-name" data-ab="loaded-a" hidden></span>
            <label class="ab-file-label">
              <input type="file" class="ab-file-input" accept="${CANDIDATE_SUFFIX}" data-ab="file-a" aria-label="载入方案 A 候选文件" />
              <span class="ab-file-action" data-ab="file-action-a" aria-hidden="true">载入方案</span>
            </label>
          </div>
          <p class="ab-slot-status" data-ab="slot-status-a" role="status">尚未载入方案 A。</p>
          <ul class="ab-checks" data-ab="checks-a" aria-label="方案 A 实际检查">
            <li data-ab-check="same_document" data-state="unrun">同稿：未检查</li>
            <li data-ab-check="same_version" data-state="unrun">同版：未检查</li>
            <li data-ab-check="same_selection" data-state="unrun">同选区：未检查</li>
          </ul>
        </div>
        <div class="ab-loader-card" data-ab="loader-b">
          <div class="ab-loader-head">
            <span class="ab-slot-tag">方案 B</span>
            <span class="ab-loaded-name" data-ab="loaded-b" hidden></span>
            <label class="ab-file-label">
              <input type="file" class="ab-file-input" accept="${CANDIDATE_SUFFIX}" data-ab="file-b" aria-label="载入方案 B 候选文件" />
              <span class="ab-file-action" data-ab="file-action-b" aria-hidden="true">载入方案</span>
            </label>
          </div>
          <p class="ab-slot-status" data-ab="slot-status-b" role="status">尚未载入方案 B。</p>
          <ul class="ab-checks" data-ab="checks-b" aria-label="方案 B 实际检查">
            <li data-ab-check="same_document" data-state="unrun">同稿：未检查</li>
            <li data-ab-check="same_version" data-state="unrun">同版：未检查</li>
            <li data-ab-check="same_selection" data-state="unrun">同选区：未检查</li>
          </ul>
        </div>
      </div>
      <div class="ab-bar-row">
        <div class="ab-view-controls" data-ab="view-controls" role="group" aria-label="对比视图">
          <button type="button" class="ab-seg-btn" data-ab="view-split" aria-pressed="true">并排 A / B</button>
          <button type="button" class="ab-seg-btn" data-ab="view-a" aria-pressed="false" hidden>方案 A</button>
          <button type="button" class="ab-seg-btn" data-ab="view-b" aria-pressed="false" hidden>方案 B</button>
          <button type="button" class="ab-seg-btn" data-ab="view-original" aria-pressed="false">原版对照</button>
        </div>
        <p class="ab-status" data-ab="status" role="status">请为当前选区载入方案 A 与方案 B 两份局部候选；仅只读预览，不会修改设计稿。</p>
        <p class="ab-evidence-scope" data-ab="evidence-scope">仅显示本次实际做过的检查。打开预览不是自动验收。独立 Web 不含原生选择器、真实 Cmd+S、安装或 Bot；候选摘要不能自称通过。</p>
      </div>
    </div>
    <div class="ab-preview-scroll" data-ab="preview-scroll">
      <div class="ab-compare-grid" data-ab="compare-grid" data-narrow="false" data-view="split">
        <div class="ab-compare-col" data-ab="col-a" data-chosen="false">
          <div class="ab-col-head">
            <div class="ab-col-title-row">
              <span class="ab-col-badge">方案 A</span>
              <span class="ab-col-file" data-ab="col-file-a"></span>
              <span class="ab-chosen-pill" data-ab="chosen-pill-a" hidden>当前已选</span>
            </div>
            <ul class="ab-diff-list" data-ab="diff-a" hidden></ul>
          </div>
          <div class="stage import-stage ab-stage" data-ab="stage-a"></div>
        </div>
        <div class="ab-compare-col" data-ab="col-b" data-chosen="false">
          <div class="ab-col-head">
            <div class="ab-col-title-row">
              <span class="ab-col-badge">方案 B</span>
              <span class="ab-col-file" data-ab="col-file-b"></span>
              <span class="ab-chosen-pill" data-ab="chosen-pill-b" hidden>当前已选</span>
            </div>
            <ul class="ab-diff-list" data-ab="diff-b" hidden></ul>
          </div>
          <div class="stage import-stage ab-stage" data-ab="stage-b"></div>
        </div>
        <div class="ab-compare-col" data-ab="col-original" hidden>
          <div class="ab-col-head">
            <div class="ab-col-title-row">
              <span class="ab-col-badge">原版（当前已保存）</span>
            </div>
          </div>
          <div class="stage import-stage ab-stage" data-ab="stage-original"></div>
        </div>
      </div>
    </div>
    <div class="ab-footer" data-ab="footer">
      <div class="ab-decision-row">
        <fieldset class="ab-decision-fieldset">
          <legend class="sr-only">人的决定</legend>
          <span class="ab-decision-heading" data-ab="decision-heading">人的决定</span>
          <label class="ab-choice-option" data-ab="option-a">
            <input type="radio" name="ab-decision" value="a" data-ab="choose-a" disabled />
            <span>接受方案 A</span>
          </label>
          <label class="ab-choice-option" data-ab="option-b">
            <input type="radio" name="ab-decision" value="b" data-ab="choose-b" disabled />
            <span>接受方案 B</span>
          </label>
          <label class="ab-choice-option" data-ab="option-neither">
            <input type="radio" name="ab-decision" value="neither" data-ab="choose-neither" disabled />
            <span>退回两案</span>
          </label>
        </fieldset>
        <label class="ab-rationale-wrap">
          <span class="ab-rationale-label">短理由（可选）</span>
          <input
            type="text"
            class="ab-rationale-input"
            data-ab="rationale"
            maxlength="${MAX_AB_RATIONALE_LENGTH}"
            placeholder="仅本次评审显示，不写入设计稿、不持久化、不发送"
          />
        </label>
      </div>
      <div class="ab-action-row">
        <p class="ab-decision-summary" data-ab="decision-summary" role="status">尚未决定（选择不等于应用，确认后才写入缓冲）。</p>
        <div class="ab-action-btns">
          <button type="button" class="btn-secondary" data-ab="cancel">取消</button>
          <button type="button" class="btn-primary" data-ab="confirm" disabled>确认应用所选方案</button>
        </div>
      </div>
    </div>
  `
  root.append(pane)

  const guardEl = pane.querySelector<HTMLElement>('[data-ab="guard"]')!
  const fileA = pane.querySelector<HTMLInputElement>('[data-ab="file-a"]')!
  const fileB = pane.querySelector<HTMLInputElement>('[data-ab="file-b"]')!
  const fileActionA = pane.querySelector<HTMLElement>('[data-ab="file-action-a"]')!
  const fileActionB = pane.querySelector<HTMLElement>('[data-ab="file-action-b"]')!
  const loadedAEl = pane.querySelector<HTMLElement>('[data-ab="loaded-a"]')!
  const loadedBEl = pane.querySelector<HTMLElement>('[data-ab="loaded-b"]')!
  const slotStatusA = pane.querySelector<HTMLElement>('[data-ab="slot-status-a"]')!
  const slotStatusB = pane.querySelector<HTMLElement>('[data-ab="slot-status-b"]')!
  const checksA = pane.querySelector<HTMLUListElement>('[data-ab="checks-a"]')!
  const checksB = pane.querySelector<HTMLUListElement>('[data-ab="checks-b"]')!
  const statusEl = pane.querySelector<HTMLElement>('[data-ab="status"]')!
  const viewSplitBtn = pane.querySelector<HTMLButtonElement>('[data-ab="view-split"]')!
  const viewABtn = pane.querySelector<HTMLButtonElement>('[data-ab="view-a"]')!
  const viewBBtn = pane.querySelector<HTMLButtonElement>('[data-ab="view-b"]')!
  const viewOrigBtn = pane.querySelector<HTMLButtonElement>('[data-ab="view-original"]')!

  const previewScroll = pane.querySelector<HTMLElement>('[data-ab="preview-scroll"]')!
  const compareGrid = pane.querySelector<HTMLElement>('[data-ab="compare-grid"]')!
  const colA = pane.querySelector<HTMLElement>('[data-ab="col-a"]')!
  const colB = pane.querySelector<HTMLElement>('[data-ab="col-b"]')!
  const colOrig = pane.querySelector<HTMLElement>('[data-ab="col-original"]')!
  const colFileA = pane.querySelector<HTMLElement>('[data-ab="col-file-a"]')!
  const colFileB = pane.querySelector<HTMLElement>('[data-ab="col-file-b"]')!
  const chosenPillA = pane.querySelector<HTMLElement>('[data-ab="chosen-pill-a"]')!
  const chosenPillB = pane.querySelector<HTMLElement>('[data-ab="chosen-pill-b"]')!
  const diffA = pane.querySelector<HTMLUListElement>('[data-ab="diff-a"]')!
  const diffB = pane.querySelector<HTMLUListElement>('[data-ab="diff-b"]')!
  const stageA = pane.querySelector<HTMLElement>('[data-ab="stage-a"]')!
  const stageB = pane.querySelector<HTMLElement>('[data-ab="stage-b"]')!
  const stageOrig = pane.querySelector<HTMLElement>('[data-ab="stage-original"]')!

  const chooseA = pane.querySelector<HTMLInputElement>('[data-ab="choose-a"]')!
  const chooseB = pane.querySelector<HTMLInputElement>('[data-ab="choose-b"]')!
  const chooseNeither = pane.querySelector<HTMLInputElement>('[data-ab="choose-neither"]')!
  const rationaleInput = pane.querySelector<HTMLInputElement>('[data-ab="rationale"]')!
  const decisionSummary = pane.querySelector<HTMLElement>('[data-ab="decision-summary"]')!
  const cancelBtn = pane.querySelector<HTMLButtonElement>('[data-ab="cancel"]')!
  const confirmBtn = pane.querySelector<HTMLButtonElement>('[data-ab="confirm"]')!

  let scope: AbSelectionScope | null = null
  let anchor: { version: number; baseSha256: string | null } | null = null
  let slotA: LoadedSlot | null = null
  let slotB: LoadedSlot | null = null
  let decision: AbDecision = 'none'
  let rationale = ''
  let viewMode: AbViewMode = 'split'
  let narrow = false
  let sessionRev = 0
  let slotRevA = 0
  let slotRevB = 0
  let invalidatedMessage = ''
  let verificationA: AbSlotVerification = unrunAbVerification()
  let verificationB: AbSlotVerification = unrunAbVerification()

  function measureNarrow(): boolean {
    const width = pane.clientWidth
    if (width <= 0) return narrow
    return width <= NARROW_AB_MAX
  }

  function effectiveViewMode(): AbViewMode {
    if (!narrow) {
      return viewMode === 'original' ? 'original' : 'split'
    }
    if (viewMode === 'split') {
      if (!slotA && slotB) return 'b'
      return 'a'
    }
    return viewMode
  }

  function setDecision(next: AbDecision) {
    decision = next
    chooseA.checked = next === 'a'
    chooseB.checked = next === 'b'
    chooseNeither.checked = next === 'neither'
    colA.dataset.chosen = String(next === 'a')
    colB.dataset.chosen = String(next === 'b')
    chosenPillA.hidden = next !== 'a'
    chosenPillB.hidden = next !== 'b'
    paintDecisionSummary()
    updateAvailability()
  }

  function paintDecisionSummary() {
    const note = normalizeAbRationale(rationale)
    const notePart = note ? ` · 理由：${note}` : ''
    if (decision === 'a' && slotA) {
      decisionSummary.textContent = `当前选择：接受方案 A（${slotA.fileName}）${notePart} · 仅本次评审显示（不写入设计稿、不持久化、不发送），确认后才写入缓冲。`
      confirmBtn.textContent = '确认应用方案 A'
    } else if (decision === 'b' && slotB) {
      decisionSummary.textContent = `当前选择：接受方案 B（${slotB.fileName}）${notePart} · 仅本次评审显示（不写入设计稿、不持久化、不发送），确认后才写入缓冲。`
      confirmBtn.textContent = '确认应用方案 B'
    } else if (decision === 'neither') {
      decisionSummary.textContent = `当前选择：退回两案（零写入）${notePart} · 仅本次评审显示，不持久化、不发送。`
      confirmBtn.textContent = '确认应用所选方案'
    } else {
      decisionSummary.textContent = note
        ? `尚未决定${notePart} · 选择不等于应用，确认后才写入缓冲。`
        : '尚未决定（选择不等于应用，确认后才写入缓冲）。'
      confirmBtn.textContent = '确认应用所选方案'
    }
  }

  function paintScopeBadge() {
    if (!scope) {
      options.scopeBadgeEl.textContent = ''
      options.scopeBadgeEl.title = ''
      options.scopeBadgeEl.hidden = true
      return
    }
    const label = `画板：${scope.screenName} · 选区：${scope.selectionLabel}`
    options.scopeBadgeEl.textContent = label
    options.scopeBadgeEl.title = label
    options.scopeBadgeEl.hidden = false
  }

  function updateAvailability() {
    const state = options.isAvailable()
    const loadGate = options.canLoad()
    const modifyGate = options.canModify()
    const unavailable = state.busy || !state.valid || scope === null

    let guardMessage = ''
    if (invalidatedMessage) {
      guardMessage = invalidatedMessage
    } else if (!loadGate.ok) {
      guardMessage = loadGate.reason
    } else if (state.readOnly) {
      guardMessage = '当前文档为只读：仅可载入并只读预览 A / B 候选，无法确认应用。'
    }

    if (guardMessage) {
      guardEl.hidden = false
      guardEl.textContent = guardMessage
    } else {
      guardEl.hidden = true
      guardEl.textContent = ''
    }

    const canPickFiles = !unavailable && loadGate.ok && invalidatedMessage === ''
    fileA.disabled = !canPickFiles
    fileB.disabled = !canPickFiles

    const bothLoaded = slotA !== null && slotB !== null && invalidatedMessage === ''
    const canChoose = !unavailable && bothLoaded && loadGate.ok
    chooseA.disabled = !canChoose
    chooseB.disabled = !canChoose
    chooseNeither.disabled = !canChoose
    rationaleInput.disabled = unavailable || invalidatedMessage !== ''

    cancelBtn.disabled = state.busy

    const chosenSlot = decision === 'a' ? slotA : decision === 'b' ? slotB : null
    const canConfirm =
      !unavailable &&
      bothLoaded &&
      chosenSlot !== null &&
      !state.readOnly &&
      !chosenSlot.inspected.readOnly &&
      loadGate.ok &&
      modifyGate.ok
    confirmBtn.disabled = !canConfirm
  }

  function paintChecks(listEl: HTMLUListElement, verification: AbSlotVerification) {
    listEl.replaceChildren(
      ...verification.checks.map((check) => {
        const li = document.createElement('li')
        li.dataset.abCheck = check.id
        li.dataset.state = check.state
        li.textContent = formatAbCheckLine(check)
        li.title = check.detail
        return li
      })
    )
  }

  function paintSlotHeader(slot: AbSlot) {
    const loaded = slot === 'a' ? slotA : slotB
    const loadedEl = slot === 'a' ? loadedAEl : loadedBEl
    const actionEl = slot === 'a' ? fileActionA : fileActionB
    const fileInput = slot === 'a' ? fileA : fileB
    const colFile = slot === 'a' ? colFileA : colFileB
    const diffList = slot === 'a' ? diffA : diffB
    const slotLabel = slot === 'a' ? 'A' : 'B'

    if (loaded) {
      loadedEl.hidden = false
      loadedEl.textContent = loaded.fileName
      loadedEl.title = loaded.fileName
      actionEl.textContent = '替换候选'
      fileInput.setAttribute('aria-label', `替换方案 ${slotLabel} 候选文件 ${loaded.fileName}`)
      colFile.textContent = loaded.fileName
      colFile.title = loaded.fileName
      const lines = loaded.inspected.prepared.changeDescriptions
      if (lines.length > 0) {
        diffList.hidden = false
        diffList.replaceChildren(
          ...lines.map((line) => {
            const li = document.createElement('li')
            li.textContent = line
            return li
          })
        )
      } else {
        diffList.hidden = true
        diffList.replaceChildren()
      }
    } else {
      loadedEl.hidden = true
      loadedEl.textContent = ''
      loadedEl.title = ''
      actionEl.textContent = '载入方案'
      fileInput.setAttribute('aria-label', `载入方案 ${slotLabel} 候选文件`)
      colFile.textContent = ''
      colFile.title = ''
      diffList.hidden = true
      diffList.replaceChildren()
    }
    paintChecks(slot === 'a' ? checksA : checksB, slot === 'a' ? verificationA : verificationB)
  }

  function renderPlaceholder(target: HTMLElement, message: string) {
    const p = document.createElement('p')
    p.className = 'ab-empty-stage'
    p.textContent = message
    target.replaceChildren(p)
  }

  function revealSelectionRoot() {
    if (!scope) return
    const scopes: HTMLElement[] = []
    if (!colA.hidden && slotA) scopes.push(stageA)
    if (!colB.hidden && slotB) scopes.push(stageB)
    if (!colOrig.hidden) scopes.push(stageOrig)
    const target = scopes
      .map((container) => container.querySelector<HTMLElement>(`[data-element-id="${CSS.escape(scope!.rootNodeId)}"]`))
      .find((node) => node !== null)
    if (!target) return
    const scrollerRect = previewScroll.getBoundingClientRect()
    const targetRect = target.getBoundingClientRect()
    if (targetRect.height <= 0 || scrollerRect.height <= 0) return
    const colEl = target.closest<HTMLElement>('.ab-compare-col')
    const headHeight = colEl?.querySelector<HTMLElement>('.ab-col-head')?.getBoundingClientRect().height ?? 0
    const safeTop = scrollerRect.top + headHeight + 12
    const alreadyVisible =
      targetRect.top >= safeTop && targetRect.bottom <= scrollerRect.bottom - 8
    if (alreadyVisible) return
    const delta = targetRect.top - safeTop - Math.min(24, scrollerRect.height * 0.08)
    previewScroll.scrollTop += delta
  }

  function paintPreview(opts?: { preserveScroll?: boolean; revealSelection?: boolean }) {
    const savedTop = previewScroll.scrollTop
    const savedLeft = previewScroll.scrollLeft
    narrow = measureNarrow()
    const mode = effectiveViewMode()
    compareGrid.dataset.narrow = String(narrow)
    compareGrid.dataset.view = mode

    viewSplitBtn.hidden = narrow
    viewABtn.hidden = !narrow
    viewBBtn.hidden = !narrow
    viewOrigBtn.hidden = false

    viewSplitBtn.setAttribute('aria-pressed', String(!narrow && mode === 'split'))
    viewABtn.setAttribute('aria-pressed', String(narrow && mode === 'a'))
    viewBBtn.setAttribute('aria-pressed', String(narrow && mode === 'b'))
    viewOrigBtn.setAttribute('aria-pressed', String(mode === 'original'))

    paintSlotHeader('a')
    paintSlotHeader('b')

    const showA = mode === 'split' || mode === 'a'
    const showB = mode === 'split' || mode === 'b'
    const showOrig = mode === 'original'

    colA.hidden = !showA
    colB.hidden = !showB
    colOrig.hidden = !showOrig

    if (showA && scope) {
      if (slotA) {
        const highlights = new Set(slotA.inspected.prepared.affectedNodeIds)
        stageA.innerHTML = renderScreenHtml(slotA.inspected.prepared.mergedDocument, scope.screenId, null, false, highlights)
      } else {
        renderPlaceholder(stageA, '尚未载入方案 A：请选择该选区的局部候选文件（.odesign-candidate.json）。')
      }
    } else {
      stageA.replaceChildren()
    }

    if (showB && scope) {
      if (slotB) {
        const highlights = new Set(slotB.inspected.prepared.affectedNodeIds)
        stageB.innerHTML = renderScreenHtml(slotB.inspected.prepared.mergedDocument, scope.screenId, null, false, highlights)
      } else {
        renderPlaceholder(stageB, '尚未载入方案 B：请选择该选区的局部候选文件（.odesign-candidate.json）。')
      }
    } else {
      stageB.replaceChildren()
    }

    if (showOrig && scope) {
      const sourceDoc = slotA?.inspected.prepared.sourceDocument ?? slotB?.inspected.prepared.sourceDocument ?? options.getCurrentDocument()
      if (sourceDoc) {
        stageOrig.innerHTML = renderScreenHtml(sourceDoc, scope.screenId, scope.rootNodeId, false)
      } else {
        renderPlaceholder(stageOrig, '无法渲染原版画板。')
      }
    } else {
      stageOrig.replaceChildren()
    }

    paintDecisionSummary()
    updateAvailability()

    const finish = () => {
      if (opts?.preserveScroll) {
        previewScroll.scrollTop = savedTop
        previewScroll.scrollLeft = savedLeft
      }
      if (opts?.revealSelection) {
        revealSelectionRoot()
      }
    }
    requestAnimationFrame(() => requestAnimationFrame(finish))
  }

  function updateOverallStatus() {
    if (invalidatedMessage) {
      statusEl.textContent = invalidatedMessage
      return
    }
    if (slotA && slotB) {
      statusEl.textContent =
        '两案均已通过同稿、同版、同选区检查：可对比并做出人的决定。接受不等于应用，确认后才写入缓冲。'
    } else if (slotA) {
      statusEl.textContent = '方案 A 已通过同稿、同版、同选区检查；请再载入同一选区的方案 B。'
    } else if (slotB) {
      statusEl.textContent = '方案 B 已通过同稿、同版、同选区检查；请再载入同一选区的方案 A。'
    } else {
      statusEl.textContent = '请为当前选区载入方案 A 与方案 B 两份局部候选；仅只读预览，不会修改设计稿。'
    }
  }

  async function handleFileSelect(slot: AbSlot, input: HTMLInputElement) {
    const file = input.files?.[0]
    input.value = ''
    if (!file) {
      return
    }
    if (!scope) {
      return
    }
    const loadGate = options.canLoad()
    if (!loadGate.ok) {
      updateAvailability()
      return
    }
    const currentSession = sessionRev
    const nextSlotRev = slot === 'a' ? ++slotRevA : ++slotRevB
    const slotStatusEl = slot === 'a' ? slotStatusA : slotStatusB
    const slotLabel = slot === 'a' ? '方案 A' : '方案 B'

    // Replacing a candidate immediately clears any previous choice and clears this slot.
    if (slot === 'a') {
      slotA = null
      verificationA = unrunAbVerification()
    } else {
      slotB = null
      verificationB = unrunAbVerification()
    }
    setDecision('none')
    slotStatusEl.textContent = `正在校验${slotLabel}…`
    slotStatusEl.dataset.tone = 'muted'
    paintPreview({ preserveScroll: true })

    try {
      assertCandidateFileName(file.name)
      if (file.size > MAX_CANDIDATE_BYTES) {
        throw new CandidateError('too_large', 'Candidate exceeds limit', '候选文件过大，未修改当前内容。')
      }
      const bytes = await file.arrayBuffer()
      if (currentSession !== sessionRev) return
      if ((slot === 'a' ? slotRevA : slotRevB) !== nextSlotRev) return

      const peer = slot === 'a' ? slotB : slotA
      const expectedAnchor: Partial<AbReviewAnchor> = {
        documentId: scope.documentId,
        version: peer?.inspected.version ?? anchor?.version ?? loadGate.anchorVersion
      }
      const expectedSha = peer?.inspected.baseSha256 ?? anchor?.baseSha256 ?? loadGate.anchorSha256
      if (expectedSha) {
        expectedAnchor.baseSha256 = expectedSha
      }

      const inspected = await inspectAbCandidateAgainstEditor(options.documentApi, scope, bytes, expectedAnchor)
      if (currentSession !== sessionRev) return
      if ((slot === 'a' ? slotRevA : slotRevB) !== nextSlotRev) return

      // Lock anchor SHA-256 once verified from the live saved document.
      anchor = { version: inspected.version, baseSha256: inspected.baseSha256 }

      const loaded: LoadedSlot = { fileName: file.name, inspected }
      if (slot === 'a') {
        slotA = loaded
        verificationA = passedAbVerification()
      } else {
        slotB = loaded
        verificationB = passedAbVerification()
      }
      slotStatusEl.textContent = `${slotLabel}：同稿、同版、同选区检查已通过。打开预览不是自动验收。`
      slotStatusEl.dataset.tone = 'success'
      if (narrow) {
        viewMode = slot
      }
      updateOverallStatus()
      paintPreview({ revealSelection: true })
    } catch (error) {
      if (currentSession !== sessionRev) return
      if ((slot === 'a' ? slotRevA : slotRevB) !== nextSlotRev) return
      if (slot === 'a') {
        slotA = null
        verificationA = failedAbVerification(error)
      } else {
        slotB = null
        verificationB = failedAbVerification(error)
      }
      setDecision('none')
      slotStatusEl.textContent =
        error instanceof CandidateError ? error.userMessage : '无法读取候选文件，未修改当前内容。'
      slotStatusEl.dataset.tone = 'danger'
      updateOverallStatus()
      paintPreview({ preserveScroll: true })
    }
  }

  fileA.addEventListener('change', () => {
    void handleFileSelect('a', fileA)
  })
  fileB.addEventListener('change', () => {
    void handleFileSelect('b', fileB)
  })

  viewSplitBtn.addEventListener('click', () => {
    viewMode = 'split'
    paintPreview({ preserveScroll: true, revealSelection: true })
  })
  viewABtn.addEventListener('click', () => {
    viewMode = 'a'
    paintPreview({ preserveScroll: true })
  })
  viewBBtn.addEventListener('click', () => {
    viewMode = 'b'
    paintPreview({ preserveScroll: true })
  })
  viewOrigBtn.addEventListener('click', () => {
    viewMode = 'original'
    paintPreview({ preserveScroll: true })
  })

  // Keep preview stages strictly read-only without navigating away from selection context.
  for (const stageEl of [stageA, stageB, stageOrig]) {
    stageEl.addEventListener('click', (event) => {
      event.preventDefault()
      event.stopPropagation()
    })
  }

  for (const [radio, value] of [
    [chooseA, 'a'],
    [chooseB, 'b'],
    [chooseNeither, 'neither']
  ] as const) {
    radio.addEventListener('change', () => {
      if (!radio.checked) return
      setDecision(value)
    })
  }

  rationaleInput.addEventListener('input', () => {
    rationale = rationaleInput.value.slice(0, MAX_AB_RATIONALE_LENGTH)
    paintDecisionSummary()
  })

  cancelBtn.addEventListener('click', () => {
    reset()
    options.onCancel()
  })

  confirmBtn.addEventListener('click', () => {
    void options.runExclusive(async () => {
      if (!scope || !slotA || !slotB) return
      if (decision !== 'a' && decision !== 'b') return
      if (invalidatedMessage) return
      const loadGate = options.canLoad()
      if (!loadGate.ok) {
        statusEl.textContent = loadGate.reason
        updateAvailability()
        return
      }
      const modifyGate = options.canModify()
      if (!modifyGate.ok) {
        statusEl.textContent = modifyGate.reason
        updateAvailability()
        return
      }
      const chosenSlot: AbSlot = decision
      const chosen = chosenSlot === 'a' ? slotA : slotB
      const peer = chosenSlot === 'a' ? slotB : slotA
      const activeSession = sessionRev
      const result = await commitAbSelection(options.documentApi, scope, chosen.inspected, peer.inspected)
      if (activeSession !== sessionRev) return
      if (result.status === 'applied') {
        reset()
        options.onApplied({ ...result, chosenSlot })
        return
      }
      if (result.status === 'stale') {
        invalidate(result.userMessage)
        if (result.outside && result.version !== undefined) {
          options.onExternalUpdate(result.outside, result.version)
        }
        return
      }
      statusEl.textContent = result.userMessage
      updateAvailability()
    })
  })

  function reset() {
    sessionRev++
    slotRevA++
    slotRevB++
    scope = null
    anchor = null
    slotA = null
    slotB = null
    verificationA = unrunAbVerification()
    verificationB = unrunAbVerification()
    decision = 'none'
    rationale = ''
    invalidatedMessage = ''
    viewMode = 'split'
    rationaleInput.value = ''
    chooseA.checked = false
    chooseB.checked = false
    chooseNeither.checked = false
    slotStatusA.textContent = '尚未载入方案 A。'
    slotStatusA.dataset.tone = 'muted'
    slotStatusB.textContent = '尚未载入方案 B。'
    slotStatusB.dataset.tone = 'muted'
    paintScopeBadge()
    paintPreview()
  }

  function openForSelection(nextScope: AbSelectionScope, anchorVersion: number, anchorSha256: string | null) {
    reset()
    scope = nextScope
    anchor = { version: anchorVersion, baseSha256: anchorSha256 }
    narrow = measureNarrow()
    viewMode = narrow ? 'a' : 'split'
    paintScopeBadge()
    updateOverallStatus()
    paintPreview({ revealSelection: true })
  }

  function invalidate(message?: string) {
    if (!scope) {
      updateAvailability()
      return
    }
    sessionRev++
    slotRevA++
    slotRevB++
    slotA = null
    slotB = null
    verificationA = unrunAbVerification()
    verificationB = unrunAbVerification()
    decision = 'none'
    chooseA.checked = false
    chooseB.checked = false
    chooseNeither.checked = false
    invalidatedMessage =
      message ?? '当前设计稿已变化，之前的 A/B 评审已失效，请返回画布核对最新已保存版本后重新载入候选。'
    slotStatusA.textContent = '已失效，请重新载入方案 A。'
    slotStatusA.dataset.tone = 'danger'
    slotStatusB.textContent = '已失效，请重新载入方案 B。'
    slotStatusB.dataset.tone = 'danger'
    updateOverallStatus()
    paintPreview()
  }

  function focusPrimary() {
    if (!fileA.disabled) {
      fileA.focus()
      return
    }
    cancelBtn.focus()
  }

  const paneObserver = new ResizeObserver(() => {
    const nextNarrow = measureNarrow()
    if (nextNarrow === narrow) return
    narrow = nextNarrow
    if (!narrow && (viewMode === 'a' || viewMode === 'b')) {
      viewMode = 'split'
    } else if (narrow && viewMode === 'split') {
      viewMode = !slotA && slotB ? 'b' : 'a'
    }
    paintPreview({ preserveScroll: true, revealSelection: true })
  })
  paneObserver.observe(pane)

  updateAvailability()

  return {
    openForSelection,
    reset,
    invalidate,
    updateAvailability,
    focusPrimary,
    isActive: () => scope !== null
  }
}
