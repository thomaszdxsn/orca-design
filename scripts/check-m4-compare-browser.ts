// Run with Bun and Playwright (or PLAYWRIGHT_MODULE pointing to its installed entry).
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { createRequire } from 'node:module'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Browser, BrowserType, Locator } from 'playwright'
import { serializeDesignDocument } from '../editor/document'
import { threeScreenDocument, twoScreenDocument } from '../editor/fixture'

type Evidence =
  | { type: 'edit' }
  | { type: 'cancel'; trusted: boolean; field: string | null }
  | { type: 'save'; active: boolean; status: 'saved' | 'cancelled'; options: { suggestedName: string; mimeType: string; data: string } }
  | { type: 'held-read'; name: string }
declare global {
  interface Window { evidence: Evidence[] }
}

const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT_MODULE ?? 'playwright') as { chromium: BrowserType }
const tmp = await mkdtemp(join(tmpdir(), 'odesign-m4a-browser-'))
let server: Bun.Server<undefined> | undefined
let browser: Browser | undefined
try {
  const baselineBytes = serializeDesignDocument(threeScreenDocument())
  const openedPath = join(tmp, 'opened.odesign')
  await Bun.write(openedPath, baselineBytes)
  const dirty = threeScreenDocument()
  dirty.screens[0].elements[1].text = '只在打开的缓冲中'
  const dirtyBytes = serializeDesignDocument(dirty)
  const baselinePath = join(tmp, 'baseline.odesign')
  await Bun.write(baselinePath, baselineBytes)
  const changed = threeScreenDocument()
  changed.screens[0].elements[2].text = '查看 Alpha'
  const changedPath = join(tmp, 'changed.odesign')
  const changedBytes = `\n${serializeDesignDocument(changed)}`
  await Bun.write(changedPath, changedBytes)
  const otherPath = join(tmp, 'other.odesign')
  await Bun.write(otherPath, serializeDesignDocument(twoScreenDocument()))
  const badPath = join(tmp, 'bad.odesign')
  await Bun.write(badPath, '{')
  const oldSource = join(tmp, 'held.odesign')
  const oldFeedback = join(tmp, 'held.odesign-feedback.json')
  await Bun.write(oldSource, baselineBytes)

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
    const initial = { content: { kind: 'text', text: ${JSON.stringify(dirtyBytes)} }, version: 7, readOnly: false };
    let saveCount = 0;
    const nativeRead = File.prototype.arrayBuffer;
    const releases = new Map();
    // Delay only the two race fixtures at the File API boundary.
    window.releaseRead = (name) => releases.get(name)();
    File.prototype.arrayBuffer = async function() {
      const bytes = await nativeRead.call(this);
      if (this.name.startsWith('held.')) {
        const { promise, resolve } = Promise.withResolvers();
        releases.set(this.name, resolve);
        send({ type: 'held-read', name: this.name });
        await promise;
      }
      return bytes;
    };
    window.orca = {
      document: {
        session: async ({ decode }) => { decode(initial.content); return { dispose() {} }; },
        get: async () => initial,
        onDidChange: (listener) => { listener(initial); return () => {}; },
        applyEdit: async (edit) => { send({ type: 'edit', edit }); throw Error('Unexpected write'); }
      },
      files: {
        saveAs: async (options) => {
          const status = ++saveCount === 1 ? 'cancelled' : 'saved';
          send({ type: 'save', active: navigator.userActivation.isActive, status, options });
          return { status };
        }
      }
    };
    document.addEventListener('cancel', (e) => send({
      type: 'cancel', trusted: e.isTrusted, field: e.target.getAttribute('data-feedback')
    }), true);
  </script><script type="module" src="/editor.js"></script>`
  server = Bun.serve({
    hostname: '127.0.0.1', port: 0,
    fetch(request) {
      const { pathname } = new URL(request.url)
      switch (pathname) {
        case '/': return new Response(parent, { headers: { 'Content-Type': 'text/html' } })
        case '/frame': return new Response(frame, { headers: { 'Content-Type': 'text/html' } })
        case '/editor.js': return new Response(bundle.outputs[0], { headers: { 'Content-Type': 'text/javascript', 'Access-Control-Allow-Origin': '*' } })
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
  const status = ui.locator('[data-role="compare-status"]')
  const report = ui.locator('[data-role="compare-report"]')
  const baseline = ui.getByLabel('基准稿')
  const compare = ui.getByLabel('对比稿')
  const button = (name: string) => ui.getByRole('button', { name, exact: true })
  const visibleText = async (locator: Locator, text: string) => {
    await locator.filter({ hasText: text }).waitFor({ state: 'visible' })
  }
  const pick = async (input: Locator, file: string) => {
    try {
      const [chooser] = await Promise.all([
        page.waitForEvent('filechooser'),
        input.press('Space', { timeout: 3000 })
      ])
      await chooser.setFiles(file)
    } catch (error) {
      throw new Error(`Could not choose ${file} through ${input}`, { cause: error })
    }
  }

  await ui.getByRole('heading', { name: '项目列表' }).waitFor()
  assert.equal(await page.frames()[1].evaluate(() => self.origin), 'null')
  await ui.getByRole('heading', { name: '比较已保存版本' }).waitFor()

  await pick(baseline, baselinePath)
  await pick(compare, changedPath)
  await visibleText(status, '同一设计 proto-projects-edit：1 处变化')
  await visibleText(report.locator('li'), '打开 Alpha → 查看 Alpha')

  await pick(compare, badPath)
  await visibleText(status, '无法载入对比稿')
  assert.equal(await report.isHidden(), true)

  await pick(compare, changedPath)
  await visibleText(status, '1 处变化')
  async function cancelPicker(input: Locator, field: string | null) {
    const chooserSession = await page.context().newCDPSession(page.frames()[1])
      .catch(() => page.context().newCDPSession(page))
    await chooserSession.send('Page.setInterceptFileChooserDialog', { enabled: true, cancel: true })
    await input.press('Space')
    await page.waitForFunction((field) => window.evidence.some(
      (event) => event.type === 'cancel' && event.trusted && event.field === field
    ), field)
    await chooserSession.send('Page.setInterceptFileChooserDialog', { enabled: false })
    await chooserSession.detach()
  }
  await cancelPicker(baseline, null)
  await visibleText(status, '1 处变化')
  await visibleText(report.locator('li'), '打开 Alpha → 查看 Alpha')

  await pick(compare, otherPath)
  await visibleText(status, '不是同一设计')
  assert.equal(await report.isHidden(), true)

  await pick(compare, baselinePath)
  await visibleText(status, '无差异')
  assert.equal(await report.isHidden(), true)

  await pick(compare, changedPath)
  await pick(compare, otherPath)
  await visibleText(status, '不是同一设计')

  await button('清除比较').click()
  await visibleText(status, '已清除比较')
  assert.equal(await report.isHidden(), true)

  await button('点选元素').click()
  await button('打开 Alpha').click()
  await ui.getByRole('heading', { name: '项目列表' }).waitFor()
  await button('结束点选，继续跳转').click()
  await button('打开 Alpha').click()
  await ui.getByRole('heading', { name: '项目 Alpha' }).waitFor()
  await visibleText(ui.locator('[data-export="selection"]'), '尚未选择文件')
  await visibleText(ui.locator('[data-role="mapping-status"]'), '未选择按钮映射')
  await visibleText(ui.locator('[data-role="design-system-status"]'), '未选择项目配色')
  await ui.getByRole('heading', { name: '从简报生成新原型' }).waitFor()
  await ui.getByRole('heading', { name: '建议修改选中文案' }).waitFor()

  console.log('M4-A: opaque Chrome frame, compare, bad files, picker cancel, replace and clear, element picking and navigation')

  await pick(baseline, baselinePath)
  await pick(compare, changedPath)
  await visibleText(report.locator('li'), '打开 Alpha → 查看 Alpha')
  const feedback = (field: string) => ui.locator(`[data-feedback="${field}"]`)
  const source = ui.getByLabel('反馈所用的已保存稿')
  const load = ui.getByLabel('读取已有反馈')
  const target = ui.getByLabel('反馈目标')
  const comment = ui.getByLabel('反馈意见')
  const save = button('另存评审反馈 JSON')
  const result = feedback('result')
  const output = join(tmp, 'review.odesign-feedback.json')
  const opinion = '<b>只显示为文字</b>：核对 Alpha\n**第二行**'
  await ui.getByRole('heading', { name: '评审反馈' }).waitFor()
  assert.equal(await save.isDisabled(), true)
  await pick(source, changedPath)
  await visibleText(feedback('source-status'), '已校验：changed.odesign')
  assert.equal(await target.locator('optgroup[label="项目列表"] option[value="list-open-alpha"]').textContent(), '查看 Alpha [list-open-alpha]')
  await target.selectOption('list-open-alpha')
  await comment.fill(opinion)

  await save.click()
  await visibleText(feedback('save-status'), '已取消另存评审反馈')
  assert.equal(await Bun.file(output).exists(), false)
  assert.equal(await comment.inputValue(), opinion)
  await save.click()
  await visibleText(feedback('save-status'), '已另存评审反馈')
  await page.waitForFunction(() => window.evidence.filter((event) => event.type === 'save').length === 2)
  const saves = await page.evaluate(() => window.evidence.filter((event) => event.type === 'save'))
  assert.deepEqual(saves.map(({ status, active }) => [status, active]), [['cancelled', true], ['saved', true]])
  const payload = {
    schemaVersion: 1,
    sha256: createHash('sha256').update(changedBytes).digest('hex'),
    documentId: 'proto-projects-edit',
    screenId: 'screen-list',
    elementId: 'list-open-alpha',
    comment: opinion
  }
  for (const { options } of saves) {
    assert.equal(options.suggestedName, 'review.odesign-feedback.json')
    assert.equal(options.mimeType, 'application/json')
    assert.deepEqual(JSON.parse(options.data), payload)
  }
  await Bun.write(output, saves[1].options.data) // Simulated host writes only the confirmed output.
  await pick(load, output)
  await visibleText(feedback('load-status'), '已匹配所选设计版本及目标')
  await visibleText(feedback('screen'), '项目列表 [screen-list]')
  await visibleText(feedback('element'), '查看 Alpha [list-open-alpha]')
  assert.equal(await feedback('opinion').textContent(), opinion)
  assert.equal(await feedback('opinion').locator('b').count(), 0)
  if (process.env.M4_BROWSER_SCREENSHOT) await result.scrollIntoViewIfNeeded()
  if (process.env.M4_BROWSER_SCREENSHOT) await page.screenshot({ path: process.env.M4_BROWSER_SCREENSHOT })

  await cancelPicker(source, 'source')
  await cancelPicker(load, 'load')
  assert.equal(await result.isVisible(), true)
  assert.equal(await target.inputValue(), 'list-open-alpha')
  assert.equal(await comment.inputValue(), opinion)

  const badFeedback = join(tmp, 'invalid.odesign-feedback.json')
  await Bun.write(badFeedback, '{')
  await pick(load, badFeedback)
  await visibleText(feedback('load-status'), '不是有效的 UTF-8 JSON')
  assert.equal(await result.isHidden(), true)
  await Bun.write(badFeedback, JSON.stringify({ ...payload, screenId: 'screen-detail' }))
  await pick(load, badFeedback)
  await visibleText(feedback('load-status'), '画板与元素不匹配')
  assert.equal(await result.isHidden(), true)

  await Bun.write(oldFeedback, saves[1].options.data)
  await pick(load, oldFeedback)
  async function waitForHeldRead(name: string) {
    await page.waitForFunction((name) => window.evidence.some((event) => event.type === 'held-read' && event.name === name), name)
  }
  async function releaseRead(name: string) {
    await page.frames()[1].evaluate(async (name) => {
      const fixture = self as unknown as { releaseRead(name: string): void }
      fixture.releaseRead(name)
      await new Promise(requestAnimationFrame)
    }, name)
  }
  await waitForHeldRead('held.odesign-feedback.json')
  await pick(source, baselinePath)
  await visibleText(feedback('source-status'), '已校验：baseline.odesign')
  await pick(load, output)
  await visibleText(feedback('load-status'), '设计版本不符')
  await releaseRead('held.odesign-feedback.json')
  assert.equal(await result.isHidden(), true)
  await visibleText(feedback('load-status'), '设计版本不符')

  await pick(source, oldSource)
  await waitForHeldRead('held.odesign')
  await pick(source, changedPath)
  await visibleText(feedback('source-status'), '已校验：changed.odesign')
  await releaseRead('held.odesign')
  await pick(load, output)
  await visibleText(feedback('load-status'), '已匹配所选设计版本及目标')
  await pick(source, badPath)
  await visibleText(feedback('source-status'), '无法载入已保存稿')
  assert.equal(await result.isHidden(), true)
  assert.equal(await load.isDisabled(), true)
  assert.equal(await save.isDisabled(), true)
  await visibleText(report.locator('li'), '打开 Alpha → 查看 Alpha')

  assert.equal(await Bun.file(openedPath).text(), baselineBytes)
  assert.equal(await Bun.file(baselinePath).text(), baselineBytes)
  assert.equal(await Bun.file(changedPath).text(), changedBytes)
  assert.deepEqual(await page.frames()[1].evaluate(() => {
    const host = self as unknown as { orca: { document: { get(): Promise<unknown> } } }
    return host.orca.document.get()
  }), { content: { kind: 'text', text: dirtyBytes }, version: 7, readOnly: false })
  assert.equal(await page.evaluate(() => window.evidence.some((event) => event.type === 'edit')), false)
  assert.deepEqual(errors, [])
  console.log(`M4-B: Chromium ${browser.version()}, opaque frame, native file chooser/cancel, 2 activated SaveAs calls (cancelled/saved), exact-byte SHA-256 round trip, literal text, invalid/stale rejection, unchanged dirty buffer and disk inputs, zero applyEdit`)
} finally {
  await browser?.close()
  server?.stop(true)
  await rm(tmp, { recursive: true, force: true })
}
