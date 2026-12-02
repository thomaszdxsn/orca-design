// Isolated Chromium check for Web preview manual change-request handoff.
// Uses the default isolated host (real editor/main.ts, 127.0.0.1, sandbox="allow-scripts").
// Explicit parent downloads of the original .odesign-request.json + matching saved .odesign copy.
// Simulated host only. Not Orca desktop, native dialogs, Bot send, or HTTP file APIs.
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { createRequire } from 'node:module'
import { copyFile, mkdir, mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Browser, BrowserType, Download, Locator, Page } from 'playwright'
import { CHANGE_REQUEST_SUFFIX, parseChangeRequestBytes } from '../editor/change-request'
import { SAVED_CHANGE_REQUEST_STATUS } from '../editor/inspector-ui'
import {
  startIsolatedPreview,
  TODOMVC_RELATIVE_PATH,
  TODOMVC_SHA256,
  sha256Text,
  type IsolatedPreviewServer
} from '../preview/isolated-host'

const INTENT = '把 kettle 这一行任务卡片调得更紧凑'
const SYNTHETIC_PATCH = {
  targetScreenId: 'screen-all',
  summary: '将 All 画板 kettle 任务卡片调为更紧凑的主题浅底与默认边框',
  operations: [{ op: 'update', targetId: 'all-row-kettle', props: { surface: 'accent-soft', border: 'default' } }]
}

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
const odesignCli = join(repoRoot, 'scripts/odesign.ts')
const harborPath = join(repoRoot, TODOMVC_RELATIVE_PATH)
let preview: IsolatedPreviewServer | undefined
let browser: Browser | undefined
let tempDir: string | undefined

function sha256Bytes(bytes: Uint8Array): string {
  return createHash('sha256').update(bytes).digest('hex')
}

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

function saveAsList(page: Page) {
  return page.evaluate(() => window.evidence.filter((item) => item.type === 'save-as'))
}

function edits(page: Page) {
  return page.evaluate(() => window.evidence.filter((item) => item.type === 'edit'))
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

async function saveDownload(download: Download, destDir: string, fallbackName: string): Promise<string> {
  const name = download.suggestedFilename() || fallbackName
  assert.equal(name.includes('/'), false, 'download name must not contain a path')
  assert.equal(name.includes('\\'), false, 'download name must not contain a path')
  const dest = join(destDir, name)
  await download.saveAs(dest)
  return dest
}

try {
  tempDir = await mkdtemp(join(tmpdir(), 'odesign-web-handoff-'))
  const downloadDir = join(tempDir, 'downloads')
  await mkdir(downloadDir, { recursive: true })
  const designCopy = join(tempDir, 'todomvc-harbor.odesign')
  await copyFile(harborPath, designCopy)
  const diskShaBefore = sha256Bytes(new Uint8Array(await readFile(designCopy)))
  const repoShaBefore = sha256Bytes(new Uint8Array(await readFile(harborPath)))
  assert.equal(diskShaBefore, TODOMVC_SHA256)
  assert.equal(repoShaBefore, TODOMVC_SHA256)

  preview = await startIsolatedPreview({
    repoRoot,
    designPath: designCopy,
    cwd: tempDir,
    hostname: '127.0.0.1',
    port: 0
  })
  assert.equal(preview.sourceKind, 'file')
  assert.equal(preview.fixtureSha256, TODOMVC_SHA256)
  assert.equal(sha256Text(preview.originalText), TODOMVC_SHA256)

  browser = await chromium.launch({
    executablePath: process.env.CHROMIUM_EXECUTABLE,
    headless: true
  })
  const context = await browser.newContext({
    viewport: { width: 1440, height: 900 },
    deviceScaleFactor: 2,
    acceptDownloads: true
  })
  const page = await context.newPage()
  page.setDefaultTimeout(8000)
  const pageErrors: string[] = []
  page.on('pageerror', (error: Error) => pageErrors.push(error.message))

  await page.goto(preview.url)
  assert.equal(page.url().startsWith('http://127.0.0.1:'), true)
  assert.equal(await page.frames()[1].evaluate(() => self.origin), 'null')
  assert.equal(await page.locator('[data-host="handoff"]').isVisible(), false)

  const ui = page.frameLocator('[data-role="preview-frame"]')
  const stage = ui.locator('[data-role="stage"]')
  const inspector = ui.locator('[data-role="inspector"]')
  const requestSave = inspector.locator('[data-inspector="request-save"]')
  const requestIntent = inspector.locator('[data-inspector="request-intent"]')
  const requestStatus = inspector.locator('[data-inspector="request-status"]')
  const atlasCopy = stage.locator('[data-element-id="all-row-atlas-copy"]')
  const pathAtlas = inspector.locator('[data-inspector-ancestor="all-row-atlas"]')
  const kettleCopy = stage.locator('[data-element-id="all-row-kettle-copy"]')
  const pathKettle = inspector.locator('[data-inspector-ancestor="all-row-kettle"]')

  await stage.locator('.artboard--v2[data-screen-id="screen-all"]').waitFor({ state: 'visible' })

  await ui.locator('[data-role="mode-pick"]').click()
  await atlasCopy.click()
  await inspector.waitFor({ state: 'visible' })
  await pathAtlas.waitFor({ state: 'visible' })
  await pathAtlas.press('Enter')
  await inspector.locator('[data-inspector="card-group"]').waitFor({ state: 'visible' })
  assert.match(await inspector.locator('[data-inspector="selection-name"]').innerText(), /atlas/i)
  await inspector.locator('[data-card-density="spacious"]').click()
  await waitLayout(page)
  await inspector.locator('[data-inspector="props-confirm"]').click()
  await page.waitForFunction(() => window.__previewHost.lastEdit === 'applied')
  assert.equal((await edits(page)).length, 1)
  await page.locator('[data-host="save"]').click()
  await page.waitForFunction(() => window.__previewHost.lastEdit === 'saved')
  const savedAfterAtlas = sha256Text(preview.savedText())
  assert.notEqual(savedAfterAtlas, TODOMVC_SHA256, 'non-target atlas edit must change saved snapshot')
  const readyBeforeReopen = await readyCount(page)
  await page.locator('[data-host="reopen"]').click()
  await waitFrameReady(page, readyBeforeReopen)
  await stage.locator('.artboard--v2[data-screen-id="screen-all"]').waitFor({ state: 'visible' })
  await ui.locator('[data-role="mode-pick"]').click()
  console.log('1. Non-target atlas density edit confirmed, mock-Saved, reopened; disk original SHA unchanged so far')

  await kettleCopy.click()
  await pathKettle.waitFor({ state: 'visible' })
  await pathKettle.press('Enter')
  assert.match(await inspector.locator('[data-inspector="selection-name"]').innerText(), /卡片 · 任务行 · Rinse the camping k/)
  await inspector.locator('[data-inspector-tab="request"]').click()
  await requestIntent.fill(INTENT)
  assert.equal(await requestSave.isDisabled(), false)
  const previousSaveAs = (await saveAsList(page)).length
  await requestSave.click()
  await waitSaveAs(page, previousSaveAs)
  await requestStatus.filter({ hasText: '尚未发送' }).waitFor()
  assert.equal(await requestStatus.innerText(), SAVED_CHANGE_REQUEST_STATUS)
  const saveAsEvent = (await saveAsList(page))[previousSaveAs]
  assert.ok((saveAsEvent?.suggestedName ?? '').endsWith(CHANGE_REQUEST_SUFFIX))
  const originalRequestText = saveAsEvent?.data ?? ''
  const parsedFromEvidence = parseChangeRequestBytes(new TextEncoder().encode(originalRequestText))
  assert.equal(parsedFromEvidence.baseSha256, savedAfterAtlas)
  assert.equal(parsedFromEvidence.targetElementId, 'all-row-kettle')
  assert.equal(parsedFromEvidence.intent, INTENT)
  assert.equal(parsedFromEvidence.baseSha256, sha256Text(preview.savedText()))

  const handoff = page.locator('[data-host="handoff"]')
  await handoff.waitFor({ state: 'visible' })
  assert.equal(await handoff.getAttribute('data-ready'), 'true')
  assert.match(await handoff.innerText(), /仅在点击后开始下载，未发送给 Bot/)
  assert.equal(await page.locator('[data-host="download-request"]').isDisabled(), false)
  assert.equal(await page.locator('[data-host="download-design"]').isDisabled(), false)
  await capture(page, '01-handoff-ready.png')
  console.log('2. Real kettle change request frozen in parent handoff; not auto-downloaded, not sent')

  const [requestDownload] = await Promise.all([
    page.waitForEvent('download'),
    page.locator('[data-host="download-request"]').click()
  ])
  const requestPath = await saveDownload(requestDownload, downloadDir, `change${CHANGE_REQUEST_SUFFIX}`)
  const [designDownload] = await Promise.all([
    page.waitForEvent('download'),
    page.locator('[data-host="download-design"]').click()
  ])
  const exportedDesignPath = await saveDownload(designDownload, downloadDir, 'saved.odesign')
  assert.ok(requestPath.endsWith(CHANGE_REQUEST_SUFFIX))
  assert.ok(exportedDesignPath.endsWith('.odesign'))
  assert.equal(exportedDesignPath.endsWith(CHANGE_REQUEST_SUFFIX), false)

  const downloadedRequestText = await readFile(requestPath, 'utf8')
  const downloadedDesignText = await readFile(exportedDesignPath, 'utf8')
  assert.equal(downloadedRequestText, originalRequestText, 'download must be editor original request bytes')
  const downloadedRequest = parseChangeRequestBytes(new TextEncoder().encode(downloadedRequestText))
  assert.equal(downloadedRequest.baseSha256, savedAfterAtlas)
  assert.equal(sha256Text(downloadedDesignText), savedAfterAtlas)
  assert.equal(sha256Text(downloadedDesignText), sha256Text(preview.savedText()))
  assert.notEqual(sha256Text(downloadedDesignText), TODOMVC_SHA256)
  await capture(page, '02-after-explicit-downloads.png')
  console.log('3. Explicit Blob downloads captured; request SHA matches exported saved copy')

  const valOk = Bun.spawnSync([process.execPath, odesignCli, 'validate', requestPath, '--against', exportedDesignPath, '--json'], {
    cwd: repoRoot
  })
  assert.equal(valOk.exitCode, 0, valOk.stderr.toString() || valOk.stdout.toString())
  const valOkJson = JSON.parse(valOk.stdout.toString()) as { verifiedAgainstSource?: boolean; targetElementId?: string }
  assert.equal(valOkJson.verifiedAgainstSource, true)
  assert.equal(valOkJson.targetElementId, 'all-row-kettle')

  const valStale = Bun.spawnSync([process.execPath, odesignCli, 'validate', requestPath, '--against', designCopy, '--json'], {
    cwd: repoRoot
  })
  assert.notEqual(valStale.exitCode, 0, 'disk original (pre-edit SHA) must reject the request')
  const valRepo = Bun.spawnSync([process.execPath, odesignCli, 'validate', requestPath, '--against', harborPath], {
    cwd: repoRoot
  })
  assert.notEqual(valRepo.exitCode, 0, 'repo Harbor fixture must reject as wrong version')
  console.log(`4. CLI validate --against exported copy exit ${valOk.exitCode}; against disk original exit ${valStale.exitCode}`)

  const patchPath = join(tempDir, 'kettle-patch.json')
  const candidatePath = join(tempDir, 'from-web-handoff.odesign-candidate.json')
  await Bun.write(patchPath, JSON.stringify(SYNTHETIC_PATCH))
  const candProc = Bun.spawnSync(
    [
      process.execPath,
      odesignCli,
      'candidate',
      exportedDesignPath,
      candidatePath,
      '--request',
      requestPath,
      '--input',
      patchPath,
      '--json'
    ],
    { cwd: repoRoot }
  )
  assert.equal(candProc.exitCode, 0, candProc.stderr.toString() || candProc.stdout.toString())
  console.log('5. CLI candidate --request against exported copy succeeded (not sent to Bot)')

  const pickFile = async (input: Locator, file: string) => {
    const [chooser] = await Promise.all([
      page.waitForEvent('filechooser'),
      input.click({ position: { x: 12, y: 12 } })
    ])
    await chooser.setFiles(file)
  }
  const editsBeforeCandidate = (await edits(page)).length
  await ui.locator('[data-role="open-candidate"]').click()
  await ui.locator('[data-role="candidate-sheet"]').waitFor({ state: 'visible' })
  await pickFile(ui.locator('[data-candidate="file"]'), candidatePath)
  await ui.locator('[data-candidate="status"]').filter({ hasText: '候选已就绪' }).waitFor()
  await ui.locator('[data-candidate="view-split"]').click()
  await ui.locator('[data-candidate="before-stage"] .artboard--v2').waitFor({ state: 'visible' })
  await capture(page, '03-candidate-preview-from-exported-copy.png')
  await ui.locator('[data-candidate="cancel"]').click()
  await ui.locator('[data-candidate="status"]').filter({ hasText: '已取消候选预览，未修改当前内容。' }).waitFor()
  assert.equal((await edits(page)).length, editsBeforeCandidate, 'preview/cancel must not write')
  console.log('6. Browser loaded candidate from exported copy; preview/cancel did not write. Not Bot-received.')

  const downloadRequestBtn = page.locator('[data-host="download-request"]')
  await page.locator('[data-host="external"]').click()
  await page.waitForFunction(() => window.__previewHost.lastEdit === 'external')
  await handoff.waitFor({ state: 'hidden' })
  assert.equal(await downloadRequestBtn.isDisabled(), true)
  assert.equal(await page.locator('[data-host="download-design"]').isDisabled(), true)
  let expiredDownload = false
  const expiredWatcher = (download: Download) => {
    expiredDownload = true
    void download
  }
  page.on('download', expiredWatcher)
  await downloadRequestBtn.click({ force: true, timeout: 2000 }).catch(() => {})
  await page.locator('[data-host="download-design"]').click({ force: true, timeout: 2000 }).catch(() => {})
  await page.waitForTimeout(400)
  page.off('download', expiredWatcher)
  assert.equal(expiredDownload, false, 'expired handoff must not emit downloads')
  console.log('7. External update invalidated download entry; expired buttons cannot download')

  const diskShaAfter = sha256Bytes(new Uint8Array(await readFile(designCopy)))
  const repoShaAfter = sha256Bytes(new Uint8Array(await readFile(harborPath)))
  assert.equal(diskShaAfter, TODOMVC_SHA256, 'specified synthetic source SHA-256 must remain unchanged')
  assert.equal(repoShaAfter, TODOMVC_SHA256, 'repo Harbor fixture SHA-256 must remain unchanged')
  assert.deepEqual(pageErrors, [])
  console.log(
    `8. Source SHA-256 unchanged ${TODOMVC_SHA256}. Chromium ${browser.version()}. This is not Bot handoff.`
  )
} finally {
  await browser?.close()
  preview?.stop()
  if (tempDir) {
    await rm(tempDir, { recursive: true, force: true }).catch(() => {})
  }
}
