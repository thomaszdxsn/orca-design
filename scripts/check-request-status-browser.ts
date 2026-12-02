// Isolated Chromium check for change-request status: 「提修改」success status must match
// current version / selection / intent. Dirty buffer withdraws it; preview/cancel do not.
// Uses the default isolated host (real editor/main.ts, 127.0.0.1, sandbox="allow-scripts").
// Host Save / Save As are simulated. Real Orca desktop, native dialogs, and Bot send are not this check.
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { createRequire } from 'node:module'
import { mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import type { Browser, BrowserType, Page } from 'playwright'
import { CHANGE_REQUEST_SUFFIX } from '../editor/change-request'
import { SAVED_CHANGE_REQUEST_STATUS } from '../editor/inspector-ui'
import {
  startIsolatedPreview,
  TODOMVC_SHA256,
  sha256Text,
  type IsolatedPreviewServer
} from '../preview/isolated-host'

const INTENT = '把 kettle 这一行任务卡片调得更紧凑'

type Evidence = {
  type: string
  text?: string
  suggestedName?: string
  data?: string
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

const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT_MODULE ?? 'playwright') as {
  chromium: BrowserType
}

const screenshotDir = process.env.SCREENSHOT_DIR
if (screenshotDir) {
  await mkdir(screenshotDir, { recursive: true })
}

const repoRoot = join(import.meta.dir, '..')
let preview: IsolatedPreviewServer | undefined
let browser: Browser | undefined

async function capture(page: Page, filename: string) {
  if (!screenshotDir) return
  await page.screenshot({ path: join(screenshotDir, filename) })
}

async function waitLayout(page: Page) {
  await page.frames()[1].evaluate(() => {
    const { promise, resolve } = Promise.withResolvers<void>()
    requestAnimationFrame(() => requestAnimationFrame(() => resolve()))
    return promise
  })
}

function readyCount(page: Page) {
  return page.evaluate(() => window.evidence.filter((item) => item.type === 'ready').length)
}

async function waitFrameReady(page: Page, previousReady: number) {
  await page.waitForFunction((count) => window.evidence.filter((item) => item.type === 'ready').length > count, previousReady)
}

async function waitSaveAs(page: Page, previousCount: number) {
  await page.waitForFunction(
    (count) => window.evidence.filter((item) => item.type === 'save-as').length > count,
    previousCount
  )
}

function saveAsList(page: Page) {
  return page.evaluate(() => window.evidence.filter((item) => item.type === 'save-as'))
}

function edits(page: Page) {
  return page.evaluate(() => window.evidence.filter((item) => item.type === 'edit'))
}

try {
  preview = await startIsolatedPreview({ repoRoot, hostname: '127.0.0.1', port: 0 })
  assert.equal(sha256Text(preview.originalText), TODOMVC_SHA256)

  browser = await chromium.launch({
    executablePath: process.env.CHROMIUM_EXECUTABLE,
    headless: true
  })
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2 })
  const page = await context.newPage()
  page.setDefaultTimeout(8000)
  const pageErrors: string[] = []
  page.on('pageerror', (error: Error) => pageErrors.push(error.message))

  await page.goto(preview.url)
  assert.equal(page.url().startsWith('http://127.0.0.1:'), true)
  assert.equal(await page.frames()[1].evaluate(() => self.origin), 'null')

  const ui = page.frameLocator('[data-role="preview-frame"]')
  const stage = ui.locator('[data-role="stage"]')
  const inspector = ui.locator('[data-role="inspector"]')
  const requestStatus = inspector.locator('[data-inspector="request-status"]')
  const requestHint = inspector.locator('[data-inspector="request-hint"]')
  const requestGuard = inspector.locator('[data-inspector="request-guard"]')
  const requestSave = inspector.locator('[data-inspector="request-save"]')
  const requestIntent = inspector.locator('[data-inspector="request-intent"]')
  const kettle = stage.locator('[data-element-id="all-row-kettle"]')
  const kettleCopy = stage.locator('[data-element-id="all-row-kettle-copy"]')
  const pathKettle = inspector.locator('[data-inspector-ancestor="all-row-kettle"]')

  await stage.locator('.artboard--v2[data-screen-id="screen-all"]').waitFor({ state: 'visible' })

  async function pickKettleRow() {
    await ui.locator('[data-role="mode-pick"]').click()
    await kettleCopy.click()
    await inspector.waitFor({ state: 'visible' })
    assert.equal(await inspector.locator('[data-inspector-tab="props"]').getAttribute('aria-selected'), 'true')
    await inspector.locator('[data-inspector="copy-group"]').waitFor({ state: 'visible' })
    await pathKettle.waitFor({ state: 'visible' })
    await pathKettle.press('Enter')
    assert.match(await inspector.locator('[data-inspector="selection-name"]').innerText(), /卡片 · 任务行 · Rinse the camping k/)
    assert.equal(await inspector.locator('[data-inspector-tab="props"]').getAttribute('aria-selected'), 'true')
    await inspector.locator('[data-inspector="card-group"]').waitFor({ state: 'visible' })
    await waitLayout(page)
  }

  async function openRequestTab() {
    await inspector.locator('[data-inspector-tab="request"]').click()
  }

  async function saveRequest(intent = INTENT) {
    await openRequestTab()
    await requestIntent.fill(intent)
    assert.equal(await requestSave.isDisabled(), false)
    const previousCount = (await saveAsList(page)).length
    await requestSave.click()
    await waitSaveAs(page, previousCount)
    const saves = await saveAsList(page)
    const event = saves[previousCount]
    await requestStatus.filter({ hasText: '尚未发送' }).waitFor()
    assert.equal(await requestStatus.innerText(), SAVED_CHANGE_REQUEST_STATUS)
    assert.equal(await requestHint.isVisible(), false)
    return event
  }

  await pickKettleRow()
  const firstSave = await saveRequest()
  const firstSaves = await saveAsList(page)
  assert.equal(firstSaves.length, 1)
  const firstReq = JSON.parse(firstSave?.data ?? '') as {
    baseSha256: string
    targetElementId: string
    targetScreenId: string
    targetLabel: string
    intent: string
  }
  assert.equal(firstReq.baseSha256, TODOMVC_SHA256)
  assert.equal(firstReq.targetElementId, 'all-row-kettle')
  assert.equal(firstReq.targetScreenId, 'screen-all')
  assert.equal(firstReq.targetLabel, '卡片 · 任务行 · Rinse the camping kettle')
  assert.equal(firstReq.targetLabel.includes('…'), false)
  assert.equal(firstReq.intent, INTENT)
  assert.ok((firstSaves[0].suggestedName ?? '').endsWith(CHANGE_REQUEST_SUFFIX))
  await capture(page, '01-request-saved-success.png')
  console.log('1. Harbor All kettle parent row Save As shows success bound to current version/target with full targetLabel')

  await inspector.locator('[data-inspector-tab="props"]').click()
  await inspector.locator('[data-card-density="spacious"]').click()
  await openRequestTab()
  assert.equal(await requestStatus.innerText(), SAVED_CHANGE_REQUEST_STATUS)
  assert.equal(await requestSave.isDisabled(), true)
  await inspector.locator('[data-inspector-tab="props"]').click()
  await page.frames()[1].evaluate(() => {
    const padding = document.querySelector('[data-inspector="card-padding"]') as HTMLSelectElement | null
    const gap = document.querySelector('[data-inspector="card-gap"]') as HTMLSelectElement | null
    padding?.blur()
    gap?.blur()
    const btn = document.querySelector('[data-inspector="props-cancel"]') as HTMLButtonElement | null
    if (!btn || btn.disabled) throw new Error('props-cancel is missing or disabled')
    btn.click()
  })
  await waitLayout(page)
  await openRequestTab()
  assert.equal(await requestStatus.innerText(), SAVED_CHANGE_REQUEST_STATUS)
  assert.equal(await requestSave.isDisabled(), false)
  assert.equal((await edits(page)).length, 0)
  console.log('2. Preview/cancel keep a still-valid success status and do not applyEdit')

  await requestIntent.fill(`${INTENT}（改了意图）`)
  assert.equal(await requestStatus.innerText(), '')
  assert.equal(await requestHint.isVisible(), true)
  await requestIntent.fill(INTENT)
  assert.equal(await requestStatus.innerText(), '')
  assert.equal(await requestHint.isVisible(), true)
  console.log('3. Changing intent withdraws success; restoring intent does not resurrect it')

  await saveRequest()
  await stage.locator('[data-element-id="all-row-atlas-copy"]').click()
  assert.match(await inspector.locator('[data-inspector="selection-name"]').innerText(), /atlas/i)
  await openRequestTab()
  assert.doesNotMatch(await requestStatus.innerText(), /尚未发送|已另存本地修改单/)
  await kettleCopy.click()
  await pathKettle.press('Enter')
  await openRequestTab()
  assert.doesNotMatch(await requestStatus.innerText(), /尚未发送|已另存本地修改单/)
  console.log('4. Switching selection withdraws old success; returning to kettle does not resurrect it')

  await saveRequest()
  await inspector.locator('[data-inspector-tab="props"]').click()
  await inspector.locator('[data-card-density="spacious"]').click()
  await page.frames()[1].evaluate(() => {
    const padding = document.querySelector('[data-inspector="card-padding"]') as HTMLSelectElement | null
    const gap = document.querySelector('[data-inspector="card-gap"]') as HTMLSelectElement | null
    padding?.blur()
    gap?.blur()
    const btn = document.querySelector('[data-inspector="props-confirm"]') as HTMLButtonElement | null
    if (!btn || btn.disabled) throw new Error('props-confirm is missing or disabled')
    btn.click()
  })
  await waitLayout(page)
  assert.equal((await edits(page)).length, 1)
  await openRequestTab()
  await requestGuard.waitFor({ state: 'visible' })
  assert.match(await inspector.locator('[data-inspector="request-guard-text"]').innerText(), /未保存|Cmd\+S|缓冲/)
  assert.doesNotMatch(await requestStatus.innerText(), /尚未发送|已另存本地修改单/)
  assert.equal(await requestHint.isVisible(), true)
  await requestIntent.fill(INTENT)
  assert.equal(await requestSave.isDisabled(), true)
  await capture(page, '02-request-dirty-no-stale-success.png')
  console.log('5. Confirmed inline edit: dirty guard only, no leftover success, Save As disabled')

  await page.locator('[data-host="save"]').click()
  await page.waitForFunction(() => window.__previewHost.lastEdit === 'saved')
  const editedSha = sha256Text(preview.savedText())
  assert.notEqual(editedSha, TODOMVC_SHA256)
  const readyBeforeReopen = await readyCount(page)
  await page.locator('[data-host="reopen"]').click()
  await waitFrameReady(page, readyBeforeReopen)
  await stage.locator('.artboard--v2[data-screen-id="screen-all"]').waitFor({ state: 'visible' })
  await pickKettleRow()
  const freshSave = await saveRequest()
  const allSaves = await saveAsList(page)
  const freshReq = JSON.parse(freshSave?.data ?? '') as {
    baseSha256: string
    targetElementId: string
    targetScreenId: string
    targetLabel: string
    intent: string
  }
  assert.equal(freshReq.baseSha256, editedSha)
  assert.equal(freshReq.targetElementId, 'all-row-kettle')
  assert.equal(freshReq.targetScreenId, 'screen-all')
  assert.equal(freshReq.targetLabel, '卡片 · 任务行 · Rinse the camping kettle')
  assert.equal(freshReq.intent, INTENT)
  assert.equal(JSON.parse(allSaves[0].data ?? '').baseSha256, TODOMVC_SHA256)
  const sourceStill = createHash('sha256')
    .update(Buffer.from(await Bun.file(preview.fixturePath).arrayBuffer()))
    .digest('hex')
  assert.equal(sourceStill, TODOMVC_SHA256, 'source fixture must remain unmodified')
  assert.deepEqual(pageErrors, [])
  await capture(page, '03-request-after-host-save.png')
  console.log(
    `6. Host Save + reopen unlocks a new request bound to new bytes. Chromium ${browser.version()}`
  )
} finally {
  await browser?.close()
  preview?.stop()
}
