import { assert, test } from 'orca/testing'
import { serializeDesignDocument } from './document'
import { prepareFeedbackSource, readReviewFeedback, saveReviewFeedback } from './feedback'
import { threeScreenDocument, twoScreenDocument } from './fixture'

const encode = new TextEncoder()
const original = serializeDesignDocument(threeScreenDocument())
const opinion = '  <b>按字面显示</b>: "Alpha"\n第二行  '

async function savedFeedback() {
  const source = await prepareFeedbackSource(encode.encode(original))
  let data = ''
  const result = await saveReviewFeedback({
    async saveAs(options) {
      assert.equal(options.suggestedName, 'review.odesign-feedback.json')
      assert.equal(options.mimeType, 'application/json')
      data = String(options.data)
      return { status: 'saved' }
    }
  }, source, 'list-open-alpha', opinion)
  assert.equal(result.status, 'saved')
  return { source, data }
}

test('round trips one exact plain-text opinion bound to the disk bytes and actual target', async () => {
  const { source, data } = await savedFeedback()
  const entry = JSON.parse(data)
  assert.deepEqual(entry, {
    schemaVersion: 1,
    sha256: source.sha256,
    documentId: 'proto-projects-edit',
    screenId: 'screen-list',
    elementId: 'list-open-alpha',
    comment: opinion
  })
  const loaded = readReviewFeedback(source, encode.encode(data))
  assert.equal(loaded.screen.name, '项目列表')
  assert.equal(loaded.element.text, '打开 Alpha')
  assert.equal(loaded.comment, opinion)
})

test('rejects other bytes for the same document and rejects a different document with the same element IDs', async () => {
  const { data } = await savedFeedback()
  const sameDesign = await prepareFeedbackSource(encode.encode(`${original} `))
  const otherDesign = await prepareFeedbackSource(encode.encode(serializeDesignDocument(twoScreenDocument())))
  assert.throws(() => readReviewFeedback(sameDesign, encode.encode(data)), /设计版本不符/)
  assert.throws(() => readReviewFeedback(otherDesign, encode.encode(data)), /不属于所选设计/)
})

test('rejects missing and mismatched targets and strict-format violations', async () => {
  const { source, data } = await savedFeedback()
  const feedback = JSON.parse(data)
  const altered = (change: object) => encode.encode(JSON.stringify({ ...feedback, ...change }))
  const duplicate = data.replace('"schemaVersion": 1,', '"schemaVersion": 2, "schemaVersi\\u006fn": 1,')
  assert.throws(() => readReviewFeedback(source, altered({ screenId: 'screen-gone' })), /目标不存在或画板与元素不匹配/)
  assert.throws(() => readReviewFeedback(source, altered({ elementId: 'gone' })), /目标不存在或画板与元素不匹配/)
  assert.throws(() => readReviewFeedback(source, altered({ elementId: 'detail-title' })), /目标不存在或画板与元素不匹配/)
  assert.throws(() => readReviewFeedback(source, altered({ path: 'unwanted' })), /未知字段/)
  assert.throws(() => readReviewFeedback(source, altered({ schemaVersion: 2 })), /格式版本/)
  assert.throws(() => readReviewFeedback(source, altered({ sha256: `${source.sha256} ` })), /sha256 无效/)
  assert.throws(() => readReviewFeedback(source, altered({ comment: '   ' })), /意见不能为空/)
  assert.throws(() => readReviewFeedback(source, altered({ comment: 'a'.repeat(2001) })), /超过 2000/)
  assert.throws(() => readReviewFeedback(source, encode.encode(`${' '.repeat(16 * 1024)}${data}`)), /超过 16 KiB/)
  assert.throws(() => readReviewFeedback(source, encode.encode(duplicate)), /重复字段/)
  assert.throws(() => readReviewFeedback(source, new Uint8Array([0xff])), /UTF-8 JSON/)
})

test('invalid draft never invokes Save As, and valid cancellation is propagated', async () => {
  const { source } = await savedFeedback()
  let dialogs = 0
  const files = { saveAs: async () => { dialogs++; return { status: 'cancelled' as const } } }
  await assert.rejects(() => saveReviewFeedback(files, source, 'gone', opinion), /已保存稿中的元素/)
  await assert.rejects(() => saveReviewFeedback(files, source, 'list-title', ' '), /意见不能为空/)
  assert.equal(dialogs, 0)
  assert.deepEqual(await saveReviewFeedback(files, source, 'list-title', opinion), { status: 'cancelled' })
  assert.equal(dialogs, 1)
})
