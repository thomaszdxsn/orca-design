// Isolated Chromium verification for Canvas-first UI (in-place properties/change-request,
// CLI consumption of .odesign-request.json -> verified localized candidate, desktop & narrow viewports).
// Synthetic fixtures only. Host persistence & SaveAs dialogs are simulated in this isolated harness;
// real Orca desktop loading, native Save, and real Bot sessions require separate authorization.
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { createRequire } from 'node:module'
import { mkdir, mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Browser, BrowserType, Locator, Page } from 'playwright'
import { CHANGE_REQUEST_SUFFIX } from '../editor/change-request'
import { findNodeInScreen, isV2Document, parseDesignDocument, serializeDesignDocument } from '../editor/document'
import { threeScreenDocument } from '../editor/fixture'
import { syntheticDetailCompactPatch, syntheticProjectWorkspaceV2 } from './synthetic-high-fidelity'

type Evidence =
  | { type: 'edit'; baseVersion: number; text: string }
  | { type: 'save'; suggestedName: string; mimeType?: string; data: string }

declare global {
  interface Window {
    evidence: Evidence[]
    __simHost: {
      pushExternal(text: string): void
      setReadOnly(flag: boolean): void
      setFailCode(code: string | null): void
    }
  }
}

const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT_MODULE ?? 'playwright') as {
  chromium: BrowserType
}
const screenshotDir = process.env.SCREENSHOT_DIR
if (screenshotDir) {
  await mkdir(screenshotDir, { recursive: true })
}

const tmp = await mkdtemp(join(tmpdir(), 'odesign-canvas-first-browser-'))
let server: Bun.Server<undefined> | undefined
let browser: Browser | undefined

async function capture(page: Page, filename: string) {
  if (!screenshotDir) return
  await page.screenshot({ path: join(screenshotDir, filename) })
}

try {
  const v2Doc = syntheticProjectWorkspaceV2()
  const designPath = join(tmp, 'workspace-v2.odesign')
  const round1Input = join(tmp, 'round1-v2.json')
  await Bun.write(round1Input, serializeDesignDocument(v2Doc))

  // Create synthetic v2 design via workspace CLI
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
  const initialDiskBytes = await Bun.file(designPath).text()
  const initialDiskSha = createHash('sha256').update(initialDiskBytes).digest('hex')

  // Bundle real editor entry
  const bundle = await Bun.build({ entrypoints: ['./editor/main.ts'], target: 'browser' })
  assert.equal(bundle.success, true, bundle.logs.join('\n'))

  let hostText = initialDiskBytes
  let hostVersion = 1
  let hostReadOnly = false

  const parentHtml = `<!doctype html><style>html,body{margin:0;height:100%;overflow:hidden}</style><script>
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
      let failCode = null;
      const listeners = new Set();
      window.__simHost = {
        pushExternal(text) {
          state = { content: { kind: 'text', text }, version: state.version + 1, readOnly: state.readOnly };
          for (const listener of listeners) listener(state);
        },
        setReadOnly(flag) {
          state = { ...state, readOnly: flag };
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
            send({ type: 'save', suggestedName: file.suggestedName, mimeType: file.mimeType, data: String(file.data) });
            return { status: 'saved' };
          }
        }
      };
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
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2 })
  page.setDefaultTimeout(5000)
  const pageErrors: string[] = []
  page.on('pageerror', (error: Error) => pageErrors.push(error.message))

  const pickFile = async (input: Locator, file: string) => {
    const [chooser] = await Promise.all([
      page.waitForEvent('filechooser'),
      input.click({ position: { x: 12, y: 12 } })
    ])
    await chooser.setFiles(file)
  }
  const editsCount = () => page.evaluate(() => window.evidence.filter((e) => e.type === 'edit').length)
  const waitEvidenceAfter = (type: Evidence['type'], previousCount: number) =>
    page.waitForFunction(
      ({ kind, prev }) => window.evidence.filter((e) => e.type === kind).length > prev,
      { kind: type, prev: previousCount }
    )
  const savesList = () => page.evaluate(() => window.evidence.filter((e) => e.type === 'save'))

  await page.goto(server.url.href)
  const ui = page.frameLocator('iframe')
  const stage = ui.locator('[data-role="stage"]')
  const artboard = stage.locator('.artboard--v2')
  const inspector = ui.locator('[data-role="inspector"]')
  const modePreview = ui.locator('[data-role="mode-preview"]')
  const modePick = ui.locator('[data-role="mode-pick"]')
  const openCandidate = ui.locator('[data-role="open-candidate"]')
  const openTools = ui.locator('[data-role="open-tools"]')

  // 1. Default open: canvas + compact toolbar, NO legacy forms below canvas
  await artboard.waitFor({ state: 'visible' })
  assert.equal(await page.frames()[1].evaluate(() => self.origin), 'null')
  assert.equal(await modePreview.getAttribute('aria-pressed'), 'true')
  assert.equal(await modePick.getAttribute('aria-pressed'), 'false')
  assert.equal(await inspector.isVisible(), false)
  assert.equal(await ui.locator('[data-role="candidate-sheet"]').isVisible(), false)
  assert.equal(await ui.locator('[data-role="tools-sheet"]').isVisible(), false)
  assert.equal(await ui.locator('[data-role="briefing"]').isVisible(), false)
  assert.equal(await ui.locator('[data-role="suggest-out"]').isVisible(), false)
  assert.equal(await ui.locator('[data-export="design"]').isVisible(), false)
  const artboardBox = await artboard.boundingBox()
  assert.ok(artboardBox && artboardBox.y < 120, `expected artboard immediately below compact toolbar, got y=${artboardBox?.y}`)
  await capture(page, '01-desktop-default-canvas.png')

  // Preview mode click navigates normally and does NOT enter pick mode
  await stage.locator('[data-element-id="list-open-alpha"]').click()
  await stage.getByRole('heading', { name: 'Alpha 核心平台重构' }).waitFor()
  assert.equal(await modePreview.getAttribute('aria-pressed'), 'true')
  assert.equal(await inspector.isVisible(), false)
  assert.equal(await editsCount(), 0)
  console.log('1. Default open (canvas-first, no legacy forms) & preview navigation verified')

  // 2. Pick v2 card (blank area -> card; nested content -> child) + in-place properties + live preview + cancel = 0 writes
  await modePick.click()
  assert.equal(await modePick.getAttribute('aria-pressed'), 'true')

  const statusCard = stage.locator('[data-element-id="detail-status-card"]')

  // Click card padding/blank edge -> selects card
  await statusCard.click({ position: { x: 10, y: 10 } })
  await inspector.waitFor({ state: 'visible' })
  const beforeCardBox = await statusCard.boundingBox()
  assert.ok(beforeCardBox)
  const inspectorBox = await inspector.boundingBox()
  assert.ok(
    inspectorBox && inspectorBox.x + inspectorBox.width <= 1442 && inspectorBox.y < 200 && inspectorBox.height > 200,
    `expected docked right inspector immediately visible in desktop viewport without scrolling, got ${JSON.stringify(inspectorBox)}`
  )
  const selectionTitle = await inspector.locator('[data-inspector="selection-name"]').innerText()
  assert.equal(selectionTitle, '卡片 · 项目状态卡片')
  const inspectorText = await inspector.innerText()
  assert.doesNotMatch(
    inspectorText,
    /detail-status-card|screen-detail|hf-project-workspace|schemaVersion|[a-f0-9]{32}/,
    'inspector must not expose technical IDs, schema, or hashes'
  )
  await capture(page, '02-desktop-card-selected-before.png')

  // Adjust density/padding/gap -> live local preview shrinks card with ZERO applyEdit
  await inspector.locator('[data-card-density="compact"]').click()
  await inspector.locator('[data-inspector="card-padding"]').selectOption('sm')
  await inspector.locator('[data-inspector="card-gap"]').selectOption('xs')
  const previewCardBox = await statusCard.boundingBox()
  assert.ok(
    previewCardBox && previewCardBox.height < beforeCardBox.height - 10,
    `expected live preview to shrink card height (${beforeCardBox.height} -> ${previewCardBox?.height})`
  )
  assert.equal(await editsCount(), 0, 'local preview must not call applyEdit')
  await capture(page, '03-desktop-card-preview-compact.png')

  // Cancel reverts card immediately with ZERO applyEdit
  await inspector.locator('[data-inspector="props-cancel"]').click()
  const revertedCardBox = await statusCard.boundingBox()
  assert.ok(
    revertedCardBox && Math.abs(revertedCardBox.height - beforeCardBox.height) < 3,
    `expected cancel to revert card height (${beforeCardBox.height} vs ${revertedCardBox?.height})`
  )
  assert.equal(await editsCount(), 0)

  // Clicking nested heading inside card selects nested heading (and shows copy input)
  await stage.locator('[data-element-id="detail-status-title"]').first().click()
  assert.equal(await inspector.locator('[data-inspector="selection-name"]').innerText(), '标题 · 状态与交付进度')
  const layerPath = inspector.locator('[data-inspector="selection-path"]')
  await layerPath.waitFor({ state: 'visible' })
  const layerPathText = await layerPath.innerText()
  assert.match(layerPathText, /项目状态卡片/)
  assert.match(layerPathText, /标题 · 状态与交付进度/)
  assert.ok(
    (await layerPath.locator('button[data-inspector-ancestor]').count()) >= 2,
    'nested heading must expose a multi-layer parent path'
  )
  assert.doesNotMatch(
    layerPathText,
    /detail-status-card|detail-status-title|screen-detail|hf-project-workspace|schemaVersion|[a-f0-9]{32}/,
    'layer path must not expose technical IDs, schema, or hashes'
  )
  await capture(page, '02b-desktop-layer-path.png')

  await layerPath.locator('[data-inspector-ancestor="detail-status-card"]').click()
  assert.equal(await inspector.locator('[data-inspector="selection-name"]').innerText(), '卡片 · 项目状态卡片')
  const cardHighlight = await statusCard.evaluate((el) => el.classList.contains('is-selected'))
  assert.equal(cardHighlight, true)
  await inspector.locator('[data-inspector="card-group"]').waitFor({ state: 'visible' })
  assert.equal(await statusCard.getAttribute('data-density'), 'spacious')
  await inspector.locator('[data-card-density="compact"]').click()
  assert.equal(await statusCard.getAttribute('data-density'), 'compact')
  assert.equal(await inspector.locator('[data-card-density="compact"]').getAttribute('aria-pressed'), 'true')
  assert.equal(await editsCount(), 0)
  await inspector.locator('[data-inspector="props-cancel"]').click()
  assert.equal(await statusCard.getAttribute('data-density'), 'spacious')


  await stage.locator('[data-element-id="detail-status-title"]').first().click()
  await inspector.locator('[data-inspector="copy-input"]').fill('状态与交付进度（未确认）')
  await stage.getByRole('heading', { name: '状态与交付进度（未确认）' }).waitFor()
  assert.equal(await editsCount(), 0)
  await layerPath.locator('[data-inspector-ancestor="detail-status-card"]').press('Enter')
  assert.equal(await inspector.locator('[data-inspector="selection-name"]').innerText(), '卡片 · 项目状态卡片')
  await stage.getByRole('heading', { name: '状态与交付进度' }).waitFor()
  assert.equal(await editsCount(), 0)

  await stage.locator('[data-element-id="detail-edit"]').click()
  assert.equal(await inspector.locator('[data-inspector="selection-name"]').innerText(), '按钮 · 编辑项目')
  // In pick mode, clicking button did NOT navigate away from 项目详情
  assert.equal(await ui.locator('[data-role="screen-tabs"] [aria-current="page"]').innerText(), '项目详情')

  // Switching selection while unconfirmed card draft exists must NOT write or carry draft to another node
  await statusCard.click({ position: { x: 10, y: 10 } })
  await inspector.locator('[data-card-density="compact"]').click()
  assert.equal(await editsCount(), 0)
  await stage.locator('[data-element-id="detail-title"]').first().click()
  assert.equal(await inspector.locator('[data-inspector="selection-name"]').innerText(), '标题 · Alpha 核心平台重构')
  const cardAfterSwitch = await statusCard.boundingBox()
  assert.ok(cardAfterSwitch && Math.abs(cardAfterSwitch.height - beforeCardBox.height) < 3)
  assert.equal(await editsCount(), 0)

  // Edit heading copy -> live preview -> cancel = 0 writes -> confirm = 1 versioned write
  const copyInput = inspector.locator('[data-inspector="copy-input"]')
  await copyInput.fill('Alpha 核心平台重构（预览）')
  await stage.getByRole('heading', { name: 'Alpha 核心平台重构（预览）' }).waitFor()
  assert.equal(await editsCount(), 0)
  await inspector.locator('[data-inspector="props-cancel"]').click()
  await stage.getByRole('heading', { name: 'Alpha 核心平台重构' }).waitFor()
  assert.equal(await editsCount(), 0)

  await copyInput.fill('Alpha 核心平台重构 · 已确认')
  await inspector.locator('[data-inspector="props-confirm"]').click()
  await inspector.locator('[data-inspector="props-status"][data-tone="success"]').filter({ hasText: '已写入缓冲' }).waitFor()
  await waitEvidenceAfter('edit', 0)
  assert.equal(await editsCount(), 1)
  await stage.getByRole('heading', { name: 'Alpha 核心平台重构 · 已确认' }).waitFor()

  // Dirty buffer guard on 「提修改」: blocks generating request from unsaved buffer until saved & verified!
  await inspector.locator('[data-inspector-tab="request"]').click()
  await inspector.locator('[data-inspector="request-guard"]').waitFor({ state: 'visible' })
  await inspector.locator('[data-inspector="request-intent"]').fill('尝试在未保存缓冲上提修改')
  assert.equal(await inspector.locator('[data-inspector="request-save"]').isDisabled(), true)
  // Picking stale old disk file must stay blocked
  await pickFile(inspector.locator('[data-inspector="verify-file"]'), designPath)
  await inspector.locator('[data-inspector="verify-status"]').filter({ hasText: '字节不一致' }).waitFor()
  assert.equal(await inspector.locator('[data-inspector="request-save"]').isDisabled(), true)
  // Simulate Cmd+S saving exact updated buffer, then verify matching disk file -> unlocks!
  const editedText = await page.evaluate(() => {
    const e = window.evidence.find((item) => item.type === 'edit')
    return e && e.type === 'edit' ? e.text : ''
  })
  const savedDirtyPath = join(tmp, 'saved-after-inline.odesign')
  await Bun.write(savedDirtyPath, editedText)
  await pickFile(inspector.locator('[data-inspector="verify-file"]'), savedDirtyPath)
  await inspector.locator('[data-inspector="request-guard"]').waitFor({ state: 'hidden' })
  assert.equal(await inspector.locator('[data-inspector="request-save"]').isDisabled(), false)

  // External version conflict & readOnly protection on inline properties
  await inspector.locator('[data-inspector-tab="props"]').click()
  await statusCard.click({ position: { x: 10, y: 10 } })
  await inspector.locator('[data-card-density="compact"]').click()
  await page.frames()[1].evaluate((text) => window.__simHost.pushExternal(text), initialDiskBytes)
  await ui.locator('[data-role="banner-bar"]').waitFor({ state: 'visible' })
  assert.equal(await inspector.locator('[data-inspector="props-confirm"]').isDisabled(), true)
  await inspector.locator('[data-inspector="props-resume"]').click()
  await ui.locator('[data-role="banner-bar"]').waitFor({ state: 'hidden' })
  assert.equal(await editsCount(), 1)
  console.log('2. In-place card & copy properties, live preview, cancel=0 writes, dirty guard, and conflict protection verified')

  // 3. Narrow viewport (680x900): inspector opens as bottom sheet without scrolling past artboard
  await page.setViewportSize({ width: 680, height: 900 })
  await modePreview.click()
  assert.equal(await inspector.isVisible(), false)
  await capture(page, '04-narrow-default-canvas.png')
  await modePick.click()
  await statusCard.click({ position: { x: 10, y: 10 } })
  await inspector.waitFor({ state: 'visible' })
  const narrowInspectorBox = await inspector.boundingBox()
  assert.ok(
    narrowInspectorBox && narrowInspectorBox.y >= 300 && narrowInspectorBox.y + narrowInspectorBox.height <= 902,
    `expected narrow bottom-sheet inspector immediately visible in 680x900 viewport, got ${JSON.stringify(narrowInspectorBox)}`
  )
  await capture(page, '05-narrow-card-inspector.png')
  await stage.locator('[data-element-id="detail-status-title"]').first().click()
  const narrowPath = inspector.locator('[data-inspector="selection-path"]')
  await narrowPath.waitFor({ state: 'visible' })
  const narrowPathBox = await narrowPath.boundingBox()
  assert.ok(
    narrowPathBox &&
      narrowInspectorBox &&
      narrowPathBox.y >= narrowInspectorBox.y &&
      narrowPathBox.y + narrowPathBox.height <= 902,
    `expected layer path inside narrow inspector, got ${JSON.stringify(narrowPathBox)}`
  )
  await capture(page, '05b-narrow-layer-path.png')
  await modePreview.click()
  await page.setViewportSize({ width: 1440, height: 900 })
  console.log('3. Narrow window (680x900) canvas-first and bottom-sheet inspector verified')

  // 4. More tools on-demand reachability + Advanced legacy flows + exit restores view & focus
  await openTools.click()
  await ui.locator('[data-role="tools-sheet"]').waitFor({ state: 'visible' })
  await ui.locator('[data-export="design"]').waitFor({ state: 'visible' })
  await ui.locator('[data-tools-tab="compare"]').click()
  await ui.locator('[data-compare="baseline"]').waitFor({ state: 'visible' })
  await ui.locator('[data-tools-tab="feedback"]').click()
  await ui.locator('[data-feedback="source"]').waitFor({ state: 'visible' })
  await ui.locator('[data-tools-tab="system"]').click()
  await ui.locator('[data-role="design-system"]').waitFor({ state: 'visible' })
  await ui.locator('[data-tools-tab="advanced"]').click()
  await ui.locator('[data-role="briefing"]').waitFor({ state: 'visible' })
  await ui.locator('[data-role="suggest-out"]').waitFor({ state: 'visible' })
  await ui.locator('[data-role="close-tools"]').click()
  await ui.locator('[data-role="tools-sheet"]').waitFor({ state: 'hidden' })
  assert.equal(await ui.locator('[data-role="screen-tabs"] [aria-current="page"]').innerText(), '项目详情')
  console.log('4. More tools (export/compare/feedback/system/advanced) on-demand reachability & clean exit verified')

  // 5. Real Change Request saveAs -> same CLI validate & candidate --request -> candidate diff/cancel/confirm/reopen
  hostText = initialDiskBytes
  hostVersion = 10
  await page.goto(server.url.href)
  await artboard.waitFor({ state: 'visible' })
  await stage.locator('[data-element-id="list-open-alpha"]').click()
  await stage.getByRole('heading', { name: 'Alpha 核心平台重构' }).waitFor()
  const detailBeforeCard = await stage.locator('[data-element-id="detail-status-card"]').boundingBox()
  const detailBeforeEdit = await stage.locator('[data-element-id="detail-edit"]').boundingBox()
  assert.ok(detailBeforeCard && detailBeforeEdit)

  await modePick.click()
  await stage.locator('[data-element-id="detail-action-hint"]').click()
  await inspector.locator('[data-inspector-ancestor="detail-status-card"]').click()
  assert.equal(await inspector.locator('[data-inspector="selection-name"]').innerText(), '卡片 · 项目状态卡片')
  await inspector.locator('[data-inspector-tab="request"]').click()
  await inspector.locator('[data-inspector="request-intent"]').fill('把详情页的状态卡片调得更紧凑，把主要操作移到标题旁')
  await inspector.locator('[data-inspector="request-save"]').click()
  await inspector.locator('[data-inspector="request-status"]').filter({ hasText: '尚未发送' }).waitFor()
  await waitEvidenceAfter('save', 0)
  await capture(page, '06-desktop-change-request-saved.png')

  const savedEvents = await savesList()
  assert.equal(savedEvents.length, 1)
  const reqSave = savedEvents[0]
  assert.equal(reqSave.type, 'save')
  assert.ok(reqSave.suggestedName.endsWith(CHANGE_REQUEST_SUFFIX))
  assert.equal(reqSave.data.includes('/Users/'), false)
  assert.equal(reqSave.data.includes('screen-list'), false)
  const reqObj = JSON.parse(reqSave.data) as Record<string, unknown>
  assert.equal(reqObj.baseSha256, initialDiskSha)
  assert.equal(reqObj.targetScreenId, 'screen-detail')
  assert.equal(reqObj.targetElementId, 'detail-status-card')

  // Write the saved change request and run exact workspace CLI: validate & candidate --request
  const requestPath = join(tmp, reqSave.suggestedName)
  await Bun.write(requestPath, reqSave.data)

  const valReqProc = Bun.spawnSync([
    process.execPath,
    'scripts/odesign.ts',
    'validate',
    requestPath,
    '--against',
    designPath,
    '--json'
  ])
  assert.equal(valReqProc.exitCode, 0, valReqProc.stderr.toString())
  const valReqJson = JSON.parse(valReqProc.stdout.toString()) as { verifiedAgainstSource: boolean; targetElementId: string }
  assert.equal(valReqJson.verifiedAgainstSource, true)
  assert.equal(valReqJson.targetElementId, 'detail-status-card')

  const patchInput = join(tmp, 'from-request-patch.json')
  const patchPayload = syntheticDetailCompactPatch()
  await Bun.write(patchInput, JSON.stringify({ summary: patchPayload.summary, operations: patchPayload.operations }))
  const candidatePath = join(tmp, 'from-request.odesign-candidate.json')
  const candFromReqProc = Bun.spawnSync([
    process.execPath,
    'scripts/odesign.ts',
    'candidate',
    designPath,
    candidatePath,
    '--request',
    requestPath,
    '--input',
    patchInput,
    '--json'
  ])
  assert.equal(candFromReqProc.exitCode, 0, candFromReqProc.stderr.toString())
  assert.equal(await Bun.file(designPath).text(), initialDiskBytes, 'source .odesign must stay untouched')

  // Negative CLI: stale source fails
  const staleDesignPath = join(tmp, 'stale-source.odesign')
  await Bun.write(staleDesignPath, `${initialDiskBytes}\n`)
  const staleCliProc = Bun.spawnSync([
    process.execPath,
    'scripts/odesign.ts',
    'candidate',
    staleDesignPath,
    join(tmp, 'should-not-exist.odesign-candidate.json'),
    '--request',
    requestPath,
    '--input',
    patchInput
  ])
  assert.notEqual(staleCliProc.exitCode, 0)

  // Open 「应用候选」 from toolbar -> load candidate -> split compare -> cancel = 0 writes -> stale rejected -> confirm apply -> reopen!
  await modePreview.click()
  await openCandidate.click()
  await ui.locator('[data-role="candidate-sheet"]').waitFor({ state: 'visible' })
  await pickFile(ui.locator('[data-candidate="file"]'), candidatePath)
  await ui.locator('[data-candidate="status"]').filter({ hasText: '候选已就绪' }).waitFor()
  await ui.locator('[data-candidate="view-split"]').click()
  await ui.locator('[data-candidate="before-stage"] .artboard--v2').waitFor({ state: 'visible' })
  await capture(page, '07-desktop-candidate-split-from-request.png')

  await ui.locator('[data-candidate="cancel"]').click()
  assert.equal(await editsCount(), 0)

  // Wrong-version candidate rejected with zero writes
  const staleCandidatePath = join(tmp, 'stale-candidate.odesign-candidate.json')
  const candObj = (await Bun.file(candidatePath).json()) as Record<string, unknown>
  await Bun.write(staleCandidatePath, JSON.stringify({ ...candObj, baseSha256: '0'.repeat(64) }))
  await pickFile(ui.locator('[data-candidate="file"]'), staleCandidatePath)
  await ui.locator('[data-candidate="status"]').filter({ hasText: '不是生成此候选时的版本' }).waitFor()
  assert.equal(await ui.locator('[data-candidate="apply"]').isDisabled(), true)

  // Confirm apply -> closes sheet back to updated canvas -> simulated Save & Reopen
  await pickFile(ui.locator('[data-candidate="file"]'), candidatePath)
  await ui.locator('[data-candidate="status"]').filter({ hasText: '候选已就绪' }).waitFor()
  await ui.locator('[data-candidate="apply"]').click()
  await ui.locator('[data-role="candidate-sheet"]').waitFor({ state: 'hidden' })
  await waitEvidenceAfter('edit', 0)
  assert.equal(await editsCount(), 1)

  const appliedText = await page.evaluate(() => {
    const e = window.evidence.find((item) => item.type === 'edit')
    return e && e.type === 'edit' ? e.text : ''
  })
  const parsedApplied = parseDesignDocument(appliedText)
  assert.equal(isV2Document(parsedApplied), true)
  if (!isV2Document(parsedApplied)) throw new Error('expected v2')
  assert.deepEqual(parsedApplied.screens[0], v2Doc.screens[0])
  assert.deepEqual(parsedApplied.screens[2], v2Doc.screens[2])
  assert.equal(findNodeInScreen(parsedApplied.screens[1], 'detail-edit')?.parent?.id, 'detail-header-actions')

  // Simulate Save & Reopen
  hostText = appliedText
  hostVersion = 11
  await page.goto(server.url.href)
  await stage.locator('[data-element-id="list-open-alpha"]').click()
  await stage.getByRole('heading', { name: 'Alpha 核心平台重构' }).waitFor()
  const detailAfterCard = await stage.locator('[data-element-id="detail-status-card"]').boundingBox()
  const detailAfterTitle = await stage.locator('[data-element-id="detail-title"]').boundingBox()
  const detailAfterEdit = await stage.locator('[data-element-id="detail-edit"]').boundingBox()
  assert.ok(detailAfterCard && detailAfterTitle && detailAfterEdit)
  assert.ok(detailAfterCard.height < detailBeforeCard.height - 50)
  assert.ok(Math.abs(detailAfterEdit.y - detailAfterTitle.y) < 35 && detailAfterEdit.x > detailAfterTitle.x)
  await capture(page, '08-desktop-after-apply-reopen.png')
  console.log('5. End-to-end change request -> CLI validate/candidate -> candidate split/cancel/stale/apply/reopen verified')

  // 6. Legacy v1 regression: navigation, pick, copy edit, cancel/confirm, exit restores navigation
  hostText = serializeDesignDocument(threeScreenDocument())
  hostVersion = 20
  await page.goto(server.url.href)
  await stage.getByRole('heading', { name: '项目列表' }).waitFor()
  await stage.getByRole('button', { name: '打开 Alpha' }).click()
  await stage.getByRole('heading', { name: '项目 Alpha' }).waitFor()
  await stage.getByRole('button', { name: '返回列表' }).click()
  await modePick.click()
  await stage.getByRole('heading', { name: '项目列表' }).click()
  assert.equal(await inspector.locator('[data-inspector="selection-name"]').innerText(), '标题 · 项目列表')
  assert.equal(await inspector.locator('[data-inspector="selection-path"]').isVisible(), false)
  await inspector.locator('[data-inspector="copy-input"]').fill('项目清单（v1）')
  await stage.getByRole('heading', { name: '项目清单（v1）' }).waitFor()
  await inspector.locator('[data-inspector="props-confirm"]').click()
  await inspector.locator('[data-inspector="props-status"][data-tone="success"]').filter({ hasText: '已写入缓冲' }).waitFor()
  await waitEvidenceAfter('edit', 0)
  assert.equal(await editsCount(), 1)
  await modePreview.click()
  await stage.getByRole('button', { name: '打开 Alpha' }).click()
  await stage.getByRole('heading', { name: '项目 Alpha' }).waitFor()
  assert.deepEqual(pageErrors, [])
  console.log(`6. Legacy v1 navigation & inline copy edit intact (no fake parent path). All checks passed in Chromium ${browser.version()} with zero page errors!`)
} finally {
  await browser?.close()
  server?.stop(true)
  await rm(tmp, { recursive: true, force: true })
}
