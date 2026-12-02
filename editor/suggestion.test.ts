import { assert, mockEditorHost, test } from 'orca/testing'
import { applyCopyEdit, parseDesignDocument, serializeDesignDocument } from './document'
import { threeScreenDocument } from './fixture'
import { CopySuggestions } from './suggestion'
import { commitCopyEdit, decodeBuffer, errorCode, start } from './sync'

const selection = { screenId: 'screen-list', elementId: 'list-open-alpha' }
const replacement = '查看 Alpha'

async function fixture(readOnly = false) {
  const original = threeScreenDocument()
  const source = serializeDesignDocument(original)
  const host = mockEditorHost({ text: source }, { readOnly })
  const session = await start()
  const api = orca.document
  assert.ok(api)
  const suggestions = new CopySuggestions(api)
  const version = (await api.get()).version
  const request = () => suggestions.request({ document: session.value, version }, selection, '缩短操作文案')
  const response = (requestId: string, text = replacement) => JSON.stringify({ requestId, elementId: selection.elementId, text })
  // The mock host sends outside changes over the same asynchronous frame bridge as Orca.
  const replace = (text: string) => new Promise<void>((resolve) => {
    const subscription = session.onReplace(() => {
      subscription.dispose()
      resolve()
    })
    host.replace(text)
  })
  const close = () => {
    session.dispose()
    host.dispose()
  }
  return { original, source, host, api, suggestions, request, response, replace, close, version }
}

test('shares only the explicitly selected current-board element and rejects ambiguous or unmatched results', async () => {
  const { host, suggestions, request, response, close } = await fixture()
  const shown = { document: threeScreenDocument(), version: host.version }
  try {
    await assert.rejects(() => suggestions.request(shown, { ...selection, elementId: 'detail-title' }, '缩短文案'), /当前画板/)
    await assert.rejects(() => suggestions.request(shown, { ...selection, elementId: 'list-subtitle' }, '缩短文案'), /标题或按钮/)
    const { requestId, text } = await request()
    assert.deepEqual(JSON.parse(text), {
      requestId,
      element: { id: 'list-open-alpha', kind: 'button', text: '打开 Alpha' },
      intent: '缩短操作文案',
      reply: { requestId, elementId: 'list-open-alpha', text: '替换文案（字符串）' }
    })
    for (const invalid of [
      `[${response(requestId)}]`,
      `\`\`\`json\n${response(requestId)}\n\`\`\``,
      response('old-request'),
      response(requestId).replace('list-open-alpha', 'detail-edit'),
      response(requestId).replace('}', ',"script":"code"}'),
      response(requestId).replace('}', ',"te\\u0078t":"second value"}'),
      response(requestId).replace('"查看 Alpha"', '42'),
      response(requestId, '打开 Alpha')
    ]) {
      await assert.rejects(() => suggestions.preview(invalid))
    }
    assert.deepEqual(await suggestions.preview(response(requestId, '查看: "Alpha"')), {
      before: '打开 Alpha', after: '查看: "Alpha"'
    })
    assert.equal(host.edits.length, 0)
  } finally {
    close()
  }
})

test('preview and cancel never write; only the newest request can be previewed', async () => {
  const { host, source, suggestions, request, response, close } = await fixture()
  try {
    const old = await request()
    await suggestions.preview(response(old.requestId))
    const next = await request()
    assert.notEqual(old.requestId, next.requestId)
    await assert.rejects(() => suggestions.apply(), /没有可应用的预览/)
    await assert.rejects(() => suggestions.preview(response(old.requestId)), /不匹配/)
    await suggestions.preview(response(next.requestId))
    suggestions.cancel()
    await assert.rejects(() => suggestions.apply(), /没有可应用的预览/)
    await assert.rejects(() => suggestions.preview(response(next.requestId)), /重新发起/)
    assert.equal(host.text, source)
    assert.equal(host.edits.length, 0)
  } finally {
    close()
  }
})

test('one Apply changes only the selected text; Save and reopen keep it without undo history', async () => {
  const { host, suggestions, original, request, response, close, version } = await fixture()
  let saved: string | undefined
  try {
    const { requestId } = await request()
    await suggestions.preview(response(requestId))
    const [first, second] = await Promise.allSettled([suggestions.apply(), suggestions.apply()])
    assert.equal(first.status, 'fulfilled')
    assert.equal(second.status, 'rejected')
    assert.deepEqual(parseDesignDocument(host.text ?? ''), applyCopyEdit(original, selection.elementId, replacement))
    assert.equal(host.edits.length, 1)
    assert.equal(host.edits[0]?.baseVersion, version)
    await assert.rejects(() => suggestions.preview(response(requestId)), /重新发起/)
    await host.flush()
    saved = host.text
  } finally {
    close()
  }
  assert.ok(saved)
  const reopened = mockEditorHost({ text: saved })
  const again = await start()
  try {
    const api = orca.document
    assert.ok(api)
    assert.deepEqual(again.value, applyCopyEdit(original, selection.elementId, replacement))
    await assert.rejects(() => new CopySuggestions(api).undo(), /本次打开没有/)
    assert.equal(reopened.edits.length, 0)
  } finally {
    again.dispose()
    reopened.dispose()
  }
})

test('a same-target hand edit at the same host version expires a preview', async () => {
  const { host, original, api, suggestions, request, response, close, version } = await fixture()
  try {
    const { requestId } = await request()
    await suggestions.preview(response(requestId))
    const text = '用户手改的按钮'
    assert.equal((await commitCopyEdit(api, { baseVersion: version, elementId: selection.elementId, text })).status, 'applied')
    assert.equal((await api.get()).version, version)
    await assert.rejects(() => suggestions.apply(), /已过期/)
    assert.deepEqual(parseDesignDocument(host.text ?? ''), applyCopyEdit(original, selection.elementId, text))
    assert.equal(host.edits.length, 1)
  } finally {
    close()
  }
})

test('an outside version expires a preview even when the selected text is unchanged', async () => {
  const { host, original, suggestions, request, response, replace, close } = await fixture()
  try {
    const { requestId } = await request()
    await suggestions.preview(response(requestId))
    const outside = serializeDesignDocument(applyCopyEdit(original, 'detail-title', '外部详情标题'))
    await replace(outside)
    await assert.rejects(() => suggestions.apply(), /已过期/)
    assert.equal(host.text, outside)
    assert.equal(host.edits.length, 0)
  } finally {
    close()
  }
})

test('host conflict consumes the preview without rebasing or losing the outside change', async () => {
  const { host, original, suggestions, request, response, close } = await fixture()
  try {
    const { requestId } = await request()
    await suggestions.preview(response(requestId))
    const outside = serializeDesignDocument(applyCopyEdit(original, 'detail-title', '竞争版本'))
    host.conflictNext(outside)
    await assert.rejects(() => suggestions.apply(), /已过期/)
    await assert.rejects(() => suggestions.preview(response(requestId)), /已过期/)
    await assert.rejects(() => suggestions.undo(), /本次打开没有/)
    assert.equal(host.edits.length, 1)
    assert.equal(host.edits[0]?.refused, 'conflict')
    assert.equal(host.text, outside)
  } finally {
    close()
  }
})

test('a read-only document allows preview, but the host refuses Apply and the result is not reusable', async () => {
  const { host, source, suggestions, request, response, close } = await fixture(true)
  try {
    const { requestId } = await request()
    await suggestions.preview(response(requestId))
    await assert.rejects(() => suggestions.apply(), (error) => errorCode(error) === 'not_permitted')
    await assert.rejects(() => suggestions.preview(response(requestId)), /重新发起/)
    assert.equal(host.text, source)
    assert.equal(host.edits[0]?.refused, 'not_permitted')
  } finally {
    close()
  }
})

test('undo uses the latest buffer version and preserves unrelated manual and outside edits', async () => {
  const { host, original, api, suggestions, request, response, replace, close, version } = await fixture()
  try {
    const { requestId } = await request()
    await suggestions.preview(response(requestId))
    await suggestions.apply()
    const manual = '手改的详情标题'
    assert.equal((await commitCopyEdit(api, { baseVersion: version, elementId: 'detail-title', text: manual })).status, 'applied')
    const outside = applyCopyEdit(parseDesignDocument(host.text ?? ''), 'edit-title', '外部编辑页标题')
    await replace(serializeDesignDocument(outside))
    const latestVersion = host.version
    await suggestions.undo()
    const expected = applyCopyEdit(applyCopyEdit(original, 'detail-title', manual), 'edit-title', '外部编辑页标题')
    assert.deepEqual(parseDesignDocument(host.text ?? ''), expected)
    assert.equal(host.edits[2]?.baseVersion, latestVersion)
    await assert.rejects(() => suggestions.undo(), /本次打开没有/)
    assert.equal(host.edits.length, 3)
  } finally {
    close()
  }
})

test('undo restores only the last accepted AI edit, not the earlier one', async () => {
  const { host, original, api, suggestions, request, response, close } = await fixture()
  try {
    const first = await request()
    await suggestions.preview(response(first.requestId))
    await suggestions.apply()
    const second = await suggestions.request(decodeBuffer(await api.get()), {
      screenId: 'screen-detail', elementId: 'detail-title'
    }, '缩短详情标题')
    await suggestions.preview(JSON.stringify({ requestId: second.requestId, elementId: 'detail-title', text: 'Alpha 详情' }))
    await suggestions.apply()
    await suggestions.undo()
    assert.deepEqual(parseDesignDocument(host.text ?? ''), applyCopyEdit(original, selection.elementId, replacement))
    await assert.rejects(() => suggestions.undo(), /本次打开没有/)
    assert.equal(host.edits.length, 3)
  } finally {
    close()
  }
})

test('undo does not retarget a modified, missing or different-document element', async () => {
  const { host, original, suggestions, request, response, replace, close } = await fixture()
  try {
    const { requestId } = await request()
    await suggestions.preview(response(requestId))
    await suggestions.apply()
    const removed = threeScreenDocument()
    removed.screens[0].elements = removed.screens[0].elements.filter(({ id }) => id !== selection.elementId)
    for (const outside of [
      applyCopyEdit(original, selection.elementId, '改过同一目标'),
      removed,
      { ...applyCopyEdit(original, selection.elementId, replacement), documentId: 'other-document' }
    ]) {
      const text = serializeDesignDocument(outside)
      await replace(text)
      await assert.rejects(() => suggestions.undo(), /目标已改变或不存在/)
      assert.equal(host.edits.length, 1)
      assert.equal(host.text, text)
    }
  } finally {
    close()
  }
})

test('undo losing a host version race does not write or roll back an outside change', async () => {
  const { host, suggestions, request, response, close } = await fixture()
  try {
    const { requestId } = await request()
    await suggestions.preview(response(requestId))
    await suggestions.apply()
    const outside = serializeDesignDocument(applyCopyEdit(parseDesignDocument(host.text ?? ''), 'edit-title', '竞争标题'))
    host.conflictNext(outside)
    await assert.rejects(() => suggestions.undo(), (error) => errorCode(error) === 'conflict')
    assert.equal(host.edits.length, 2)
    assert.equal(host.edits[1]?.refused, 'conflict')
    assert.equal(host.text, outside)
  } finally {
    close()
  }
})
