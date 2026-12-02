// Isolated Chromium check for selection-scoped A/B candidate review
// with verification (same document / version / selection) shown separately from
// the human decision, including A/B load-control chrome (loaded filename vs
// replace action; hide native empty file copy). Uses the default isolated host
// (real editor/main.ts, 127.0.0.1, sandbox="allow-scripts") with the repo's
// examples/todomvc-harbor.odesign fixture (read-only). Host Save / Reopen / Reset /
// External update are simulated. Real Orca desktop loading, native file dialogs,
// Cmd+S, install, and Bot send are not this check.
import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { createHash } from 'node:crypto'
import { createRequire } from 'node:module'
import { mkdir, mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { promisify } from 'node:util'
import type { Browser, BrowserType, Locator, Page } from 'playwright'
import { buildPatchCandidateFile } from '../editor/candidate'
import {
  findNodeInScreen,
  isV2Document,
  parseDesignDocument,
  type DesignDocumentV2
} from '../editor/document'
import {
  startIsolatedPreview,
  TODOMVC_SHA256,
  sha256Text,
  type IsolatedPreviewServer
} from '../preview/isolated-host'

const execFileAsync = promisify(execFile)
const ODESIGN_SCRIPT = join(import.meta.dir, '..', 'scripts', 'odesign.ts')

type Evidence = {
  type: string
  baseVersion?: number
  text?: string
  version?: number
}

declare global {
  interface Window {
    evidence: Evidence[]
    __previewHost: {
      originalText: string
      savedText: string
      bufferText: string
      version: number
      lastEdit: string
    }
  }
}

type AbGeometry = {
  viewport: { w: number; h: number }
  narrowAttr: string | null
  viewAttr: string | null
  scopeBadge: string
  splitVisible: boolean
  viewAVisible: boolean
  viewBVisible: boolean
  colA: { hidden: boolean; x: number; y: number; w: number; h: number; chosen: string | null }
  colB: { hidden: boolean; x: number; y: number; w: number; h: number; chosen: string | null }
  cancel: { top: number; bottom: number; height: number }
  confirm: { top: number; bottom: number; height: number; disabled: boolean }
  kettleA: { top: number; bottom: number; height: number; gap: string | null; padding: string | null; highlighted: boolean } | null
  kettleB: { top: number; bottom: number; height: number; gap: string | null; padding: string | null } | null
  markA: { variant: string | null; tone: string | null } | null
  markB: { variant: string | null; tone: string | null; highlighted: boolean } | null
  atlasHighlightedA: boolean
  atlasHighlightedB: boolean
  tabsInert: boolean
  modeInert: boolean
}

const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT_MODULE ?? 'playwright') as {
  chromium: BrowserType
}

const screenshotDir = process.env.SCREENSHOT_DIR
if (screenshotDir) {
  await mkdir(screenshotDir, { recursive: true })
}

const repoRoot = join(import.meta.dir, '..')
const tmp = await mkdtemp(join(tmpdir(), 'odesign-ab-review-browser-'))
let preview: IsolatedPreviewServer | undefined
let browser: Browser | undefined

function liveFrame(page: Page) {
  const frame = page.frame({ url: /\/frame/ })
  if (!frame) throw new Error('preview iframe not found')
  return frame
}

async function capture(page: Page, filename: string) {
  if (!screenshotDir) return
  await page.screenshot({ path: join(screenshotDir, filename) })
}

async function waitLayout(page: Page) {
  await liveFrame(page).evaluate(() => {
    const { promise, resolve } = Promise.withResolvers<void>()
    requestAnimationFrame(() => requestAnimationFrame(() => resolve()))
    return promise
  })
}

function edits(page: Page) {
  return page.evaluate(() => window.evidence.filter((item) => item.type === 'edit'))
}

function readyCount(page: Page) {
  return page.evaluate(() => window.evidence.filter((item) => item.type === 'ready').length)
}

async function waitFrameReady(page: Page, previousReady: number) {
  await page.waitForFunction(
    (count) => window.evidence.filter((item) => item.type === 'ready').length > count,
    previousReady
  )
}

async function waitEdits(page: Page, previousCount: number) {
  await page.waitForFunction(
    (count) => window.evidence.filter((item) => item.type === 'edit').length > count,
    previousCount
  )
}

async function pickFile(page: Page, input: Locator, file: string) {
  const label = input.locator('xpath=ancestor::label[1]')
  const [chooser] = await Promise.all([
    page.waitForEvent('filechooser'),
    label.click()
  ])
  await chooser.setFiles(file)
}

async function pickFileByKeyboard(page: Page, input: Locator, file: string) {
  const [chooser] = await Promise.all([
    page.waitForEvent('filechooser'),
    (async () => {
      await input.focus()
      await page.keyboard.press('Enter')
    })()
  ])
  await chooser.setFiles(file)
}

const SYSTEM_FILE_EMPTY = /No file chosen|No file selected|未选择任何文件|未选择文件/

type LoaderChrome = {
  cardText: string
  actionText: string
  loadedText: string
  loadedVisible: boolean
  inputValue: string
  inputOpacity: number
  ariaLabel: string
  action: { left: number; right: number; width: number }
  loaded: { left: number; right: number; width: number; hidden: boolean }
  card: { left: number; right: number; width: number }
}

function loaderChrome(page: Page, slot: 'a' | 'b'): Promise<LoaderChrome> {
  return liveFrame(page).evaluate((which) => {
    const card = document.querySelector(`[data-ab="loader-${which}"]`) as HTMLElement | null
    const input = document.querySelector(`[data-ab="file-${which}"]`) as HTMLInputElement | null
    const action = document.querySelector(`[data-ab="file-action-${which}"]`) as HTMLElement | null
    const loaded = document.querySelector(`[data-ab="loaded-${which}"]`) as HTMLElement | null
    const style = input ? getComputedStyle(input) : null
    const box = (el: HTMLElement | null) => {
      const r = el?.getBoundingClientRect()
      return { left: r?.left ?? -1, right: r?.right ?? -1, width: r?.width ?? 0 }
    }
    return {
      cardText: card?.innerText ?? '',
      actionText: action?.textContent ?? '',
      loadedText: loaded && !loaded.hidden ? (loaded.textContent ?? '') : '',
      loadedVisible: Boolean(loaded && !loaded.hidden && loaded.getClientRects().length > 0),
      inputValue: input?.value ?? 'missing',
      inputOpacity: style ? Number(style.opacity) : -1,
      ariaLabel: input?.getAttribute('aria-label') ?? '',
      action: box(action),
      loaded: { ...box(loaded), hidden: Boolean(loaded?.hidden) },
      card: box(card)
    }
  }, slot)
}

function assertNoSystemEmptyCopy(text: string, label: string) {
  assert.equal(SYSTEM_FILE_EMPTY.test(text), false, `${label}: system empty copy leaked: ${JSON.stringify(text)}`)
}

function assertIdleLoader(chrome: LoaderChrome, slot: 'a' | 'b') {
  const slotLabel = slot === 'a' ? 'A' : 'B'
  assert.equal(chrome.actionText, '载入方案', `idle ${slot}: action`)
  assert.equal(chrome.loadedVisible, false, `idle ${slot}: filename visible`)
  assert.equal(chrome.inputOpacity, 0, `idle ${slot}: native input must be visually hidden`)
  assert.equal(chrome.inputValue, '', `idle ${slot}: native value`)
  assert.equal(chrome.ariaLabel, `载入方案 ${slotLabel} 候选文件`)
  assert.ok(chrome.action.width > 8, `idle ${slot}: action missing ${JSON.stringify(chrome.action)}`)
  assert.ok(chrome.action.right <= chrome.card.right + 0.5, `idle ${slot}: action clipped ${JSON.stringify(chrome)}`)
  assertNoSystemEmptyCopy(chrome.cardText, `idle ${slot}`)
}

function assertLoadedLoader(chrome: LoaderChrome, slot: 'a' | 'b', fileName: string) {
  const slotLabel = slot === 'a' ? 'A' : 'B'
  assert.equal(chrome.actionText, '替换候选', `loaded ${slot}: action`)
  assert.equal(chrome.loadedText, fileName, `loaded ${slot}: filename`)
  assert.equal(chrome.loadedVisible, true, `loaded ${slot}: filename hidden`)
  assert.equal(chrome.inputOpacity, 0, `loaded ${slot}: native input must be visually hidden`)
  assert.equal(chrome.inputValue, '', `loaded ${slot}: cleared native value must not surface`)
  assert.equal(chrome.ariaLabel, `替换方案 ${slotLabel} 候选文件 ${fileName}`)
  assert.ok(chrome.action.width > 8, `loaded ${slot}: action missing ${JSON.stringify(chrome.action)}`)
  assert.ok(chrome.action.right <= chrome.card.right + 0.5, `loaded ${slot}: action clipped ${JSON.stringify(chrome)}`)
  assert.ok(
    chrome.loaded.right <= chrome.action.left + 1,
    `loaded ${slot}: filename must not cover replace action ${JSON.stringify(chrome)}`
  )
  assertNoSystemEmptyCopy(chrome.cardText, `loaded ${slot}`)
}

async function dispatchEmptyFileChange(page: Page, slot: 'a' | 'b') {
  await liveFrame(page).evaluate((which) => {
    const input = document.querySelector(`[data-ab="file-${which}"]`) as HTMLInputElement | null
    input?.dispatchEvent(new Event('change', { bubbles: true }))
  }, slot)
}

type CliCandidateValidate = {
  kind?: string
  documentId?: string
  targetScreenId?: string
  verifiedAgainstSource?: boolean
  affectedNodeIds?: string[]
  changeDescriptions?: string[]
}

async function cliValidateAgainst(candidatePath: string, sourcePath: string): Promise<CliCandidateValidate> {
  const result = await execFileAsync(
    process.env.BUN ?? 'bun',
    [ODESIGN_SCRIPT, 'validate', candidatePath, '--against', sourcePath, '--json'],
    { encoding: 'utf8' }
  )
  return JSON.parse(result.stdout) as CliCandidateValidate
}

async function assertCliValidateFails(candidatePath: string, sourcePath: string) {
  await assert.rejects(
    () => cliValidateAgainst(candidatePath, sourcePath),
    (error: unknown) => {
      const err = error as { code?: string | number }
      return err.code !== 0 && err.code !== undefined
    }
  )
}

function slotChecks(page: Page, slot: 'a' | 'b') {
  return liveFrame(page).evaluate((which) => {
    return [...document.querySelectorAll(`[data-ab="checks-${which}"] li`)].map((li) => ({
      id: li.getAttribute('data-ab-check'),
      state: li.getAttribute('data-state'),
      text: li.textContent ?? ''
    }))
  }, slot)
}

async function abGeometry(page: Page): Promise<AbGeometry> {
  return liveFrame(page).evaluate(() => {
    const box = (el: Element | null) => {
      if (!el) return { hidden: true, x: 0, y: 0, w: 0, h: 0, chosen: null as string | null }
      const node = el as HTMLElement
      const r = node.getBoundingClientRect()
      return {
        hidden: Boolean(node.hidden),
        x: r.x,
        y: r.y,
        w: r.width,
        h: r.height,
        chosen: node.getAttribute('data-chosen')
      }
    }
    const grid = document.querySelector('[data-ab="compare-grid"]') as HTMLElement | null
    const scopeBadge = document.querySelector('[data-ab="scope-badge"]') as HTMLElement | null
    const splitBtn = document.querySelector('[data-ab="view-split"]') as HTMLElement | null
    const viewABtn = document.querySelector('[data-ab="view-a"]') as HTMLElement | null
    const viewBBtn = document.querySelector('[data-ab="view-b"]') as HTMLElement | null
    const cancel = document.querySelector('[data-ab="cancel"]') as HTMLButtonElement | null
    const confirm = document.querySelector('[data-ab="confirm"]') as HTMLButtonElement | null
    const kettleA = document.querySelector('[data-ab="stage-a"] [data-element-id="all-row-kettle"]') as HTMLElement | null
    const kettleB = document.querySelector('[data-ab="stage-b"] [data-element-id="all-row-kettle"]') as HTMLElement | null
    const markA = document.querySelector('[data-ab="stage-a"] [data-element-id="all-row-kettle-mark"]') as HTMLElement | null
    const markB = document.querySelector('[data-ab="stage-b"] [data-element-id="all-row-kettle-mark"]') as HTMLElement | null
    const atlasA = document.querySelector('[data-ab="stage-a"] [data-element-id="all-row-atlas"]') as HTMLElement | null
    const atlasB = document.querySelector('[data-ab="stage-b"] [data-element-id="all-row-atlas"]') as HTMLElement | null
    const cancelRect = cancel?.getBoundingClientRect()
    const confirmRect = confirm?.getBoundingClientRect()
    const kARect = kettleA?.getBoundingClientRect()
    const kBRect = kettleB?.getBoundingClientRect()
    const tabs = document.querySelector('[data-role="screen-tabs"]') as HTMLElement | null
    const mode = document.querySelector('.mode-switch') as HTMLElement | null
    return {
      viewport: { w: window.innerWidth, h: window.innerHeight },
      narrowAttr: grid?.getAttribute('data-narrow') ?? null,
      viewAttr: grid?.getAttribute('data-view') ?? null,
      scopeBadge: scopeBadge?.textContent ?? '',
      splitVisible: Boolean(splitBtn && !splitBtn.hidden),
      viewAVisible: Boolean(viewABtn && !viewABtn.hidden),
      viewBVisible: Boolean(viewBBtn && !viewBBtn.hidden),
      colA: box(document.querySelector('[data-ab="col-a"]')),
      colB: box(document.querySelector('[data-ab="col-b"]')),
      cancel: { top: cancelRect?.top ?? -1, bottom: cancelRect?.bottom ?? -1, height: cancelRect?.height ?? 0 },
      confirm: {
        top: confirmRect?.top ?? -1,
        bottom: confirmRect?.bottom ?? -1,
        height: confirmRect?.height ?? 0,
        disabled: Boolean(confirm?.disabled)
      },
      kettleA: kARect && kettleA
        ? {
            top: kARect.top,
            bottom: kARect.bottom,
            height: kARect.height,
            gap: kettleA.getAttribute('data-gap'),
            padding: kettleA.getAttribute('data-padding'),
            highlighted: kettleA.classList.contains('is-candidate-changed')
          }
        : null,
      kettleB: kBRect && kettleB
        ? {
            top: kBRect.top,
            bottom: kBRect.bottom,
            height: kBRect.height,
            gap: kettleB.getAttribute('data-gap'),
            padding: kettleB.getAttribute('data-padding')
          }
        : null,
      markA: markA
        ? { variant: markA.getAttribute('data-variant'), tone: markA.getAttribute('data-tone') }
        : null,
      markB: markB
        ? {
            variant: markB.getAttribute('data-variant'),
            tone: markB.getAttribute('data-tone'),
            highlighted: markB.classList.contains('is-candidate-changed')
          }
        : null,
      atlasHighlightedA: Boolean(atlasA?.classList.contains('is-candidate-changed')),
      atlasHighlightedB: Boolean(atlasB?.classList.contains('is-candidate-changed')),
      tabsInert: Boolean(tabs?.inert),
      modeInert: Boolean(mode?.inert)
    }
  })
}

function assertActionsInViewport(geo: AbGeometry, label: string) {
  assert.ok(geo.cancel.height > 8, `${label}: cancel missing ${JSON.stringify(geo.cancel)}`)
  assert.ok(geo.confirm.height > 8, `${label}: confirm missing ${JSON.stringify(geo.confirm)}`)
  assert.ok(geo.cancel.top >= 0 && geo.cancel.bottom <= geo.viewport.h + 0.5, `${label}: cancel off viewport ${JSON.stringify(geo.cancel)} vs h=${geo.viewport.h}`)
  assert.ok(geo.confirm.top >= 0 && geo.confirm.bottom <= geo.viewport.h + 0.5, `${label}: confirm off viewport ${JSON.stringify(geo.confirm)} vs h=${geo.viewport.h}`)
}

function assertKettleVisible(rect: { top: number; bottom: number; height: number } | null, viewportH: number, label: string) {
  assert.ok(rect, `${label}: kettle missing`)
  const visible = Math.min(rect!.bottom, viewportH) - Math.max(rect!.top, 0)
  assert.ok(visible + 0.5 >= Math.min(32, rect!.height), `${label}: kettle not visible ${JSON.stringify(rect)} in h=${viewportH}`)
}

try {
  preview = await startIsolatedPreview({ repoRoot, hostname: '127.0.0.1', port: 0 })
  assert.equal(preview.fixtureSha256, TODOMVC_SHA256, 'TodoMVC Harbor fixture SHA-256 mismatch; refusing to proceed')
  assert.equal(sha256Text(preview.originalText), TODOMVC_SHA256)
  const originalDoc = parseDesignDocument(preview.originalText)
  assert.equal(isV2Document(originalDoc), true)
  const sourceBytes = new TextEncoder().encode(preview.originalText)

  // Candidate A: compact kettle card gap/padding from sm to xs only.
  const builtA = await buildPatchCandidateFile(
    sourceBytes,
    'screen-all',
    [{ op: 'update', targetId: 'all-row-kettle', props: { gap: 'xs', padding: 'xs' } }],
    '收紧 kettle 任务行内边距与间距'
  )
  // Candidate B: enhance kettle row Done badge only.
  const builtB = await buildPatchCandidateFile(
    sourceBytes,
    'screen-all',
    [{ op: 'update', targetId: 'all-row-kettle-mark', props: { tone: 'success', variant: 'solid', dot: true } }],
    '强化 kettle 行 Done 徽标状态'
  )
  // Negative candidates for scope/version/document rejection checks.
  const outOfScopeSibling = await buildPatchCandidateFile(
    sourceBytes,
    'screen-all',
    [{ op: 'update', targetId: 'all-row-atlas', props: { gap: 'xs' } }],
    '越界改动 atlas 任务行'
  )
  const outOfScopeMixed = await buildPatchCandidateFile(
    sourceBytes,
    'screen-all',
    [
      { op: 'update', targetId: 'all-row-kettle', props: { gap: 'xs' } },
      { op: 'update', targetId: 'all-row-atlas-mark', props: { variant: 'solid' } }
    ],
    '同时改动 kettle 与 atlas'
  )
  const otherScreen = await buildPatchCandidateFile(
    sourceBytes,
    'screen-completed',
    [{ op: 'update', targetId: 'completed-row-kettle', props: { gap: 'xs' } }],
    '指向 Completed 画板'
  )

  const candAPath = join(tmp, 'kettle-compact-a.odesign-candidate.json')
  const candBPath = join(tmp, 'kettle-badge-b.odesign-candidate.json')
  const longAName = 'very-long-candidate-name-that-must-ellipsis-in-narrow-ab-loader-slot-a.odesign-candidate.json'
  const longAPath = join(tmp, longAName)
  const wrongDocPath = join(tmp, 'wrong-doc.odesign-candidate.json')
  const stalePath = join(tmp, 'stale.odesign-candidate.json')
  const siblingPath = join(tmp, 'out-of-scope-sibling.odesign-candidate.json')
  const mixedPath = join(tmp, 'out-of-scope-mixed.odesign-candidate.json')
  const otherScreenPath = join(tmp, 'other-screen.odesign-candidate.json')
  const corruptPath = join(tmp, 'corrupt.odesign-candidate.json')

  await Bun.write(candAPath, builtA.json)
  await Bun.write(candBPath, builtB.json)
  await Bun.write(longAPath, builtA.json)
  await Bun.write(wrongDocPath, `${JSON.stringify({ ...builtA.candidate, documentId: 'other-design-doc' }, null, 2)}\n`)
  await Bun.write(stalePath, `${JSON.stringify({ ...builtA.candidate, baseSha256: '0'.repeat(64) }, null, 2)}\n`)
  await Bun.write(siblingPath, outOfScopeSibling.json)
  await Bun.write(mixedPath, outOfScopeMixed.json)
  await Bun.write(otherScreenPath, otherScreen.json)
  await Bun.write(corruptPath, '{ broken json')

  const harborPath = join(repoRoot, 'examples', 'todomvc-harbor.odesign')
  const cliA = await cliValidateAgainst(candAPath, harborPath)
  const cliB = await cliValidateAgainst(candBPath, harborPath)
  assert.equal(cliA.kind, 'candidate')
  assert.equal(cliA.verifiedAgainstSource, true)
  assert.equal(cliA.documentId, 'todomvc-harbor-list')
  assert.equal(cliA.targetScreenId, 'screen-all')
  assert.equal(cliB.documentId, cliA.documentId)
  assert.ok(cliA.affectedNodeIds?.includes('all-row-kettle'))
  assert.ok(cliB.affectedNodeIds?.includes('all-row-kettle-mark'))
  assert.ok((cliA.changeDescriptions?.length ?? 0) > 0)
  assert.ok((cliB.changeDescriptions?.length ?? 0) > 0)
  await assertCliValidateFails(wrongDocPath, harborPath)
  await assertCliValidateFails(stalePath, harborPath)
  console.log('0. CLI validate --against: A/B match Harbor document/version; wrong-doc and stale fail')

  browser = await chromium.launch({
    executablePath: process.env.CHROMIUM_EXECUTABLE,
    headless: true
  })
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2 })
  page.setDefaultTimeout(8000)
  const pageErrors: string[] = []
  page.on('pageerror', (error: Error) => pageErrors.push(error.message))

  await page.goto(preview.url)
  assert.equal(page.url().startsWith('http://127.0.0.1:'), true)
  assert.equal(await liveFrame(page).evaluate(() => self.origin), 'null')

  const ui = page.frameLocator('[data-role="preview-frame"]')
  const stage = ui.locator('[data-role="stage"]')
  const inspector = ui.locator('[data-role="inspector"]')
  const abSheet = ui.locator('[data-role="ab-review-sheet"]')
  const fileA = ui.locator('[data-ab="file-a"]')
  const fileB = ui.locator('[data-ab="file-b"]')
  const chooseA = ui.locator('[data-ab="choose-a"]')
  const chooseB = ui.locator('[data-ab="choose-b"]')
  const chooseNeither = ui.locator('[data-ab="choose-neither"]')
  const rationaleInput = ui.locator('[data-ab="rationale"]')
  const decisionSummary = ui.locator('[data-ab="decision-summary"]')
  const cancelBtn = ui.locator('[data-ab="cancel"]')
  const confirmBtn = ui.locator('[data-ab="confirm"]')

  await stage.locator('.artboard--v2[data-screen-id="screen-all"]').waitFor({ state: 'visible' })

  // 0. No selection -> no fake anchor / no A/B launch button visible.
  assert.equal(await inspector.isVisible(), false)
  assert.equal(await abSheet.isVisible(), false)
  assert.equal(await ui.locator('[data-inspector="open-ab-review"]').isVisible(), false)

  async function selectKettleCardAndOpenAb() {
    await ui.locator('[data-role="mode-pick"]').click()
    await stage.locator('[data-element-id="all-row-kettle-copy"]').click()
    await inspector.waitFor({ state: 'visible' })
    const pathKettle = inspector.locator('[data-inspector-ancestor="all-row-kettle"]')
    await pathKettle.waitFor({ state: 'visible' })
    await pathKettle.press('Enter')
    assert.match(await inspector.locator('[data-inspector="selection-name"]').innerText(), /卡片 · 任务行 · Rinse the camping kettle/)
    await inspector.locator('[data-inspector="open-ab-review"]').click()
    await abSheet.waitFor({ state: 'visible' })
    await waitLayout(page)
  }

  // 1. 1440px wide: rejections, side-by-side preview, mouse+keyboard choice, rationale, candidate replacement reset, cancel zero-write.
  await selectKettleCardAndOpenAb()
  assert.match(await ui.locator('[data-ab="scope-badge"]').innerText(), /画板：All · 选区：卡片 · 任务行 · Rinse the camping kettle/)
  assert.doesNotMatch(await ui.locator('[data-ab="scope-badge"]').innerText(), /all-row-kettle|todomvc-harbor-list/)
  assert.match(await ui.locator('[data-ab="evidence-scope"]').innerText(), /打开预览不是自动验收/)
  assertIdleLoader(await loaderChrome(page, 'a'), 'a')
  assertIdleLoader(await loaderChrome(page, 'b'), 'b')

  // Reject wrong doc, stale, out-of-scope sibling, mixed, other screen, corrupt JSON
  await pickFileByKeyboard(page, fileA, wrongDocPath)
  await ui.locator('[data-ab="slot-status-a"]').filter({ hasText: '不属于当前打开的设计稿' }).waitFor()
  {
    const checks = await slotChecks(page, 'a')
    assert.equal(checks.find((item) => item.id === 'same_document')?.state, 'failed')
    assert.equal(checks.find((item) => item.id === 'same_version')?.state, 'unrun')
    assert.equal(checks.find((item) => item.id === 'same_selection')?.state, 'unrun')
    assert.equal(checks.some((item) => item.state === 'passed'), false)
    assert.equal((await ui.locator('[data-ab="slot-status-a"]').innerText()).includes('检查已通过'), false)
    assertIdleLoader(await loaderChrome(page, 'a'), 'a')
  }
  assert.equal(await confirmBtn.isDisabled(), true)

  await pickFile(page, fileA, stalePath)
  await ui.locator('[data-ab="slot-status-a"]').filter({ hasText: '不是生成此候选时的版本' }).waitFor()
  {
    const checks = await slotChecks(page, 'a')
    assert.equal(checks.find((item) => item.id === 'same_document')?.state, 'passed')
    assert.equal(checks.find((item) => item.id === 'same_version')?.state, 'failed')
    assert.equal(checks.find((item) => item.id === 'same_selection')?.state, 'unrun')
    assert.equal((await ui.locator('[data-ab="slot-status-a"]').innerText()).includes('检查已通过'), false)
  }
  assert.equal(await confirmBtn.isDisabled(), true)

  await pickFile(page, fileA, siblingPath)
  await ui.locator('[data-ab="slot-status-a"]').filter({ hasText: '选区之外' }).waitFor()
  {
    const checks = await slotChecks(page, 'a')
    assert.equal(checks.find((item) => item.id === 'same_document')?.state, 'passed')
    assert.equal(checks.find((item) => item.id === 'same_version')?.state, 'passed')
    assert.equal(checks.find((item) => item.id === 'same_selection')?.state, 'failed')
    assert.equal((await ui.locator('[data-ab="slot-status-a"]').innerText()).includes('检查已通过'), false)
  }
  assert.equal(await confirmBtn.isDisabled(), true)

  await pickFile(page, fileA, mixedPath)
  await ui.locator('[data-ab="slot-status-a"]').filter({ hasText: '选区之外' }).waitFor()
  assert.equal(await confirmBtn.isDisabled(), true)

  await pickFile(page, fileA, otherScreenPath)
  await ui.locator('[data-ab="slot-status-a"]').filter({ hasText: '其他画板' }).waitFor()
  assert.equal(await confirmBtn.isDisabled(), true)

  await pickFile(page, fileA, corruptPath)
  await ui.locator('[data-ab="slot-status-a"]').filter({ hasText: '格式无效' }).waitFor()
  assert.equal(await confirmBtn.isDisabled(), true)
  assert.equal((await edits(page)).length, 0)

  // Load valid A and try out-of-scope on B -> B rejected, decision controls stay disabled
  await pickFile(page, fileA, candAPath)
  await ui.locator('[data-ab="slot-status-a"]').filter({ hasText: '同稿、同版、同选区检查已通过' }).waitFor()
  {
    const chromeA = await loaderChrome(page, 'a')
    assertLoadedLoader(chromeA, 'a', 'kettle-compact-a.odesign-candidate.json')
    const editsBeforeCancelBrowse = (await edits(page)).length
    await dispatchEmptyFileChange(page, 'a')
    await waitLayout(page)
    assertLoadedLoader(await loaderChrome(page, 'a'), 'a', 'kettle-compact-a.odesign-candidate.json')
    assert.match(await ui.locator('[data-ab="slot-status-a"]').innerText(), /检查已通过/)
    assert.equal((await edits(page)).length, editsBeforeCancelBrowse)
  }
  await pickFile(page, fileB, siblingPath)
  await ui.locator('[data-ab="slot-status-b"]').filter({ hasText: '选区之外' }).waitFor()
  assert.equal(await chooseA.isDisabled(), true)
  assert.equal(await confirmBtn.isDisabled(), true)
  assert.equal((await ui.locator('[data-ab="slot-status-b"]').innerText()).includes('检查已通过'), false)
  assertIdleLoader(await loaderChrome(page, 'b'), 'b')
  assertLoadedLoader(await loaderChrome(page, 'a'), 'a', 'kettle-compact-a.odesign-candidate.json')

  // Load valid B -> both ready side-by-side at 1440px
  await pickFile(page, fileB, candBPath)
  await ui.locator('[data-ab="slot-status-b"]').filter({ hasText: '同稿、同版、同选区检查已通过' }).waitFor()
  await waitLayout(page)
  await waitLayout(page)
  assertLoadedLoader(await loaderChrome(page, 'a'), 'a', 'kettle-compact-a.odesign-candidate.json')
  assertLoadedLoader(await loaderChrome(page, 'b'), 'b', 'kettle-badge-b.odesign-candidate.json')

  const wideGeo = await abGeometry(page)
  assertActionsInViewport(wideGeo, '1440 side-by-side')
  assert.equal(wideGeo.narrowAttr, 'false')
  assert.equal(wideGeo.viewAttr, 'split')
  assert.equal(wideGeo.splitVisible, true)
  assert.equal(wideGeo.colA.hidden, false)
  assert.equal(wideGeo.colB.hidden, false)
  assert.ok(
    wideGeo.colB.x > wideGeo.colA.x + wideGeo.colA.w * 0.4,
    `1440 must be side-by-side: A=${JSON.stringify(wideGeo.colA)} B=${JSON.stringify(wideGeo.colB)}`
  )
  assertKettleVisible(wideGeo.kettleA, wideGeo.viewport.h, '1440 kettle A')
  assertKettleVisible(wideGeo.kettleB, wideGeo.viewport.h, '1440 kettle B')
  assert.equal(wideGeo.kettleA?.gap, 'xs')
  assert.equal(wideGeo.kettleA?.padding, 'xs')
  assert.equal(wideGeo.kettleA?.highlighted, true)
  assert.equal(wideGeo.markA?.variant, 'outline')
  assert.equal(wideGeo.kettleB?.gap, 'sm')
  assert.equal(wideGeo.kettleB?.padding, 'sm')
  assert.equal(wideGeo.markB?.variant, 'solid')
  assert.equal(wideGeo.markB?.tone, 'success')
  assert.equal(wideGeo.markB?.highlighted, true)
  assert.equal(wideGeo.atlasHighlightedA, false)
  assert.equal(wideGeo.atlasHighlightedB, false)
  assert.equal(wideGeo.tabsInert, true)
  assert.equal(wideGeo.modeInert, true)
  assert.equal(wideGeo.confirm.disabled, true)
  assert.equal((await edits(page)).length, 0)
  {
    const checksAState = await slotChecks(page, 'a')
    const checksBState = await slotChecks(page, 'b')
    assert.equal(checksAState.every((item) => item.state === 'passed'), true)
    assert.equal(checksBState.every((item) => item.state === 'passed'), true)
    assert.deepEqual(checksAState.map((item) => item.text), ['同稿：通过', '同版：通过', '同选区：通过'])
    const diffA = await ui.locator('[data-ab="diff-a"] li').allTextContents()
    const diffB = await ui.locator('[data-ab="diff-b"] li').allTextContents()
    assert.deepEqual(diffA, cliA.changeDescriptions)
    assert.deepEqual(diffB, cliB.changeDescriptions)
    const statusA = await ui.locator('[data-ab="slot-status-a"]').innerText()
    const statusB = await ui.locator('[data-ab="slot-status-b"]').innerText()
    assert.equal(statusA.includes(builtA.candidate.summary ?? '___'), false)
    assert.equal(statusB.includes(builtB.candidate.summary ?? '___'), false)
  }

  // Read-only preview click does not navigate or write
  await ui.locator('[data-ab="stage-a"] [data-element-id="all-filter-active"]').click()
  assert.equal(await ui.locator('[data-role="screen-tabs"] [aria-current="page"]').innerText(), 'All')
  assert.equal((await edits(page)).length, 0)

  // Mouse select A + enter optional rationale -> displayed in review, zero writes
  await ui.locator('[data-ab="option-a"]').click()
  assert.equal(await chooseA.isChecked(), true)
  assert.equal(await confirmBtn.isDisabled(), false)
  await rationaleInput.fill('A 紧凑利于扫读，B 强调完成态')
  assert.match(await decisionSummary.innerText(), /当前选择：接受方案 A/)
  assert.match(await decisionSummary.innerText(), /A 紧凑利于扫读，B 强调完成态/)
  assert.equal((await edits(page)).length, 0)
  await capture(page, '01-1440-ab-side-by-side.png')

  // Keyboard switch A -> B -> neither
  await chooseA.focus()
  await page.keyboard.press('ArrowRight')
  assert.equal(await chooseB.isChecked(), true)
  assert.match(await decisionSummary.innerText(), /当前选择：接受方案 B/)
  assert.match(await decisionSummary.innerText(), /A 紧凑利于扫读，B 强调完成态/)
  assert.equal(await confirmBtn.isDisabled(), false)
  assert.equal((await edits(page)).length, 0)

  await page.keyboard.press('ArrowRight')
  assert.equal(await chooseNeither.isChecked(), true)
  assert.match(await decisionSummary.innerText(), /当前选择：退回两案/)
  assert.match(await decisionSummary.innerText(), /A 紧凑利于扫读，B 强调完成态/)
  assert.equal(await confirmBtn.isDisabled(), true)
  assert.equal((await edits(page)).length, 0)

  // Changing a candidate resets previous decision (cannot commit old choice!)
  await ui.locator('[data-ab="option-a"]').click()
  assert.equal(await chooseA.isChecked(), true)
  await pickFile(page, fileB, candBPath)
  await ui.locator('[data-ab="slot-status-b"]').filter({ hasText: '同稿、同版、同选区检查已通过' }).waitFor()
  assert.equal(await chooseA.isChecked(), false)
  assert.equal(await confirmBtn.isDisabled(), true)

  // Error replace must drop old pass chrome; then restore A
  await pickFile(page, fileA, stalePath)
  await ui.locator('[data-ab="slot-status-a"]').filter({ hasText: '不是生成此候选时的版本' }).waitFor()
  assert.equal((await ui.locator('[data-ab="slot-status-a"]').innerText()).includes('检查已通过'), false)
  assertIdleLoader(await loaderChrome(page, 'a'), 'a')
  assertLoadedLoader(await loaderChrome(page, 'b'), 'b', 'kettle-badge-b.odesign-candidate.json')
  await pickFile(page, fileA, candAPath)
  await ui.locator('[data-ab="slot-status-a"]').filter({ hasText: '同稿、同版、同选区检查已通过' }).waitFor()
  assertLoadedLoader(await loaderChrome(page, 'a'), 'a', 'kettle-compact-a.odesign-candidate.json')

  // Original view toggle works and returns to split
  await ui.locator('[data-ab="view-original"]').click()
  await waitLayout(page)
  assert.equal(await ui.locator('[data-ab="col-original"]').isVisible(), true)
  await ui.locator('[data-ab="view-split"]').click()
  await waitLayout(page)

  // Cancel writes nothing
  await cancelBtn.click()
  await abSheet.waitFor({ state: 'hidden' })
  assert.equal((await edits(page)).length, 0)
  console.log('1. 1440×900: rejections, side-by-side A/B, mouse+keyboard choices, rationale, replace-reset, cancel zero-write')

  // 2. 520px and 680px narrow viewports: in-place A/B switching, context preserved, actions reachable, zero writes
  for (const width of ['520', '680'] as const) {
    await page.locator(`#chrome [data-width="${width}"]`).click()
    await waitLayout(page)
    await inspector.locator('[data-inspector="open-ab-review"]').click()
    await abSheet.waitFor({ state: 'visible' })
    await pickFile(page, fileA, width === '520' ? longAPath : candAPath)
    await ui.locator('[data-ab="slot-status-a"]').filter({ hasText: '同稿、同版、同选区检查已通过' }).waitFor()
    await pickFile(page, fileB, candBPath)
    await ui.locator('[data-ab="slot-status-b"]').filter({ hasText: '同稿、同版、同选区检查已通过' }).waitFor()
    await waitLayout(page)
    await waitLayout(page)
    assertLoadedLoader(
      await loaderChrome(page, 'a'),
      'a',
      width === '520' ? longAName : 'kettle-compact-a.odesign-candidate.json'
    )
    assertLoadedLoader(await loaderChrome(page, 'b'), 'b', 'kettle-badge-b.odesign-candidate.json')
    // Toggle to A in-place
    await ui.locator('[data-ab="view-a"]').click()
    await waitLayout(page)
    const geoA = await abGeometry(page)
    assert.equal(geoA.viewport.w, Number(width))
    assert.equal(geoA.narrowAttr, 'true')
    assert.equal(geoA.splitVisible, false)
    assert.equal(geoA.viewAVisible, true)
    assert.equal(geoA.viewBVisible, true)
    assert.match(geoA.scopeBadge, /All.*Rinse the camping kettle/)
    assertActionsInViewport(geoA, `${width} view-a`)
    assert.equal(geoA.colA.hidden, false)
    assert.equal(geoA.colB.hidden, true)
    assertKettleVisible(geoA.kettleA, geoA.viewport.h, `${width} kettle A`)
    assert.equal(geoA.kettleA?.gap, 'xs')
    assert.equal(geoA.kettleA?.padding, 'xs')
    if (width === '520') await capture(page, '02-520-ab-slot-a.png')

    // Toggle to B in-place (same slot, kettle stays aligned)
    await ui.locator('[data-ab="view-b"]').click()
    await waitLayout(page)
    const geoB = await abGeometry(page)
    assertActionsInViewport(geoB, `${width} view-b`)
    assert.equal(geoB.colA.hidden, true)
    assert.equal(geoB.colB.hidden, false)
    assertKettleVisible(geoB.kettleB, geoB.viewport.h, `${width} kettle B`)
    assert.equal(geoB.markB?.variant, 'solid')
    assert.equal(geoB.markB?.tone, 'success')
    assert.ok(
      Math.abs((geoB.kettleB?.top ?? 0) - (geoA.kettleA?.top ?? 0)) < 48,
      `${width}: in-place toggle must keep kettle aligned, topA=${geoA.kettleA?.top} topB=${geoB.kettleB?.top}`
    )

    // Keyboard select B + rationale + neither at narrow width
    await chooseA.focus()
    await page.keyboard.press('Space')
    assert.equal(await chooseA.isChecked(), true)
    await page.keyboard.press('ArrowRight')
    assert.equal(await chooseB.isChecked(), true)
    await rationaleInput.fill(`窄窗 ${width} 评审：倾向 B`)
    assert.match(await decisionSummary.innerText(), new RegExp(`窄窗 ${width} 评审：倾向 B`))
    if (width === '520') await capture(page, '03-520-ab-slot-b.png')
    if (width === '680') await capture(page, '04-680-ab-slot-b.png')

    await chooseB.focus()
    await page.keyboard.press('ArrowRight')
    assert.equal(await chooseNeither.isChecked(), true)
    assert.equal(await confirmBtn.isDisabled(), true)

    await cancelBtn.click()
    await abSheet.waitFor({ state: 'hidden' })
    assert.equal((await edits(page)).length, 0)
  }
  await page.locator('#chrome [data-width="wide"]').click()
  await waitLayout(page)
  console.log('2. 520px & 680px: in-place A/B toggle, selection context preserved, confirm/cancel reachable, keyboard & zero-write')

  // 3. External update invalidates active A/B review & blocks committing old choice
  await inspector.locator('[data-inspector="open-ab-review"]').click()
  await abSheet.waitFor({ state: 'visible' })
  await pickFile(page, fileA, candAPath)
  await ui.locator('[data-ab="slot-status-a"]').filter({ hasText: '同稿、同版、同选区检查已通过' }).waitFor()
  await pickFile(page, fileB, candBPath)
  await ui.locator('[data-ab="slot-status-b"]').filter({ hasText: '同稿、同版、同选区检查已通过' }).waitFor()
  await ui.locator('[data-ab="option-a"]').click()
  assert.equal(await confirmBtn.isDisabled(), false)

  await page.locator('[data-host="external"]').click()
  await ui.locator('[data-ab="guard"]').waitFor({ state: 'visible' })
  assert.equal(await confirmBtn.isDisabled(), true)
  assert.equal((await edits(page)).length, 0)
  await cancelBtn.click()
  await abSheet.waitFor({ state: 'hidden' })

  // Reset back to clean Harbor snapshot
  const readyBeforeReset1 = await readyCount(page)
  await page.locator('[data-host="reset"]').click()
  await waitFrameReady(page, readyBeforeReset1)
  await stage.locator('.artboard--v2[data-screen-id="screen-all"]').waitFor({ state: 'visible' })

  // Dirty buffer guard blocks loading in A/B review
  await ui.locator('[data-role="mode-pick"]').click()
  await stage.locator('[data-element-id="all-row-kettle-copy"]').click()
  await inspector.locator('[data-inspector-ancestor="all-row-kettle"]').press('Enter')
  await inspector.locator('[data-card-density="spacious"]').click()
  const editsBeforeDirty = (await edits(page)).length
  await inspector.locator('[data-inspector="props-confirm"]').click()
  await waitEdits(page, editsBeforeDirty)
  await inspector.locator('[data-inspector="open-ab-review"]').click()
  await abSheet.waitFor({ state: 'visible' })
  await ui.locator('[data-ab="guard"]').filter({ hasText: '未保存修改' }).waitFor()
  assert.equal(await fileA.isDisabled(), true)
  assert.equal(await fileB.isDisabled(), true)
  assert.equal(await confirmBtn.isDisabled(), true)
  await cancelBtn.click()
  await abSheet.waitFor({ state: 'hidden' })
  console.log('3. External update and dirty buffer block loading/committing stale A/B choices')

  // Reset to clean Harbor snapshot for explicit Confirm A test
  const readyBeforeConfirmA = await readyCount(page)
  await page.locator('[data-host="reset"]').click()
  await waitFrameReady(page, readyBeforeConfirmA)
  await stage.locator('.artboard--v2[data-screen-id="screen-all"]').waitFor({ state: 'visible' })

  // 4. Confirm A: exactly one versioned applyEdit, only A written, B not merged, rationale not written
  await selectKettleCardAndOpenAb()
  await pickFile(page, fileA, candAPath)
  await ui.locator('[data-ab="slot-status-a"]').filter({ hasText: '同稿、同版、同选区检查已通过' }).waitFor()
  await pickFile(page, fileB, candBPath)
  await ui.locator('[data-ab="slot-status-b"]').filter({ hasText: '同稿、同版、同选区检查已通过' }).waitFor()
  await ui.locator('[data-ab="option-a"]').click()
  await rationaleInput.fill('选 A：更紧凑且保持原徽标')
  const editsBeforeA = (await edits(page)).length
  await confirmBtn.click()
  await waitEdits(page, editsBeforeA)
  await abSheet.waitFor({ state: 'hidden' })

  const allEditsAfterA = await edits(page)
  assert.equal(allEditsAfterA.length, editsBeforeA + 1, 'Confirm A must trigger exactly one applyEdit')
  const editA = allEditsAfterA[allEditsAfterA.length - 1]
  assert.equal(editA.baseVersion, 1)
  assert.equal((editA.text ?? '').includes('选 A：更紧凑且保持原徽标'), false, 'rationale must not be written into .odesign')
  const docAfterA = parseDesignDocument(editA.text ?? '') as DesignDocumentV2
  const kettleAfterA = findNodeInScreen(docAfterA.screens[0], 'all-row-kettle')
  const markAfterA = findNodeInScreen(docAfterA.screens[0], 'all-row-kettle-mark')
  const atlasAfterA = findNodeInScreen(docAfterA.screens[0], 'all-row-atlas')
  assert.equal(kettleAfterA?.node.kind === 'card' && kettleAfterA.node.gap, 'xs')
  assert.equal(kettleAfterA?.node.kind === 'card' && kettleAfterA.node.padding, 'xs')
  assert.equal(markAfterA?.node.kind === 'badge' && markAfterA.node.variant, 'outline')
  assert.equal(markAfterA?.node.kind === 'badge' && markAfterA.node.tone, 'neutral')
  assert.equal(atlasAfterA?.node.kind === 'card' && atlasAfterA.node.gap, 'sm')
  assert.deepEqual(docAfterA.screens[1], (originalDoc as DesignDocumentV2).screens[1])
  assert.deepEqual(docAfterA.screens[2], (originalDoc as DesignDocumentV2).screens[2])

  // Simulated Save + Reopen keeps A
  await page.locator('[data-host="save"]').click()
  await page.waitForFunction(() => window.__previewHost.lastEdit === 'saved')
  const readyBeforeReopenA = await readyCount(page)
  await page.locator('[data-host="reopen"]').click()
  await waitFrameReady(page, readyBeforeReopenA)
  await stage.locator('.artboard--v2[data-screen-id="screen-all"]').waitFor({ state: 'visible' })
  assert.equal(await stage.locator('[data-element-id="all-row-kettle"]').getAttribute('data-gap'), 'xs')
  assert.equal(await stage.locator('[data-element-id="all-row-kettle"]').getAttribute('data-padding'), 'xs')
  assert.equal(await stage.locator('[data-element-id="all-row-kettle-mark"]').getAttribute('data-variant'), 'outline')
  await capture(page, '05-1440-after-confirm-a.png')
  console.log('4. Confirm A: single versioned applyEdit, only A applied, B not merged, rationale not persisted, Save+Reopen preserved')

  // 5. Reset & Confirm B: exactly one versioned applyEdit, only B written, A not merged, rationale not written
  const readyBeforeConfirmB = await readyCount(page)
  await page.locator('[data-host="reset"]').click()
  await waitFrameReady(page, readyBeforeConfirmB)
  await stage.locator('.artboard--v2[data-screen-id="screen-all"]').waitFor({ state: 'visible' })

  await selectKettleCardAndOpenAb()
  await pickFile(page, fileA, candAPath)
  await ui.locator('[data-ab="slot-status-a"]').filter({ hasText: '同稿、同版、同选区检查已通过' }).waitFor()
  await pickFile(page, fileB, candBPath)
  await ui.locator('[data-ab="slot-status-b"]').filter({ hasText: '同稿、同版、同选区检查已通过' }).waitFor()
  await chooseA.focus()
  await page.keyboard.press('Space')
  await page.keyboard.press('ArrowRight')
  assert.equal(await chooseB.isChecked(), true)
  await rationaleInput.fill('选 B：强化完成徽标')
  const editsBeforeB = (await edits(page)).length
  await confirmBtn.click()
  await waitEdits(page, editsBeforeB)
  await abSheet.waitFor({ state: 'hidden' })

  const allEditsAfterB = await edits(page)
  assert.equal(allEditsAfterB.length, editsBeforeB + 1, 'Confirm B must trigger exactly one applyEdit')
  const editB = allEditsAfterB[allEditsAfterB.length - 1]
  assert.equal(editB.baseVersion, 1)
  assert.equal((editB.text ?? '').includes('选 B：强化完成徽标'), false, 'rationale must not be written into .odesign')
  const docAfterB = parseDesignDocument(editB.text ?? '') as DesignDocumentV2
  const kettleAfterB = findNodeInScreen(docAfterB.screens[0], 'all-row-kettle')
  const markAfterB = findNodeInScreen(docAfterB.screens[0], 'all-row-kettle-mark')
  const atlasMarkAfterB = findNodeInScreen(docAfterB.screens[0], 'all-row-atlas-mark')
  assert.equal(kettleAfterB?.node.kind === 'card' && kettleAfterB.node.gap, 'sm')
  assert.equal(kettleAfterB?.node.kind === 'card' && kettleAfterB.node.padding, 'sm')
  assert.equal(markAfterB?.node.kind === 'badge' && markAfterB.node.variant, 'solid')
  assert.equal(markAfterB?.node.kind === 'badge' && markAfterB.node.tone, 'success')
  assert.equal(markAfterB?.node.kind === 'badge' && markAfterB.node.dot, true)
  assert.equal(atlasMarkAfterB?.node.kind === 'badge' && atlasMarkAfterB.node.variant, 'outline')
  assert.deepEqual(docAfterB.screens[1], (originalDoc as DesignDocumentV2).screens[1])
  assert.deepEqual(docAfterB.screens[2], (originalDoc as DesignDocumentV2).screens[2])

  await page.locator('[data-host="save"]').click()
  await page.waitForFunction(() => window.__previewHost.lastEdit === 'saved')
  const readyBeforeReopenB = await readyCount(page)
  await page.locator('[data-host="reopen"]').click()
  await waitFrameReady(page, readyBeforeReopenB)
  await stage.locator('.artboard--v2[data-screen-id="screen-all"]').waitFor({ state: 'visible' })
  assert.equal(await stage.locator('[data-element-id="all-row-kettle-mark"]').getAttribute('data-variant'), 'solid')
  assert.equal(await stage.locator('[data-element-id="all-row-kettle-mark"]').getAttribute('data-tone'), 'success')
  assert.equal(await stage.locator('[data-element-id="all-row-kettle"]').getAttribute('data-gap'), 'sm')
  // Navigation intact after reopen
  await stage.locator('[data-element-id="all-filter-completed"]').click()
  assert.equal(await ui.locator('[data-role="screen-tabs"] [aria-current="page"]').innerText(), 'Completed')
  await stage.locator('[data-element-id="completed-filter-all"]').click()
  assert.equal(await ui.locator('[data-role="screen-tabs"] [aria-current="page"]').innerText(), 'All')
  await capture(page, '06-1440-after-confirm-b.png')
  console.log('5. Confirm B: single versioned applyEdit, only B applied, A not merged, navigation & Save+Reopen preserved')

  // 6. Legacy single-candidate flow regression (compare + cancel zero-write)
  const readyBeforeSingle = await readyCount(page)
  await page.locator('[data-host="reset"]').click()
  await waitFrameReady(page, readyBeforeSingle)
  await stage.locator('.artboard--v2[data-screen-id="screen-all"]').waitFor({ state: 'visible' })
  const editsBeforeSingle = (await edits(page)).length
  await ui.locator('[data-role="open-candidate"]').click()
  await ui.locator('[data-role="candidate-sheet"]').waitFor({ state: 'visible' })
  await pickFile(page, ui.locator('[data-candidate="file"]'), candAPath)
  await ui.locator('[data-candidate="status"]').filter({ hasText: '候选已就绪' }).waitFor()
  await ui.locator('[data-candidate="view-split"]').click()
  await ui.locator('[data-candidate="before-stage"] .artboard--v2').waitFor({ state: 'visible' })
  await ui.locator('[data-candidate="cancel"]').click()
  await ui.locator('[data-candidate="status"]').filter({ hasText: '已取消候选预览' }).waitFor()
  await ui.locator('[data-role="close-candidate"]').click()
  await ui.locator('[data-role="candidate-sheet"]').waitFor({ state: 'hidden' })
  assert.equal((await edits(page)).length, editsBeforeSingle)
  console.log('6. Legacy single-candidate flow (split preview + cancel zero-write) intact')

  // 7. Source fixture unchanged & zero page errors
  const sourceStill = createHash('sha256')
    .update(Buffer.from(await Bun.file(preview.fixturePath).arrayBuffer()))
    .digest('hex')
  assert.equal(sourceStill, TODOMVC_SHA256, 'TodoMVC Harbor fixture must remain unmodified')
  assert.deepEqual(pageErrors, [])
  console.log(`7. Source fixture SHA-256 unchanged. Chromium ${browser.version()}, page errors 0.`)
} finally {
  await browser?.close()
  preview?.stop()
  await rm(tmp, { recursive: true, force: true })
}
