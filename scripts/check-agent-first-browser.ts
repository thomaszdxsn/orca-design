// Run with Bun and Playwright (or PLAYWRIGHT_MODULE / CHROMIUM_EXECUTABLE pointing to local installs).
// NOTE: Host document persistence (applyEdit / Save / reopen) and SaveAs dialogs are simulated in this
// isolated Chromium harness; real Orca desktop loading, native Save, and foreground UI require separate approval.
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { createRequire } from 'node:module'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import type { Browser, BrowserType, Locator } from 'playwright'
import { parseDesignDocument, serializeDesignDocument } from '../editor/document'
import { threeScreenDocument, twoScreenDocument } from '../editor/fixture'

type Evidence =
  | { type: 'edit'; baseVersion: number; text: string }
  | { type: 'save'; suggestedName: string; data: string }
  | { type: 'cancel'; trusted: boolean }
declare global {
  interface Window {
    evidence: Evidence[]
  }
}

const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT_MODULE ?? 'playwright') as { chromium: BrowserType }
const tmp = await mkdtemp(join(tmpdir(), 'odesign-agent-first-browser-'))
let server: Bun.Server<undefined> | undefined
let browser: Browser | undefined

async function assertSideBySideColumns(container: Locator) {
  const left = container.locator('[data-column="left"]')
  const right = container.locator('[data-column="right"]')
  await left.waitFor({ state: 'visible' })
  await right.waitFor({ state: 'visible' })
  const leftBox = await left.boundingBox()
  const rightBox = await right.boundingBox()
  assert.ok(leftBox && rightBox, 'expected visible bounding boxes for both columns')
  assert.ok(leftBox.width > 100 && rightBox.width > 100, `expected readable column widths, got ${leftBox.width}, ${rightBox.width}`)
  assert.ok(leftBox.x < rightBox.x, `expected left column x (${leftBox.x}) < right column x (${rightBox.x})`)
  assert.ok(leftBox.x + leftBox.width <= rightBox.x + 2, `expected non-overlapping columns: left right-edge ${leftBox.x + leftBox.width} <= right x ${rightBox.x}`)
  assert.ok(Math.abs(leftBox.y - rightBox.y) < 20, `expected columns aligned horizontally: left y ${leftBox.y}, right y ${rightBox.y}`)
  return { leftBox, rightBox }
}

try {
  // 1. Round 1 (synthetic): create a 3-screen .odesign via workspace CLI `bun scripts/odesign.ts create`.
  const syntheticRound1 = threeScreenDocument()
  const designPath = join(tmp, 'projects.odesign')
  const round1Input = join(tmp, 'round1-input.json')
  await Bun.write(round1Input, serializeDesignDocument(syntheticRound1))
  const createProc = Bun.spawnSync([
    process.execPath,
    'scripts/odesign.ts',
    'create',
    designPath,
    '--input',
    round1Input,
    '--json'
  ])
  assert.equal(createProc.exitCode, 0, createProc.stderr.toString())
  const createdInfo = JSON.parse(createProc.stdout.toString()) as { path: string; sha256: string; documentId: string }
  const initialDiskBytes = await Bun.file(designPath).text()
  assert.equal(createdInfo.sha256, createHash('sha256').update(initialDiskBytes).digest('hex'))

  // 2. Round 2 (synthetic): create a two-column detail candidate via workspace CLI without modifying source.
  const candidatePath = join(tmp, 'detail-two-column.odesign-candidate.json')
  const candProc = Bun.spawnSync([
    process.execPath,
    'scripts/odesign.ts',
    'candidate',
    designPath,
    candidatePath,
    '--screen',
    'screen-detail',
    '--layout',
    'two-column',
    '--left',
    'detail-title,detail-body',
    '--right',
    'detail-edit,detail-back',
    '--summary',
    '详情页改为左右双栏，其他画板与跳转不变',
    '--json'
  ])
  assert.equal(candProc.exitCode, 0, candProc.stderr.toString())
  assert.equal(await Bun.file(designPath).text(), initialDiskBytes, 'source .odesign must remain untouched')

  // Prepare negative candidate fixtures.
  const otherDesignPath = join(tmp, 'other.odesign')
  await Bun.write(otherDesignPath, serializeDesignDocument(twoScreenDocument()))
  const wrongDocCandidatePath = join(tmp, 'wrong-doc.odesign-candidate.json')
  const wrongDocProc = Bun.spawnSync([
    process.execPath,
    'scripts/odesign.ts',
    'candidate',
    otherDesignPath,
    wrongDocCandidatePath,
    '--screen',
    'screen-detail',
    '--layout',
    'two-column',
    '--left',
    'detail-title,detail-body',
    '--right',
    'detail-back'
  ])
  assert.equal(wrongDocProc.exitCode, 0, wrongDocProc.stderr.toString())

  const validCandidateObj = await Bun.file(candidatePath).json() as Record<string, unknown>
  const missingScreenPath = join(tmp, 'missing-screen.odesign-candidate.json')
  await Bun.write(
    missingScreenPath,
    JSON.stringify({
      ...validCandidateObj,
      targetScreenId: 'screen-missing',
      screen: { ...(validCandidateObj.screen as Record<string, unknown>), id: 'screen-missing' }
    })
  )
  const badCandidatePath = join(tmp, 'corrupt.odesign-candidate.json')
  await Bun.write(badCandidatePath, '{"schemaVersion":1,"script":"alert(1)"}')
  const staleCandidatePath = join(tmp, 'stale.odesign-candidate.json')
  await Bun.write(
    staleCandidatePath,
    JSON.stringify({
      ...validCandidateObj,
      baseSha256: '0'.repeat(64)
    })
  )

  console.log('Workspace CLI: Round 1 create & Round 2 candidate succeeded without touching source .odesign')

  // Build actual editor bundle and serve inside an opaque sandbox="allow-scripts" iframe.
  const bundle = await Bun.build({ entrypoints: ['./editor/main.ts'], target: 'browser' })
  assert.equal(bundle.success, true, bundle.logs.join('\n'))

  let hostText = initialDiskBytes
  let hostVersion = 1
  let hostReadOnly = false
  let hostFailCode: string | null = null

  const parentHtml = `<!doctype html><script>
    window.evidence = [];
    addEventListener('message', (e) => {
      if (e.source === document.querySelector('iframe').contentWindow && e.origin === 'null') {
        evidence.push(e.data);
      }
    });
  </script><iframe sandbox="allow-scripts" src="/frame" style="width:100%;height:96vh;border:0"></iframe>`

  function makeFrameHtml() {
    return `<!doctype html><meta charset="utf-8"><script>
      const send = (message) => parent.postMessage(message, '*');
      let state = {
        content: { kind: 'text', text: ${JSON.stringify(hostText)} },
        version: ${hostVersion},
        readOnly: ${JSON.stringify(hostReadOnly)}
      };
      let failCode = ${JSON.stringify(hostFailCode)};
      const listeners = new Set();
      window.__simHost = {
        pushExternal(text) {
          state = { content: { kind: 'text', text }, version: state.version + 1, readOnly: state.readOnly };
          for (const listener of listeners) listener(state);
        },
        setReadOnly(ro) {
          state = { ...state, readOnly: ro };
          for (const listener of listeners) listener(state);
        },
        setFailCode(code) { failCode = code; },
        getState() { return state; }
      };
      window.orca = {
        document: {
          session: async ({ decode }) => { decode(state.content); return { dispose() {} }; },
          get: async () => state,
          onDidChange: (listener) => {
            listeners.add(listener);
            listener(state);
            return () => listeners.delete(listener);
          },
          applyEdit: async (edit) => {
            if (state.readOnly) {
              const err = new Error('read only'); err.code = 'not_permitted'; throw err;
            }
            if (failCode) {
              const err = new Error(failCode); err.code = failCode; throw err;
            }
            if (edit.baseVersion !== state.version) {
              const err = new Error('conflict'); err.code = 'conflict'; throw err;
            }
            state = { ...state, content: edit.content };
            send({ type: 'edit', baseVersion: edit.baseVersion, text: edit.content.text });
            return null;
          }
        },
        files: {
          saveAs: async (file) => {
            if (!navigator.userActivation.isActive) throw new Error('Missing save gesture');
            send({ type: 'save', suggestedName: file.suggestedName, data: file.data });
            return { status: 'saved' };
          }
        }
      };
      document.addEventListener('cancel', (e) => send({ type: 'cancel', trusted: e.isTrusted }), true);
    </script><script type="module" src="/editor.js"></script>`
  }

  server = Bun.serve({
    hostname: '127.0.0.1',
    port: 0,
    fetch(request) {
      const { pathname } = new URL(request.url)
      switch (pathname) {
        case '/':
          return new Response(parentHtml, { headers: { 'Content-Type': 'text/html' } })
        case '/frame':
          return new Response(makeFrameHtml(), { headers: { 'Content-Type': 'text/html' } })
        case '/editor.js':
          return new Response(bundle.outputs[0], {
            headers: { 'Content-Type': 'text/javascript', 'Access-Control-Allow-Origin': '*' }
          })
        default:
          return new Response(null, { status: 404 })
      }
    }
  })

  browser = await chromium.launch({ executablePath: process.env.CHROMIUM_EXECUTABLE })
  const page = await browser.newPage({ viewport: { width: 1280, height: 960 } })
  page.setDefaultTimeout(5000)
  const pageErrors: string[] = []
  page.on('pageerror', (error: Error) => pageErrors.push(error.message))

  const pick = async (input: Locator, file: string) => {
    const [chooser] = await Promise.all([page.waitForEvent('filechooser'), input.click({ position: { x: 12, y: 12 } })])
    await chooser.setFiles(file)
  }
  const visibleText = async (locator: Locator, text: string) => {
    await locator.filter({ hasText: text }).waitFor({ state: 'visible' })
  }

  await page.goto(server.url.href)
  const ui = page.frameLocator('iframe')
  const stage = ui.locator('[data-role="stage"]')
  const candPane = ui.locator('[data-role="candidate-pane"]')
  const candFile = ui.getByLabel('选择候选文件')
  const candStatus = ui.locator('[data-candidate="status"]')
  const candStage = ui.locator('[data-candidate="stage"]')
  const candCancel = ui.locator('[data-candidate="cancel"]')
  const candApply = ui.locator('[data-candidate="apply"]')

  // Verify opaque origin.
  assert.equal(await page.frames()[1].evaluate(() => self.origin), 'null')

  // 3. Verify 3-screen clickable round trip in main stage (single-column initial doc).
  await stage.getByRole('heading', { name: '项目列表' }).waitFor()
  await stage.getByRole('button', { name: '打开 Alpha' }).click()
  await stage.getByRole('heading', { name: '项目 Alpha' }).waitFor()
  assert.equal(await stage.locator('[data-column]').count(), 0, 'initial detail screen is single-column')
  await stage.getByRole('button', { name: '编辑项目' }).click()
  await stage.getByRole('heading', { name: '编辑 Alpha' }).waitFor()
  await stage.getByRole('button', { name: '返回详情' }).click()
  await stage.getByRole('heading', { name: '项目 Alpha' }).waitFor()
  await stage.getByRole('button', { name: '返回列表' }).click()
  await stage.getByRole('heading', { name: '项目列表' }).waitFor()
  assert.equal(await page.evaluate(() => window.evidence.filter((e) => e.type === 'edit').length), 0)
  console.log('Opaque Chrome frame: Round 1 three-screen clickable round trip passed with zero writes')

  // 4. Select valid two-column candidate -> verify real side-by-side preview + clickable navigation + NO IDs/hashes/JSON in UI.
  await pick(candFile, candidatePath)
  await visibleText(candStatus, '候选已就绪')
  const previewRects = await assertSideBySideColumns(candStage)
  const paneText = await candPane.innerText()
  assert.doesNotMatch(paneText, /proto-projects-edit|screen-detail|detail-title|baseSha256|schemaVersion|[a-f0-9]{32}/, 'candidate UI must not expose IDs, hashes, or JSON protocol')
  // Interactive click inside candidate preview: detail -> edit -> detail -> list -> back to target.
  await candStage.getByRole('button', { name: '编辑项目' }).click()
  await candStage.getByRole('heading', { name: '编辑 Alpha' }).waitFor()
  await candStage.getByRole('button', { name: '返回详情' }).click()
  await assertSideBySideColumns(candStage)
  await candStage.getByRole('button', { name: '返回列表' }).click()
  await candStage.getByRole('heading', { name: '项目列表' }).waitFor()
  await ui.locator('[data-candidate="back-target"]').click()
  await assertSideBySideColumns(candStage)

  // Native file picker cancel keeps preview and produces zero writes.
  const chooserSession = await page.context().newCDPSession(page.frames()[1]).catch(() => page.context().newCDPSession(page))
  await chooserSession.send('Page.setInterceptFileChooserDialog', { enabled: true, cancel: true })
  await candFile.click({ position: { x: 12, y: 12 } })
  await page.waitForFunction(() => window.evidence.some((e) => e.type === 'cancel' && e.trusted))
  await chooserSession.send('Page.setInterceptFileChooserDialog', { enabled: false })
  await chooserSession.detach()
  await assertSideBySideColumns(candStage)

  // Click cancel button -> clears preview, zero writes!
  await candCancel.click()
  await visibleText(candStatus, '已取消候选预览')
  assert.equal(await ui.locator('[data-candidate="preview"]').isHidden(), true)
  assert.equal(await page.evaluate(() => window.evidence.filter((e) => e.type === 'edit').length), 0)
  console.log(`Opaque Chrome frame: candidate preview rendered real two-column layout (left=${Math.round(previewRects.leftBox.width)}px@${Math.round(previewRects.leftBox.x)}, right=${Math.round(previewRects.rightBox.width)}px@${Math.round(previewRects.rightBox.x)}) and cancel produced zero writes`)

  // 5. Negative rejections: wrong document, missing screen, corrupt file, stale hash, host refusal.
  await pick(candFile, wrongDocCandidatePath)
  await visibleText(candStatus, '不属于当前打开的设计稿')
  assert.equal(await candApply.isDisabled(), true)

  await pick(candFile, missingScreenPath)
  await visibleText(candStatus, '不存在')
  assert.equal(await candApply.isDisabled(), true)

  await pick(candFile, badCandidatePath)
  await visibleText(candStatus, '不受支持')
  assert.equal(await candApply.isDisabled(), true)

  await pick(candFile, staleCandidatePath)
  await visibleText(candStatus, '不是生成此候选时的版本')
  assert.equal(await candApply.isDisabled(), true)

  // Host refusal (`not_permitted`) during apply must not modify document.
  await pick(candFile, candidatePath)
  await visibleText(candStatus, '候选已就绪')
  await page.frames()[1].evaluate(() => {
    const host = self as unknown as { __simHost: { setFailCode(code: string | null): void } }
    host.__simHost.setFailCode('not_permitted')
  })
  await candApply.click()
  await visibleText(candStatus, '宿主拒绝写入')
  assert.equal(await page.evaluate(() => window.evidence.filter((e) => e.type === 'edit').length), 0)
  await page.frames()[1].evaluate(() => {
    const host = self as unknown as { __simHost: { setFailCode(code: string | null): void } }
    host.__simHost.setFailCode(null)
  })

  // Same-version dirty buffer (manual copy edit) invalidates active preview and blocks old candidate.
  await pick(candFile, candidatePath)
  await visibleText(candStatus, '候选已就绪')
  const copyInput = ui.getByLabel('文案', { exact: true })
  await copyInput.fill('项目列表（缓冲未保存改动）')
  await ui.getByRole('button', { name: '写入缓冲' }).click()
  await visibleText(candStatus, '已失效')
  await pick(candFile, candidatePath)
  await visibleText(candStatus, '不是生成此候选时的版本')
  assert.equal(await candApply.isDisabled(), true)
  const dirtyBufferEdits = await page.evaluate(() => window.evidence.filter((e) => e.type === 'edit').length)
  assert.equal(dirtyBufferEdits, 1, 'only the manual copy edit should have written to the buffer, never the stale candidate')

  // Stale external version bump invalidates active preview and blocks apply.
  const modifiedExternally = threeScreenDocument()
  modifiedExternally.screens[0].elements[0].text = '项目列表（外部已更新）'
  await page.frames()[1].evaluate((nextText) => {
    const host = self as unknown as { __simHost: { pushExternal(text: string): void } }
    host.__simHost.pushExternal(nextText)
  }, serializeDesignDocument(modifiedExternally))
  await pick(candFile, candidatePath)
  await visibleText(candStatus, '不是生成此候选时的版本')
  assert.equal(await candApply.isDisabled(), true)
  assert.equal(await page.evaluate(() => window.evidence.filter((e) => e.type === 'edit').length), 1)
  console.log('Opaque Chrome frame: wrong doc, missing screen, corrupt file, same-version dirty buffer, external stale version, and host refusal all rejected with zero candidate writes')

  // 6. Clean reload on original version -> preview -> confirm apply -> verify main stage is two-column!
  hostText = initialDiskBytes
  hostVersion = 1
  await page.goto(server.url.href)
  await stage.getByRole('heading', { name: '项目列表' }).waitFor()
  await pick(candFile, candidatePath)
  await visibleText(candStatus, '候选已就绪')
  await candApply.click()
  await visibleText(candStatus, '已将「项目详情」候选应用到编辑缓冲')
  const appliedRects = await assertSideBySideColumns(stage)

  const editEvents = await page.evaluate(() => window.evidence.filter((e) => e.type === 'edit'))
  assert.equal(editEvents.length, 1)
  const savedAfterApplyText = editEvents[0].type === 'edit' ? editEvents[0].text : ''
  const savedAfterApplyDoc = parseDesignDocument(savedAfterApplyText)
  assert.equal(savedAfterApplyDoc.screens[1].layout, 'two-column')
  assert.deepEqual(savedAfterApplyDoc.screens[0], syntheticRound1.screens[0], 'list screen untouched')
  assert.deepEqual(savedAfterApplyDoc.screens[2], syntheticRound1.screens[2], 'edit screen untouched')
  assert.equal(savedAfterApplyDoc.screens[1].elements[2].targetScreenId, 'screen-edit')
  assert.equal(savedAfterApplyDoc.screens[1].elements[3].targetScreenId, 'screen-list')

  // 7. Simulated Orca Save to disk + Reopen -> verify two-column layout and 3-screen jumps persist!
  const savedTwoColPath = join(tmp, 'projects-saved-two-col.odesign')
  await Bun.write(savedTwoColPath, savedAfterApplyText)
  hostText = await Bun.file(savedTwoColPath).text()
  hostVersion = 2
  await page.goto(server.url.href)
  await stage.getByRole('heading', { name: '项目列表' }).waitFor()
  await stage.getByRole('button', { name: '打开 Alpha' }).click()
  const reopenedRects = await assertSideBySideColumns(stage)
  await stage.getByRole('button', { name: '编辑项目' }).click()
  await stage.getByRole('heading', { name: '编辑 Alpha' }).waitFor()
  await stage.getByRole('button', { name: '返回详情' }).click()
  await assertSideBySideColumns(stage)
  await stage.getByRole('button', { name: '返回列表' }).click()
  await stage.getByRole('heading', { name: '项目列表' }).waitFor()
  console.log(`Opaque Chrome frame: confirm apply + simulated Save/reopen preserved real two-column layout (applied left=${Math.round(appliedRects.leftBox.width)}px, reopened left=${Math.round(reopenedRects.leftBox.width)}px)`)

  // 8. Export consistency (editor SaveAs vs Bun CLI) + offline review HTML real two-column rendering!
  const cliTwoColOut = join(tmp, 'cli-two-col')
  const expProc = Bun.spawnSync([process.execPath, 'scripts/export-design.ts', savedTwoColPath, cliTwoColOut])
  assert.equal(expProc.exitCode, 0, expProc.stderr.toString())
  const cliHtml = await Bun.file(join(cliTwoColOut, 'review.html')).text()
  const cliHandoff = await Bun.file(join(cliTwoColOut, 'handoff.json')).text()
  const handoffParsed = JSON.parse(cliHandoff) as {
    handoffVersion: number
    document: { screens: { id: string; layout?: string; elements: { id: string; column?: string }[] }[] }
  }
  assert.equal(handoffParsed.handoffVersion, 1)
  assert.equal(handoffParsed.document.screens[1].layout, 'two-column')
  assert.equal(handoffParsed.document.screens[1].elements[0].column, 'left')
  assert.equal(handoffParsed.document.screens[1].elements[2].column, 'right')

  await pick(ui.getByLabel('选择已保存的 .odesign'), savedTwoColPath)
  await visibleText(ui.locator('[data-export="selection"]'), '已就绪：projects-saved-two-col.odesign')
  await ui.getByRole('button', { name: '另存评审 HTML' }).click()
  await page.waitForFunction(() => window.evidence.filter((e) => e.type === 'save').length === 1)
  await ui.getByRole('button', { name: '另存交接 JSON' }).click()
  await page.waitForFunction(() => window.evidence.filter((e) => e.type === 'save').length === 2)
  const saves = await page.evaluate(() => window.evidence.filter((e) => e.type === 'save'))
  assert.equal(saves[0].type === 'save' && saves[0].data, cliHtml)
  assert.equal(saves[1].type === 'save' && saves[1].data, cliHandoff)

  const offlinePage = await browser.newPage({ offline: true, viewport: { width: 1280, height: 960 } })
  await offlinePage.goto(pathToFileURL(join(cliTwoColOut, 'review.html')).href)
  await offlinePage.getByRole('link', { name: '打开 Alpha' }).click()
  const offlineRects = await assertSideBySideColumns(offlinePage.locator('#screen-detail'))
  await offlinePage.getByRole('link', { name: '编辑项目' }).click()
  await offlinePage.getByRole('heading', { name: '编辑 Alpha' }).waitFor()
  await offlinePage.getByRole('link', { name: '返回详情' }).click()
  await assertSideBySideColumns(offlinePage.locator('#screen-detail'))
  await offlinePage.getByRole('link', { name: '返回列表' }).click()
  await offlinePage.getByRole('heading', { name: '项目列表' }).waitFor()
  console.log(`Offline review HTML & handoff JSON: byte-for-byte match with editor export; offline detail rendered two-column (left=${Math.round(offlineRects.leftBox.width)}px, right=${Math.round(offlineRects.rightBox.width)}px)`)

  // 9. Legacy v1 (no layout field) compatibility check in editor and CLI export.
  const legacyPath = join(tmp, 'legacy-v1.odesign')
  await Bun.write(legacyPath, serializeDesignDocument(twoScreenDocument()))
  const cliLegacyOut = join(tmp, 'cli-legacy')
  const legacyExp = Bun.spawnSync([process.execPath, 'scripts/export-design.ts', legacyPath, cliLegacyOut])
  assert.equal(legacyExp.exitCode, 0, legacyExp.stderr.toString())
  const legacyHandoff = JSON.parse(await Bun.file(join(cliLegacyOut, 'handoff.json')).text())
  assert.equal('layout' in legacyHandoff.document.screens[0], false)
  assert.equal('layout' in legacyHandoff.document.screens[1], false)
  hostText = await Bun.file(legacyPath).text()
  hostVersion = 3
  await page.goto(server.url.href)
  await stage.getByRole('heading', { name: '项目列表' }).waitFor()
  await stage.getByRole('button', { name: '打开 Alpha' }).click()
  await stage.getByRole('heading', { name: '项目 Alpha' }).waitFor()
  assert.equal(await stage.locator('[data-column]').count(), 0)
  assert.deepEqual(pageErrors, [])
  console.log(`Legacy v1 compatibility verified in Chromium ${browser.version()}; zero page errors`)
} finally {
  await browser?.close()
  server?.stop(true)
  await rm(tmp, { recursive: true, force: true })
}
