import { listScreenElements, MAX_DOCUMENT_BYTES } from './document'
import {
  FEEDBACK_SUFFIX,
  MAX_FEEDBACK_BYTES,
  MAX_FEEDBACK_LENGTH,
  isFeedbackComment,
  prepareFeedbackSource,
  readReviewFeedback,
  saveReviewFeedback,
  type FeedbackSource
} from './feedback'
import type { FilesSaveAs } from './import'
import { formatByteSize } from './png'

export function mountReviewFeedback(root: HTMLElement, files: FilesSaveAs | undefined): void {
  const pane = document.createElement('section')
  pane.className = 'import-pane'
  pane.setAttribute('aria-labelledby', 'review-feedback-heading')
  pane.innerHTML = `
    <h2 id="review-feedback-heading">评审反馈</h2>
    <p class="hint">先选择磁盘上已保存的 .odesign。意见只绑定该版本中的一个元素；不会读取或改动打开稿。</p>
    <p class="hint">仅针对磁盘已保存稿读写独立的离线评审反馈（<code>${FEEDBACK_SUFFIX}</code>），与「提修改」的本地修改单（<code>.odesign-request.json</code>）为不同文件格式。</p>
    <label>反馈所用的已保存稿 <input type="file" accept=".odesign" data-feedback="source" /></label>
    <p class="import-status" data-feedback="source-status" role="status">尚未选择已保存稿。</p>
    <label>反馈目标 <select data-feedback="target" disabled><option value="">请选择画板中的元素</option></select></label>
    <label>反馈意见 <textarea data-feedback="comment" rows="3" maxlength="${MAX_FEEDBACK_LENGTH}" disabled></textarea></label>
    <div class="import-actions">
      <button type="button" class="commit" data-feedback="save" disabled>另存评审反馈 JSON</button>
    </div>
    <p class="import-status" data-feedback="save-status" role="status"></p>
    <label>读取已有反馈 <input type="file" accept="${FEEDBACK_SUFFIX},.json" data-feedback="load" disabled /></label>
    <p class="import-status" data-feedback="load-status" role="status"></p>
    <dl class="copy-preview" data-feedback="result" hidden>
      <dt>画板</dt><dd data-feedback="screen"></dd>
      <dt>元素</dt><dd data-feedback="element"></dd>
      <dt>意见</dt><dd data-feedback="opinion"></dd>
    </dl>
  `
  root.append(pane)

  const sourceInput = pane.querySelector<HTMLInputElement>('[data-feedback="source"]')!
  const sourceStatus = pane.querySelector('[data-feedback="source-status"]')!
  const target = pane.querySelector<HTMLSelectElement>('[data-feedback="target"]')!
  const placeholder = target.options[0]
  const comment = pane.querySelector<HTMLTextAreaElement>('[data-feedback="comment"]')!
  const saveButton = pane.querySelector<HTMLButtonElement>('[data-feedback="save"]')!
  const saveStatus = pane.querySelector('[data-feedback="save-status"]')!
  const feedbackInput = pane.querySelector<HTMLInputElement>('[data-feedback="load"]')!
  const feedbackStatus = pane.querySelector('[data-feedback="load-status"]')!
  const result = pane.querySelector<HTMLElement>('[data-feedback="result"]')!
  const screenName = pane.querySelector('[data-feedback="screen"]')!
  const elementText = pane.querySelector('[data-feedback="element"]')!
  const opinion = pane.querySelector('[data-feedback="opinion"]')!

  let source: FeedbackSource | null = null
  let sourceRevision = 0
  let feedbackRevision = 0
  let saving = false

  function updateControls() {
    target.disabled = !source || target.options.length < 2
    comment.disabled = target.disabled
    feedbackInput.disabled = !source
    saveButton.disabled = !files || saving || !source || !target.value || !isFeedbackComment(comment.value)
  }

  function clearResult() {
    result.hidden = true
    screenName.textContent = elementText.textContent = opinion.textContent = ''
  }

  // A cancelled native picker has no replacement file; leave the current selection intact.
  sourceInput.addEventListener('change', async () => {
    const file = sourceInput.files?.[0]
    sourceInput.value = ''
    if (!file) return
    const selected = ++sourceRevision
    ++feedbackRevision
    source = null
    target.replaceChildren(placeholder)
    target.value = ''
    comment.value = ''
    saveStatus.textContent = feedbackStatus.textContent = ''
    clearResult()
    sourceStatus.textContent = `正在校验：${file.name}`
    updateControls()
    try {
      if (!file.name.endsWith('.odesign') || file.name === '.odesign') throw new Error('请选择 .odesign 文件')
      if (file.size > MAX_DOCUMENT_BYTES) throw new Error(`设计稿超过大小上限（${formatByteSize(MAX_DOCUMENT_BYTES)}）`)
      const bytes = await file.arrayBuffer()
      if (selected !== sourceRevision) return
      const prepared = await prepareFeedbackSource(bytes)
      if (selected !== sourceRevision) return
      source = prepared
      for (const screen of source.document.screens) {
        const items = listScreenElements(screen)
        if (!items.length) continue
        const group = document.createElement('optgroup')
        group.label = screen.name
        for (const element of items) {
          group.append(new Option(`${element.text || '（空文案）'} [${element.id}]`, element.id))
        }
        target.append(group)
      }
      sourceStatus.textContent = target.options.length === 1
        ? `已校验：${file.name}，此稿没有可评审的元素。`
        : `已校验：${file.name}。${files ? '' : '当前环境不能打开另存对话框。'}`
      updateControls()
    } catch (error) {
      if (selected === sourceRevision) sourceStatus.textContent = `无法载入已保存稿：${message(error)}。`
    }
  })

  feedbackInput.addEventListener('change', async () => {
    const file = feedbackInput.files?.[0]
    feedbackInput.value = ''
    if (!file || !source) return
    const bound = source
    const selected = ++feedbackRevision
    clearResult()
    feedbackStatus.textContent = '正在校验反馈…'
    try {
      if (file.size > MAX_FEEDBACK_BYTES) throw new Error('反馈文件超过 16 KiB')
      const bytes = await file.arrayBuffer()
      if (selected !== feedbackRevision) return
      const feedback = readReviewFeedback(bound, bytes)
      screenName.textContent = `${feedback.screen.name} [${feedback.screen.id}]`
      elementText.textContent = `${feedback.element.text || '（空文案）'} [${feedback.element.id}]`
      opinion.textContent = feedback.comment
      result.hidden = false
      feedbackStatus.textContent = '已匹配所选设计版本及目标。'
    } catch (error) {
      if (selected === feedbackRevision) feedbackStatus.textContent = `无法读取反馈：${message(error)}。`
    }
  })

  target.addEventListener('change', updateControls)
  comment.addEventListener('input', updateControls)
  saveButton.addEventListener('click', async (event) => {
    if (!event.isTrusted || !files || !source || saveButton.disabled) return
    const selected = sourceRevision
    saving = true
    updateControls()
    saveStatus.textContent = '正在另存评审反馈…'
    try {
      // Read and hash were completed by the picker; call the host in this click.
      const { status } = await saveReviewFeedback(files, source, target.value, comment.value)
      if (selected === sourceRevision) {
        saveStatus.textContent = status === 'saved' ? '已另存评审反馈。' : '已取消另存评审反馈。'
      }
    } catch (error) {
      if (selected === sourceRevision) saveStatus.textContent = `另存评审反馈失败：${message(error)}。`
    } finally {
      saving = false
      updateControls()
    }
  })
}

function message(error: unknown) {
  return error instanceof Error ? error.message : '操作失败'
}
