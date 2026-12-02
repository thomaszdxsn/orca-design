// Run with Bun and Playwright (or PLAYWRIGHT_MODULE pointing to its installed entry).
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { mkdtemp, rm, stat } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import type { Browser, BrowserType, Locator } from 'playwright'
import { serializeDesignDocument } from '../editor/document'
import { threeScreenDocument, twoScreenDocument } from '../editor/fixture'

type Evidence = { type: 'edit' } | { type: 'cancel'; trusted: boolean }
  | { type: 'save'; suggestedName: string; data: string }
declare global {
  interface Window { evidence: Evidence[] }
}

const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT_MODULE ?? 'playwright') as { chromium: BrowserType }
const tmp = await mkdtemp(join(tmpdir(), 'odesign-m3b-browser-'))
let server: Bun.Server<undefined> | undefined
let browser: Browser | undefined
try {
  const openedBytes = serializeDesignDocument(threeScreenDocument())
  const openedPath = join(tmp, 'opened.odesign')
  const openedBuffer = threeScreenDocument()
  openedBuffer.screens[2].elements[1].text = '另有未保存的缓冲文案'
  await Bun.write(openedPath, openedBytes)
  const saved = threeScreenDocument()
  saved.screens[0].elements[2].text = '从磁盘打开 Alpha'
  const savedPath = join(tmp, 'saved.odesign')
  await Bun.write(savedPath, serializeDesignDocument(saved))
  const otherPath = join(tmp, 'other.odesign')
  await Bun.write(otherPath, serializeDesignDocument(twoScreenDocument()))
  const broken = threeScreenDocument()
  broken.screens[1].elements[2] = { id: 'detail-edit', kind: 'heading', text: '不是按钮' }
  const brokenPath = join(tmp, 'broken-target.odesign')
  await Bun.write(brokenPath, serializeDesignDocument(broken))
  const palettePath = join(import.meta.dir, '../examples/project-colors.odesign-system.json')
  const mappingPath = join(import.meta.dir, '../examples/project-buttons.odesign-components.json')
  const notesPath = join(import.meta.dir, '../examples/project-detail.odesign-handoff.json')
  const example = await Bun.file(mappingPath).json()
  const invalidMappings = [
    ['old-version', { ...example, schemaVersion: 0 }, 'schemaVersion'],
    ['not-button', { ...example, buttons: [{ ...example.buttons[0], elementId: 'list-title' }] }, 'not a button'],
    ['missing-button', { ...example, buttons: [{ ...example.buttons[0], elementId: 'missing' }] }, 'Missing mapping target'],
    ['duplicate', { ...example, buttons: [example.buttons[0], example.buttons[0]] }, 'Duplicate button mapping']
  ] as const
  const otherMappingPath = join(tmp, 'other.odesign-components.json')
  const otherMapping = { ...example, documentId: 'proto-projects', buttons: [{ ...example.buttons[0], exportName: 'OtherButton' }] }
  await Bun.write(otherMappingPath, JSON.stringify(otherMapping))

  const cliOut = join(tmp, 'cli')
  const cliArgs = [process.execPath, 'scripts/export-design.ts']
  const flags = ['--design-system', palettePath, '--component-mapping', mappingPath]
  const cli = Bun.spawnSync([...cliArgs, savedPath, cliOut, ...flags])
  assert.equal(cli.exitCode, 0, cli.stderr.toString())
  const refusedOut = join(tmp, 'refused')
  const refused = Bun.spawnSync([...cliArgs, otherPath, refusedOut, ...flags])
  assert.equal(refused.exitCode, 1)
  assert.match(refused.stderr.toString(), /does not match saved document/)
  await assert.rejects(() => stat(refusedOut), { code: 'ENOENT' })
  console.log('Bun CLI: matched export succeeds; mismatched document exits 1 without a destination')

  const notesOut = join(tmp, 'cli-notes')
  const cliWithNotes = Bun.spawnSync([...cliArgs, openedPath, notesOut, '--handoff-notes', notesPath, ...flags])
  assert.equal(cliWithNotes.exitCode, 0, cliWithNotes.stderr.toString())
  const refusedNotesOut = join(tmp, 'refused-notes')
  const refusedNotes = Bun.spawnSync([...cliArgs, savedPath, refusedNotesOut, ...flags, '--handoff-notes', notesPath])
  assert.equal(refusedNotes.exitCode, 1)
  assert.match(refusedNotes.stderr.toString(), /原始字节摘要不同/)
  await assert.rejects(() => stat(refusedNotesOut), { code: 'ENOENT' })
  console.log('Bun CLI: handoff notes compose with palette and mapping; saved-version mismatch exits 1 without a destination')

  const bundle = await Bun.build({ entrypoints: ['./editor/main.ts'], target: 'browser' })
  assert.equal(bundle.success, true, bundle.logs.join('\n'))
  const parent = `<!doctype html><script>
    window.evidence = [];
    addEventListener('message', (e) => {
      if (e.source === document.querySelector('iframe').contentWindow && e.origin === 'null') evidence.push(e.data);
    });
  </script><iframe sandbox="allow-scripts" src="/frame" style="width:100%;height:96vh;border:0"></iframe>`
  const frame = `<!doctype html><meta charset="utf-8"><script>
    const send = (message) => parent.postMessage(message, '*');
    const initial = { content: { kind: 'text', text: ${JSON.stringify(serializeDesignDocument(openedBuffer))} }, version: 1, readOnly: false };
    window.orca = {
      document: {
        session: async ({ decode }) => { decode(initial.content); return { dispose() {} }; },
        get: async () => initial,
        onDidChange: (listener) => { listener(initial); return () => {}; },
        applyEdit: async (edit) => { send({ type: 'edit', edit }); throw Error('Unexpected write'); }
      },
      files: { saveAs: async (file) => {
        if (!navigator.userActivation.isActive) throw Error('Missing save gesture');
        send({ type: 'save', ...file });
        return { status: 'saved' };
      } }
    };
    document.addEventListener('cancel', (e) => send({ type: 'cancel', trusted: e.isTrusted }), true);
  </script><script type="module" src="/editor.js"></script>`
  const consumer = `<!doctype html><meta charset="utf-8"><main></main><script type="module">
    import { mountSyntheticConsumer } from '/examples/synthetic-consumer.js';
    mountSyntheticConsumer(document.querySelector('main'), await (await fetch('/handoff.json')).json());
  </script>`
  let handoff = ''
  server = Bun.serve({
    hostname: '127.0.0.1', port: 0,
    fetch(request) {
      const { pathname } = new URL(request.url)
      switch (pathname) {
        case '/': return new Response(parent, { headers: { 'Content-Type': 'text/html' } })
        case '/frame': return new Response(frame, { headers: { 'Content-Type': 'text/html' } })
        case '/editor.js': return new Response(bundle.outputs[0], { headers: { 'Content-Type': 'text/javascript', 'Access-Control-Allow-Origin': '*' } })
        case '/consumer': return new Response(consumer, { headers: { 'Content-Type': 'text/html' } })
        case '/handoff.json': return new Response(handoff, { headers: { 'Content-Type': 'application/json' } })
        case '/examples/synthetic-consumer.js':
        case '/examples/synthetic-project/src/ProjectButton.js':
          return new Response(Bun.file(`.${pathname}`), { headers: { 'Content-Type': 'text/javascript' } })
        default: return new Response(null, { status: 404 })
      }
    }
  })
  browser = await chromium.launch({ executablePath: process.env.CHROMIUM_EXECUTABLE })
  const page = await browser.newPage()
  page.setDefaultTimeout(5000)
  const errors: string[] = []
  page.on('pageerror', (error: Error) => errors.push(error.message))
  await page.goto(server.url.href)
  const ui = page.frameLocator('iframe')
  const status = ui.locator('[data-role="mapping-status"]')
  const ref = ui.locator('[data-role="mapping-reference"]')
  const mappingError = ui.locator('[data-role="mapping-error"]')
  const exportStatus = ui.locator('[data-export="selection"]')
  const selection = ui.getByLabel('选择按钮映射')
  const disk = ui.getByLabel('选择已保存的 .odesign')
  const button = (name: string) => ui.getByRole('button', { name, exact: true })
  const visibleText = async (locator: Locator, text: string) => {
    await locator.filter({ hasText: text }).waitFor({ state: 'visible' })
  }
  const pick = async (input: Locator, file: string) => {
    try {
      const [chooser] = await Promise.all([page.waitForEvent('filechooser'), input.click({ position: { x: 12, y: 12 } })])
      await chooser.setFiles(file)
    } catch (error) {
      throw new Error(`Could not choose ${file} through ${input}`, { cause: error })
    }
  }
  const save = async (kind: '交接 JSON' | '评审 HTML', nth: number): Promise<string> => {
    await button(`另存${kind}`).click()
    await page.waitForFunction((count: number) => window.evidence.filter((event) => event.type === 'save').length === count, nth)
    const result = await page.evaluate(() => window.evidence.filter((event) => event.type === 'save').at(-1))
    assert.ok(result?.type === 'save')
    assert.equal(result.suggestedName, kind === '交接 JSON' ? 'handoff.json' : 'review.html')
    return result.data
  }

  await ui.getByRole('heading', { name: '项目列表' }).waitFor()
  assert.equal(await page.frames()[1].evaluate(() => self.origin), 'null')
  await pick(ui.getByLabel('选择项目配色'), palettePath)
  await visibleText(ui.locator('[data-role="design-system-status"]'), '已应用项目配色')
  await pick(selection, mappingPath)
  await visibleText(status, '匹配当前稿（4 个按钮）')
  await button('点选元素').click()
  await button('项目列表').click()
  await visibleText(ref, 'list-title 没有匹配')
  await button('打开 Alpha').click()
  await visibleText(ref, 'list-open-alpha → src/ProjectButton.js · ProjectButton')
  assert.equal(await button('打开 Alpha').evaluate((element) => getComputedStyle(element).backgroundColor), 'rgb(37, 99, 235)')
  await ui.getByLabel('修改意图').fill('更清楚地打开详情')
  await button('生成文案请求').click()
  const request = await ui.locator('[data-role="suggest-out"]').inputValue()
  assert.match(request, /list-open-alpha/)
  assert.doesNotMatch(request, /ProjectButton|sourcePath|exportName/)
  await button('结束点选，继续跳转').click()
  await button('打开 Alpha').click()
  await ui.getByRole('heading', { name: '项目 Alpha' }).waitFor()
  await button('返回列表').click()
  await button('点选元素').click()
  await button('打开 Alpha').click()
  for (const [name, mapping, error] of invalidMappings) {
    const file = join(tmp, `${name}.odesign-components.json`)
    await Bun.write(file, JSON.stringify(mapping))
    await pick(selection, file)
    await visibleText(mappingError, error)
    await visibleText(ref, 'src/ProjectButton.js')
  }
  await pick(disk, savedPath)
  await visibleText(exportStatus, '交接 JSON 包含按钮映射')
  const captured = await save('交接 JSON', 1)
  assert.equal(captured, await Bun.file(join(cliOut, 'handoff.json')).text())
  const html = await save('评审 HTML', 2)
  assert.equal(html, await Bun.file(join(cliOut, 'review.html')).text())
  assert.doesNotMatch(html, /ProjectButton|odesign-components/)
  handoff = captured
  if (process.env.M3_BROWSER_SCREENSHOT) await page.screenshot({ path: process.env.M3_BROWSER_SCREENSHOT })

  await pick(disk, otherPath)
  await visibleText(exportStatus, '交接 JSON 不含按钮映射')
  const omitted = JSON.parse(await save('交接 JSON', 3))
  assert.equal(omitted.document.documentId, 'proto-projects')
  assert.equal(omitted.componentMapping, undefined)
  assert.equal(omitted.designTokens.colors.primary, '#2563EB')
  await visibleText(ui.locator('[data-export="save"]'), '未包含按钮映射')

  await pick(selection, otherMappingPath)
  await visibleText(status, '与当前稿不匹配')
  assert.equal(await ref.isVisible(), false)
  await visibleText(exportStatus, '包含按钮映射 other.odesign-components.json')
  const replaced = JSON.parse(await save('交接 JSON', 4))
  assert.equal(replaced.componentMapping.matches[0].exportName, 'OtherButton')
  assert.equal(replaced.designTokens.colors.primary, '#2563EB')

  await pick(selection, mappingPath)
  await visibleText(exportStatus, '交接 JSON 不含按钮映射')
  await pick(disk, brokenPath)
  await visibleText(exportStatus, 'Mapping target is not a button: detail-edit')
  assert.equal(await button('另存交接 JSON').isDisabled(), true)
  assert.equal(await button('另存评审 HTML').isDisabled(), true)
  // Let Chromium cancel the browser chooser itself; an empty upload is not a cancel event.
  const chooserSession = await page.context().newCDPSession(page.frames()[1])
    .catch(() => page.context().newCDPSession(page))
  await chooserSession.send('Page.setInterceptFileChooserDialog', { enabled: true, cancel: true })
  await selection.click({ position: { x: 12, y: 12 } })
  await page.waitForFunction(() => window.evidence.some((event) => event.type === 'cancel' && event.trusted))
  await chooserSession.send('Page.setInterceptFileChooserDialog', { enabled: false })
  await chooserSession.detach()
  await visibleText(status, '匹配当前稿（4 个按钮）')

  await button('清除按钮映射').click()
  await visibleText(exportStatus, '已就绪：broken-target.odesign，配色')
  const cleared = JSON.parse(await save('交接 JSON', 5))
  assert.equal(cleared.componentMapping, undefined)
  assert.equal(cleared.designTokens.colors.primary, '#2563EB')
  assert.equal(await Bun.file(openedPath).text(), openedBytes)
  assert.equal(await page.evaluate(() => window.evidence.some((event) => event.type === 'edit')), false)
  assert.deepEqual(errors, [])
  console.log('Opaque Chrome frame: real chooser selections/cancel, picked references, mismatch/replacement, refresh/clear, palette and no document writes')

  const noteSelection = ui.getByLabel('选择交接说明（可选）')
  const notesFixture = await Bun.file(notesPath).json()
  const rawNotes = await Bun.file(notesPath).text()
  const sha256 = (text: string) => new Bun.CryptoHasher('sha256').update(text).digest('hex')
  const draftCopy = ui.getByLabel('文案', { exact: true })
  await draftCopy.fill('尚未写入缓冲的草稿')
  await pick(selection, mappingPath)
  await visibleText(exportStatus, 'Mapping target is not a button: detail-edit')
  await pick(noteSelection, notesPath)
  await pick(disk, openedPath)
  await visibleText(exportStatus, '交接 JSON 包含交接说明')
  const notesJson = await save('交接 JSON', 6)
  assert.equal(notesJson, await Bun.file(join(notesOut, 'handoff.json')).text())
  const notesPayload = JSON.parse(notesJson)
  assert.equal(notesPayload.source.sha256, sha256(openedBytes))
  assert.equal(notesPayload.handoffNotes.source.sha256, sha256(rawNotes))
  assert.deepEqual(notesPayload.notProvided, [])
  assert.equal(notesPayload.document.screens[2].elements[1].text, '修改项目名称后返回详情。')
  assert.deepEqual(notesPayload.requirements, notesFixture.screens[0].requirements.map((text: string) => ({ screenId: 'screen-detail', text })))
  assert.deepEqual(notesPayload.interactionStates, notesFixture.screens[0].interactionStates.map((text: string) => ({ screenId: 'screen-detail', text })))
  const notesHtml = await save('评审 HTML', 7)
  assert.equal(notesHtml, await Bun.file(join(notesOut, 'review.html')).text())
  assert.doesNotMatch(notesHtml, /交接说明|恢复用户离开列表|读取失败|ProjectButton/)
  if (process.env.HANDOFF_BROWSER_SCREENSHOT) {
    await button('另存交接 JSON').scrollIntoViewIfNeeded()
    await page.screenshot({ path: process.env.HANDOFF_BROWSER_SCREENSHOT })
  }

  await pick(disk, savedPath)
  await visibleText(exportStatus, '原始字节摘要不同')
  assert.equal(await button('另存交接 JSON').isDisabled(), true)
  assert.equal(await button('另存评审 HTML').isDisabled(), true)
  await pick(disk, openedPath)
  await visibleText(exportStatus, '交接 JSON 包含交接说明')
  for (const [name, input, error] of [
    ['wrong-schema', { ...notesFixture, schemaVersion: 2 }, 'schemaVersion 必须为 1'],
    ['bad-screen', { ...notesFixture, screens: [{ ...notesFixture.screens[0], screenId: 'detail-title' }] }, '画板不存在：detail-title']
  ] as const) {
    const invalid = join(tmp, `${name}.odesign-handoff.json`)
    await Bun.write(invalid, JSON.stringify(input))
    await pick(noteSelection, invalid)
    await visibleText(exportStatus, error)
    assert.equal(await button('另存交接 JSON').isDisabled(), true)
    assert.equal(await button('另存评审 HTML').isDisabled(), true)
  }
  assert.equal(await page.evaluate(() => window.evidence.filter((event) => event.type === 'save').length), 7)
  await button('清除交接说明').click()
  await visibleText(exportStatus, '交接 JSON 包含按钮映射')
  const clearedNotes = JSON.parse(await save('交接 JSON', 8))
  const { handoffNotes, requirements, interactionStates, ...withoutNotes } = notesPayload
  assert.deepEqual(clearedNotes, { ...withoutNotes, notProvided: ['interactionStates', 'requirements'] })
  assert.equal(await save('评审 HTML', 9), notesHtml)
  await pick(noteSelection, notesPath)
  await visibleText(exportStatus, '交接 JSON 包含交接说明')
  assert.equal(await save('交接 JSON', 10), notesJson)
  assert.equal(await draftCopy.inputValue(), '尚未写入缓冲的草稿')
  await button('结束点选，继续跳转').click()
  await button('打开 Alpha').click()
  await button('编辑项目').click()
  await ui.getByText('另有未保存的缓冲文案', { exact: true }).waitFor()
  assert.equal(await Bun.file(notesPath).text(), rawNotes)
  assert.equal(await Bun.file(openedPath).text(), openedBytes)
  assert.equal(await Bun.file(savedPath).text(), serializeDesignDocument(saved))
  assert.equal(await page.evaluate(() => window.evidence.some((event) => event.type === 'edit')), false)
  assert.deepEqual(errors, [])
  console.log('Opaque Chrome frame: handoff notes chooser and gesture save match CLI byte-for-byte; wrong saved bytes, schema and target block both saves; clear/reselect keep palette, mapping and draft intact')

  const offline = await browser.newPage({ offline: true })
  await offline.goto(pathToFileURL(join(cliOut, 'review.html')).href)
  await offline.getByRole('link', { name: '从磁盘打开 Alpha' }).click()
  await offline.getByRole('link', { name: '编辑项目' }).click()
  await offline.getByRole('heading', { name: '编辑 Alpha' }).waitFor()
  await offline.getByRole('link', { name: '返回详情' }).click()
  await offline.getByRole('link', { name: '返回列表' }).click()
  await offline.getByRole('heading', { name: '项目列表' }).waitFor()
  const independent = await browser.newPage()
  await independent.goto(new URL('/consumer', server.url).href)
  await independent.getByRole('button', { name: '从磁盘打开 Alpha' }).click()
  await independent.getByRole('button', { name: '编辑项目' }).click()
  await independent.getByRole('heading', { name: '编辑 Alpha' }).waitFor()
  await independent.getByRole('button', { name: '返回详情' }).click()
  await independent.getByRole('button', { name: '返回列表' }).click()
  await independent.getByRole('heading', { name: '项目列表' }).waitFor()
  console.log('Offline HTML and independent synthetic consumer: list → detail → edit → detail → list')
} finally {
  await browser?.close()
  server?.stop(true)
  await rm(tmp, { recursive: true, force: true })
}
