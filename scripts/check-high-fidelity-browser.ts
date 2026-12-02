// Run with Bun and Playwright (or PLAYWRIGHT_MODULE / CHROMIUM_EXECUTABLE pointing to local installs).
// Optional: SCREENSHOT_DIR=/path/to/dir saves PNG visual acceptance evidence.
// NOTE: Host document persistence (applyEdit / Save / reopen) and SaveAs dialogs are simulated in this
// isolated Chromium harness; real Orca desktop loading, native Save, and real Bot sessions require separate verification.
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { createRequire } from 'node:module'
import { mkdir, mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import type { Browser, BrowserType, Locator, Page } from 'playwright'
import { findNodeInScreen, isV2Document, parseDesignDocument, serializeDesignDocument } from '../editor/document'
import { twoScreenDocument } from '../editor/fixture'
import {
  syntheticDetailCompactPatch,
  syntheticProjectWorkspaceV2,
  syntheticReleaseReviewV2
} from './synthetic-high-fidelity'

type Evidence =
  | { type: 'edit'; baseVersion: number; text: string }
  | { type: 'save'; suggestedName: string; data: string }
  | { type: 'cancel'; trusted: boolean }

declare global {
  interface Window {
    evidence: Evidence[]
  }
}

const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT_MODULE ?? 'playwright') as {
  chromium: BrowserType
}
const screenshotDir = process.env.SCREENSHOT_DIR
if (screenshotDir) {
  await mkdir(screenshotDir, { recursive: true })
}

const tmp = await mkdtemp(join(tmpdir(), 'odesign-high-fidelity-browser-'))
let server: Bun.Server<undefined> | undefined
let browser: Browser | undefined

async function capture(target: Locator | Page, filename: string) {
  if (!screenshotDir) return
  await target.screenshot({ path: join(screenshotDir, filename) })
}

try {
  // 1. Round 1 (synthetic v2): create 3-screen high-fidelity .odesign via workspace CLI
  const round1Doc = syntheticProjectWorkspaceV2()
  const designPath = join(tmp, 'projects-hf.odesign')
  const round1Input = join(tmp, 'round1-v2.json')
  await Bun.write(round1Input, serializeDesignDocument(round1Doc))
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
  const createdInfo = JSON.parse(createProc.stdout.toString()) as {
    path: string
    sha256: string
    schemaVersion: number
    documentId: string
  }
  assert.equal(createdInfo.schemaVersion, 2)
  const initialDiskBytes = await Bun.file(designPath).text()
  assert.equal(createdInfo.sha256, createHash('sha256').update(initialDiskBytes).digest('hex'))

  // 2. Round 2 (synthetic v2): localized patch candidate ("把详情页的状态卡片调得更紧凑，把主要操作移到标题旁")
  const patchPayload = syntheticDetailCompactPatch()
  const patchInput = join(tmp, 'round2-patch.json')
  await Bun.write(patchInput, JSON.stringify(patchPayload, null, 2))
  const candidatePath = join(tmp, 'detail-compact-and-header-cta.odesign-candidate.json')
  const candProc = Bun.spawnSync([
    process.execPath,
    'scripts/odesign.ts',
    'candidate',
    designPath,
    candidatePath,
    '--input',
    patchInput,
    '--json'
  ])
  assert.equal(candProc.exitCode, 0, candProc.stderr.toString())
  const candInfo = JSON.parse(candProc.stdout.toString()) as {
    mode: string
    affectedNodeIds: string[]
    changeDescriptions: string[]
  }
  assert.equal(candInfo.mode, 'patch')
  assert.ok(candInfo.affectedNodeIds.includes('detail-status-card'))
  assert.ok(candInfo.affectedNodeIds.includes('detail-edit'))
  // Source .odesign must remain byte-for-byte untouched
  assert.equal(await Bun.file(designPath).text(), initialDiskBytes)

  // Validate CLI check
  const valProc = Bun.spawnSync([
    process.execPath,
    'scripts/odesign.ts',
    'validate',
    candidatePath,
    '--against',
    designPath,
    '--json'
  ])
  assert.equal(valProc.exitCode, 0, valProc.stderr.toString())

  // Negative candidate fixtures: wrong doc, stale hash, missing target node, arbitrary CSS prop, cross-screen edit
  const validCandidate = (await Bun.file(candidatePath).json()) as Record<string, unknown>
  const wrongDocPath = join(tmp, 'wrong-doc.odesign-candidate.json')
  await Bun.write(wrongDocPath, JSON.stringify({ ...validCandidate, documentId: 'hf-release-readiness' }))
  const stalePath = join(tmp, 'stale.odesign-candidate.json')
  await Bun.write(stalePath, JSON.stringify({ ...validCandidate, baseSha256: '0'.repeat(64) }))
  const missingNodePath = join(tmp, 'missing-node.odesign-candidate.json')
  await Bun.write(
    missingNodePath,
    JSON.stringify({
      ...validCandidate,
      operations: [{ op: 'update', targetId: 'node-does-not-exist', props: { density: 'compact' } }]
    })
  )
  const badCssPath = join(tmp, 'bad-css.odesign-candidate.json')
  await Bun.write(
    badCssPath,
    JSON.stringify({
      ...validCandidate,
      operations: [{ op: 'update', targetId: 'detail-status-card', props: { style: 'background:red' } }]
    })
  )

  console.log('Workspace CLI: v2 create, localized patch candidate, and validate succeeded without modifying source')

  // Bundle real editor entry and serve inside opaque sandbox="allow-scripts" iframe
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
  </script><iframe sandbox="allow-scripts" src="/frame" style="width:100%;height:100vh;border:0;display:block"></iframe>`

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
        setFailCode(code) { failCode = code; }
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
  const page = await browser.newPage({ viewport: { width: 1440, height: 1080 }, deviceScaleFactor: 2 })
  page.setDefaultTimeout(5000)
  const pageErrors: string[] = []
  page.on('pageerror', (error: Error) => pageErrors.push(error.message))

  const pick = async (input: Locator, file: string) => {
    const [chooser] = await Promise.all([
      page.waitForEvent('filechooser'),
      input.click({ position: { x: 12, y: 12 } })
    ])
    await chooser.setFiles(file)
  }
  const visibleText = async (locator: Locator, text: string) => {
    await locator.filter({ hasText: text }).waitFor({ state: 'visible' })
  }

  await page.goto(server.url.href)
  const ui = page.frameLocator('iframe')
  const stage = ui.locator('[data-role="stage"]')
  const artboard = stage.locator('.artboard--v2')
  const candPane = ui.locator('[data-role="candidate-pane"]')
  const candFile = ui.getByLabel('选择候选文件')
  const candStatus = ui.locator('[data-candidate="status"]')
  const candStage = ui.locator('[data-candidate="stage"]')
  const candCancel = ui.locator('[data-candidate="cancel"]')
  const candApply = ui.locator('[data-candidate="apply"]')

  assert.equal(await page.frames()[1].evaluate(() => self.origin), 'null')

  // 3. Desktop layout assertions on Screen 1 (项目列表): sidebar beside main, 3 KPI cards side-by-side, progress bar filled
  await artboard.waitFor({ state: 'visible' })
  const sidebarBox = await stage.locator('[data-element-id="list-sidebar"]').boundingBox()
  const mainBox = await stage.locator('[data-element-id="list-main"]').boundingBox()
  assert.ok(sidebarBox && mainBox && sidebarBox.x < mainBox.x && sidebarBox.width >= 180 && mainBox.width >= 600,
    `expected sidebar beside main on desktop, got sidebar=${JSON.stringify(sidebarBox)}, main=${JSON.stringify(mainBox)}`)
  const kpi1 = await stage.locator('[data-element-id="list-kpi-1"]').boundingBox()
  const kpi2 = await stage.locator('[data-element-id="list-kpi-2"]').boundingBox()
  const kpi3 = await stage.locator('[data-element-id="list-kpi-3"]').boundingBox()
  assert.ok(kpi1 && kpi2 && kpi3 && kpi1.x < kpi2.x && kpi2.x < kpi3.x && Math.abs(kpi1.y - kpi3.y) < 10,
    'expected 3 KPI cards arranged horizontally on desktop')
  const alphaFill = await stage.locator('[data-element-id="alpha-progress"] .od-progress-fill').boundingBox()
  const alphaTrack = await stage.locator('[data-element-id="alpha-progress"] .od-progress-track').boundingBox()
  assert.ok(alphaFill && alphaTrack && alphaFill.width > alphaTrack.width * 0.65 && alphaFill.width < alphaTrack.width * 0.78,
    'expected 72% visual progress bar width')
  await capture(artboard, '01-list-desktop.png')

  // Click real CTA to navigate to Screen 2 (项目详情)
  await stage.locator('[data-element-id="list-open-alpha"]').click()
  await stage.getByRole('heading', { name: 'Alpha 核心平台重构' }).waitFor()
  const detailPrimaryCol = await stage.locator('[data-element-id="detail-primary-col"]').boundingBox()
  const detailAsideCol = await stage.locator('[data-element-id="detail-aside-col"]').boundingBox()
  assert.ok(detailPrimaryCol && detailAsideCol && detailPrimaryCol.x < detailAsideCol.x,
    'expected main + aside two-column workspace on detail screen')
  const beforeCardBox = await stage.locator('[data-element-id="detail-status-card"]').boundingBox()
  const beforeTitleBox = await stage.locator('[data-element-id="detail-title"]').boundingBox()
  const beforeEditBtnBox = await stage.locator('[data-element-id="detail-edit"]').boundingBox()
  assert.ok(beforeCardBox && beforeTitleBox && beforeEditBtnBox)
  assert.ok(beforeEditBtnBox.y > beforeTitleBox.y + 120, 'before iteration, primary Edit CTA starts inside status card action row below title')
  await capture(artboard, '02-detail-before-desktop.png')

  // Click primary CTA to navigate to Screen 3 (编辑项目)
  await stage.locator('[data-element-id="detail-edit"]').click()
  await stage.getByRole('heading', { name: '编辑项目 · Alpha 核心平台重构' }).waitFor()
  const fStatus = await stage.locator('[data-element-id="edit-f-status"]').boundingBox()
  const fPriority = await stage.locator('[data-element-id="edit-f-priority"]').boundingBox()
  assert.ok(fStatus && fPriority && fStatus.x < fPriority.x && Math.abs(fStatus.y - fPriority.y) < 10,
    'expected 2-column form fields inside grouped form card')
  await capture(artboard, '03-edit-desktop.png')

  // Return to detail -> list via real click-through navigation, zero writes
  await stage.locator('[data-element-id="edit-back"]').click()
  await stage.getByRole('heading', { name: 'Alpha 核心平台重构' }).waitFor()
  await stage.locator('[data-element-id="detail-back"]').click()
  await stage.getByRole('heading', { name: '项目列表' }).waitFor()
  assert.equal(await page.evaluate(() => window.evidence.filter((e) => e.type === 'edit').length), 0)
  console.log('Desktop 3-screen v2 layout & click-through navigation verified with zero writes')

  // 4. Load localized patch candidate -> inspect visual diff, highlights, split view, cancel = zero writes
  await ui.locator('[data-role="open-candidate"]').click()
  await pick(candFile, candidatePath)
  await visibleText(candStatus, '候选已就绪')
  const paneText = await candPane.innerText()
  assert.doesNotMatch(
    paneText,
    /hf-project-workspace|screen-detail|detail-status-card|detail-header-actions|baseSha256|schemaVersion|[a-f0-9]{32}/,
    'candidate UI must never leak internal IDs, hashes, or JSON protocol'
  )
  assert.match(paneText, /紧凑/)
  assert.match(paneText, /编辑项目/)
  const highlightedCount = await candStage.locator('.is-candidate-changed').count()
  assert.ok(highlightedCount >= 2, `expected visual diff highlights on changed nodes, got ${highlightedCount}`)
  await candPane.scrollIntoViewIfNeeded()
  await capture(candPane, '04-candidate-diff-preview.png')

  // Switch to side-by-side split view and capture comparison screenshot
  await ui.locator('[data-candidate="view-split"]').click()
  await ui.locator('[data-candidate="before-stage"] .artboard--v2').waitFor({ state: 'visible' })
  await page.setViewportSize({ width: 1440, height: 1440 })
  await candPane.scrollIntoViewIfNeeded()
  await capture(candPane, '05-candidate-split-compare.png')
  await page.setViewportSize({ width: 1440, height: 1080 })
  await ui.locator('[data-candidate="view-after"]').click()

  // Test interactive navigation inside candidate preview, then cancel with zero writes
  await candStage.locator('[data-element-id="detail-edit"]').click()
  await candStage.getByRole('heading', { name: '编辑项目 · Alpha 核心平台重构' }).waitFor()
  await ui.locator('[data-candidate="back-target"]').click()
  await candStage.getByRole('heading', { name: 'Alpha 核心平台重构' }).waitFor()
  await candCancel.click()
  await visibleText(candStatus, '已取消候选预览')
  assert.equal(await page.evaluate(() => window.evidence.filter((e) => e.type === 'edit').length), 0)
  console.log('Localized candidate visual diff preview, split compare, and cancel=zero-writes verified')

  // 5. Negative rejections: wrong doc, stale hash, missing node, CSS injection, pending hand-edit, host refusal
  await pick(candFile, wrongDocPath)
  await visibleText(candStatus, '不属于当前打开的设计稿')
  assert.equal(await candApply.isDisabled(), true)

  await pick(candFile, stalePath)
  await visibleText(candStatus, '不是生成此候选时的版本')
  assert.equal(await candApply.isDisabled(), true)

  await pick(candFile, missingNodePath)
  await visibleText(candStatus, '不存在')
  assert.equal(await candApply.isDisabled(), true)

  await pick(candFile, badCssPath)
  await visibleText(candStatus, '不受支持')
  assert.equal(await candApply.isDisabled(), true)

  // Pending manual inline edit blocks candidate apply
  await ui.locator('[data-role="close-candidate"]').click()
  await ui.locator('[data-role="mode-pick"]').click()
  await stage.locator('[data-element-id="list-title"]').first().click()
  await ui.locator('[data-inspector="copy-input"]').fill('未写入的手改标题')
  await ui.locator('[data-role="open-candidate"]').click()
  await pick(candFile, candidatePath)
  await visibleText(candStatus, '候选已就绪')
  await candApply.click()
  await visibleText(candStatus, '未确认的属性草稿')
  assert.equal(await page.evaluate(() => window.evidence.filter((e) => e.type === 'edit').length), 0)

  // Host refusal (`not_permitted`) leaves buffer untouched
  await page.goto(server.url.href)
  await artboard.waitFor({ state: 'visible' })
  await ui.locator('[data-role="open-candidate"]').click()
  await pick(candFile, candidatePath)
  await visibleText(candStatus, '候选已就绪')
  await page.frames()[1].evaluate(() => {
    ;(self as unknown as { __simHost: { setFailCode(code: string | null): void } }).__simHost.setFailCode('not_permitted')
  })
  await candApply.click()
  await visibleText(candStatus, '宿主拒绝写入')
  assert.equal(await page.evaluate(() => window.evidence.filter((e) => e.type === 'edit').length), 0)
  console.log('All negative candidate rejections verified with zero writes')

  // 6. Clean confirm apply -> simulated Save -> reopen -> measure geometric visual change!
  await page.goto(server.url.href)
  await artboard.waitFor({ state: 'visible' })
  await ui.locator('[data-role="open-candidate"]').click()
  await pick(candFile, candidatePath)
  await visibleText(candStatus, '候选已就绪')
  await candApply.click()
  await visibleText(ui.locator('[data-role="banner"]'), '已将「项目详情」候选应用到编辑缓冲')

  const edits = await page.evaluate(() => window.evidence.filter((e) => e.type === 'edit'))
  assert.equal(edits.length, 1)
  const savedAfterText = edits[0].type === 'edit' ? edits[0].text : ''
  const parsedAfter = parseDesignDocument(savedAfterText)
  assert.equal(isV2Document(parsedAfter), true)
  if (!isV2Document(parsedAfter)) throw new Error('expected v2')
  assert.deepEqual(parsedAfter.screens[0], round1Doc.screens[0], 'list screen must be untouched')
  assert.deepEqual(parsedAfter.screens[2], round1Doc.screens[2], 'edit screen must be untouched')
  assert.equal(findNodeInScreen(parsedAfter.screens[1], 'detail-edit')?.parent?.id, 'detail-header-actions')

  // Simulated Save to disk + reopen
  const savedAfterPath = join(tmp, 'projects-hf-saved.odesign')
  await Bun.write(savedAfterPath, savedAfterText)
  hostText = await Bun.file(savedAfterPath).text()
  hostVersion = 2
  await page.goto(server.url.href)
  await stage.locator('[data-element-id="list-open-alpha"]').click()
  await stage.getByRole('heading', { name: 'Alpha 核心平台重构' }).waitFor()

  const afterCardBox = await stage.locator('[data-element-id="detail-status-card"]').boundingBox()
  const afterTitleBox = await stage.locator('[data-element-id="detail-title"]').boundingBox()
  const afterEditBtnBox = await stage.locator('[data-element-id="detail-edit"]').boundingBox()
  assert.ok(afterCardBox && afterTitleBox && afterEditBtnBox)
  assert.ok(
    afterCardBox.height < beforeCardBox.height - 50,
    `expected compact status card height (${Math.round(afterCardBox.height)}px) significantly smaller than before (${Math.round(beforeCardBox.height)}px)`
  )
  assert.ok(
    Math.abs(afterEditBtnBox.y - afterTitleBox.y) < 35 && afterEditBtnBox.x > afterTitleBox.x,
    `expected primary action aligned beside title after iteration (title y=${Math.round(afterTitleBox.y)}, btn y=${Math.round(afterEditBtnBox.y)}, btn x=${Math.round(afterEditBtnBox.x)})`
  )
  await capture(artboard, '06-detail-after-reopen-desktop.png')

  // Verify primary action still navigates cleanly after moving!
  await stage.locator('[data-element-id="detail-edit"]').click()
  await stage.getByRole('heading', { name: '编辑项目 · Alpha 核心平台重构' }).waitFor()
  console.log(
    `Confirm apply + simulated Save/reopen verified: status card height ${Math.round(beforeCardBox.height)}px -> ${Math.round(afterCardBox.height)}px; primary action moved from y=${Math.round(beforeEditBtnBox.y)}px to beside title y=${Math.round(afterEditBtnBox.y)}px`
  )

  // 7. Narrow viewport (680px) readability & no-clipping check
  await page.setViewportSize({ width: 680, height: 1500 })
  await stage.locator('[data-element-id="edit-back"]').click()
  await stage.getByRole('heading', { name: 'Alpha 核心平台重构' }).waitFor()
  const narrowArtboardBox = await artboard.boundingBox()
  const narrowEditBtn = await stage.locator('[data-element-id="detail-edit"]').boundingBox()
  const narrowCard = await stage.locator('[data-element-id="detail-status-card"]').boundingBox()
  assert.ok(narrowArtboardBox && narrowEditBtn && narrowCard)
  assert.ok(
    narrowEditBtn.x + narrowEditBtn.width <= narrowArtboardBox.x + narrowArtboardBox.width + 2,
    'primary action button must not clip past narrow artboard edge'
  )
  assert.ok(narrowEditBtn.width >= 70 && narrowCard.width >= 300, 'controls and cards must remain readable in narrow window')
  await capture(artboard, '07-detail-narrow-680px.png')
  await page.setViewportSize({ width: 1440, height: 1080 })
  console.log('Narrow window (680px) readability and non-clipping verified')

  // 8. Data-driven proof: render second completely distinct v2 document (dark obsidian + amber + sharp corners + editorial font)
  const releaseDoc = syntheticReleaseReviewV2()
  hostText = serializeDesignDocument(releaseDoc)
  hostVersion = 10
  await page.goto(server.url.href)
  await artboard.waitFor({ state: 'visible' })
  const darkStyles = await page.frames()[1].evaluate(() => {
    const ab = document.querySelector('.artboard--v2') as HTMLElement
    const card = document.querySelector('.od-card') as HTMLElement
    const btn = document.querySelector('.od-button[data-variant="primary"]') as HTMLElement
    const h1 = document.querySelector('.od-heading[data-level="1"]') as HTMLElement
    return {
      canvasBg: getComputedStyle(ab).backgroundColor,
      cardBg: getComputedStyle(card).backgroundColor,
      cardRadius: getComputedStyle(card).borderRadius,
      cardBorderWidth: getComputedStyle(card).borderTopWidth,
      btnBg: getComputedStyle(btn).backgroundColor,
      headingFont: getComputedStyle(h1).fontFamily
    }
  })
  assert.equal(darkStyles.canvasBg, 'rgb(11, 17, 32)')
  assert.equal(darkStyles.cardBg, 'rgb(17, 26, 46)')
  assert.equal(darkStyles.cardRadius, '4px')
  assert.equal(darkStyles.cardBorderWidth, '2px')
  assert.equal(darkStyles.btnBg, 'rgb(245, 158, 11)')
  assert.match(darkStyles.headingFont, /Georgia|serif|Iowan/)
  await capture(artboard, '08-data-driven-dark-release.png')
  // Test click-through navigation on second document too
  await stage.locator('[data-element-id="rel-approve"]').click()
  await stage.getByRole('heading', { name: '发布签核清单' }).waitFor()
  await stage.locator('[data-element-id="sign-back"]').click()
  await stage.getByRole('heading', { name: '边缘集群 4.18 发布准入检查' }).waitFor()
  console.log('Data-driven rendering proven with distinct dark/amber/sharp/editorial v2 document')

  // 9. Offline review.html parity check using the exact same pure renderer
  const cliExportDir = join(tmp, 'cli-v2-export')
  const expProc = Bun.spawnSync([process.execPath, 'scripts/export-design.ts', savedAfterPath, cliExportDir])
  assert.equal(expProc.exitCode, 0, expProc.stderr.toString())
  const offlinePage = await browser.newPage({ offline: true, viewport: { width: 1440, height: 1080 }, deviceScaleFactor: 2 })
  await offlinePage.goto(pathToFileURL(join(cliExportDir, 'review.html')).href)
  await offlinePage.locator('#screen-list [data-element-id="list-open-alpha"]').click()
  await offlinePage.locator('#screen-detail').waitFor({ state: 'visible' })
  const offlineDetailCard = await offlinePage.locator('#screen-detail [data-element-id="detail-status-card"]').boundingBox()
  assert.ok(offlineDetailCard && Math.abs(offlineDetailCard.height - afterCardBox.height) < 12,
    'offline review.html must render identical compact card geometry as editor')
  await capture(offlinePage.locator('#screen-detail'), '09-offline-review-detail.png')
  await offlinePage.close()

  // 10. Legacy v1 compatibility check
  hostText = serializeDesignDocument(twoScreenDocument())
  hostVersion = 20
  await page.goto(server.url.href)
  await stage.getByRole('heading', { name: '项目列表' }).waitFor()
  await stage.getByRole('button', { name: '打开 Alpha' }).click()
  await stage.getByRole('heading', { name: '项目 Alpha' }).waitFor()
  assert.equal(await stage.locator('.artboard--v2').count(), 0)
  assert.deepEqual(pageErrors, [])
  console.log(`All high-fidelity v2, localized candidate, data-driven, offline review, and legacy v1 checks passed in Chromium ${browser.version()}; zero page errors`)
} finally {
  await browser?.close()
  server?.stop(true)
  await rm(tmp, { recursive: true, force: true })
}
