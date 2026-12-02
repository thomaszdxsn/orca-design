// Isolated Chromium check for standalone browser preview and CLI --design snapshots.
// Same Bun entry / isolated-host adapter as `bun scripts/preview.ts` (default Harbor + `--design <local.odesign>`).
// Simulated host persistence only; does not start Orca or call the Orca CLI.
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { request as httpRequest } from 'node:http'
import { createRequire } from 'node:module'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Browser, BrowserType, Page } from 'playwright'
import {
  applyCardLayoutEdit,
  applyTextAppearanceEdit,
  MAX_DOCUMENT_BYTES,
  parseDesignDocument,
  serializeDesignDocument
} from '../editor/document'
import {
  startIsolatedPreview,
  TODOMVC_SHA256,
  sha256Text,
  type IsolatedPreviewServer
} from '../preview/isolated-host'

type Evidence = { type: string; text?: string; code?: string; baseVersion?: number; version?: number }
declare global {
  interface Window {
    evidence: Evidence[]
    orca: {
      document: {
        get(): Promise<{ version: number; content: { kind: string; text?: string } }>
        applyEdit(edit: { baseVersion: number; content: { kind: string; text: string } }): Promise<unknown>
      }
    }
    __previewHost: {
      originalText: string
      savedText: string
      bufferText: string
      version: number
      lastEdit: string
      lastRefused: { code?: string } | null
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
const previewScript = join(repoRoot, 'scripts/preview.ts')
let preview: IsolatedPreviewServer | undefined
let browser: Browser | undefined
let tempDir: string | undefined
const runningCliStops: Array<() => Promise<void>> = []

async function runPreviewCliExpectFailure(args: string[], cwd: string): Promise<{
  exitCode: number
  stdout: string
  stderr: string
}> {
  const proc = Bun.spawn([process.execPath, previewScript, ...args], {
    cwd,
    env: { ...process.env, PORT: '0' },
    stdout: 'pipe',
    stderr: 'pipe'
  })
  const [exitCode, stdout, stderr] = await Promise.all([
    proc.exited,
    new Response(proc.stdout).text(),
    new Response(proc.stderr).text()
  ])
  return { exitCode, stdout, stderr }
}

async function startPreviewCli(args: string[], cwd: string): Promise<{
  url: string
  sha256: string
  stdout: string
  stop(): Promise<void>
}> {
  const proc = Bun.spawn([process.execPath, previewScript, ...args], {
    cwd,
    env: { ...process.env, PORT: '0' },
    stdout: 'pipe',
    stderr: 'pipe'
  })
  const stop = async () => {
    if (proc.exitCode === null) {
      proc.kill('SIGTERM')
      await Promise.race([proc.exited, Bun.sleep(3000)])
      if (proc.exitCode === null) {
        proc.kill('SIGKILL')
        await proc.exited
      }
    }
  }
  runningCliStops.push(stop)

  const stderrPromise = new Response(proc.stderr).text()
  const reader = proc.stdout.getReader()
  const decoder = new TextDecoder()
  let stdout = ''
  const deadline = Date.now() + 15000

  try {
    while (Date.now() < deadline) {
      const remaining = Math.max(10, deadline - Date.now())
      const readResult = await Promise.race([
        reader.read(),
        Bun.sleep(remaining).then(() => 'timeout' as const)
      ])
      if (readResult === 'timeout') {
        throw new Error(`Timed out waiting for preview CLI startup.\nstdout:\n${stdout}`)
      }
      if (readResult.done) break
      stdout += decoder.decode(readResult.value, { stream: true })
      const urlMatch = /http:\/\/127\.0\.0\.1:\d+\//.exec(stdout)
      const shaMatch = /SHA-256 ([0-9a-f]{64})/.exec(stdout)
      if (urlMatch && shaMatch) {
        // Keep draining stdout in the background so the child never blocks on pipe writes.
        void (async () => {
          try {
            while (!(await reader.read()).done) {}
          } catch {}
        })()
        return { url: urlMatch[0], sha256: shaMatch[1], stdout, stop }
      }
    }
    const exitCode = await proc.exited
    const stderr = await stderrPromise
    throw new Error(`Preview CLI exited early (${exitCode}).\nstdout:\n${stdout}\nstderr:\n${stderr}`)
  } catch (error) {
    await stop()
    throw error
  }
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

function edits(page: Page) {
  return page.evaluate(() => window.evidence.filter((item) => item.type === 'edit').length)
}

function refused(page: Page) {
  return page.evaluate(() => window.evidence.filter((item) => item.type === 'edit-refused'))
}

function hostState(page: Page) {
  return page.evaluate(() => {
    const host = window.__previewHost
    return {
      savedText: host.savedText,
      bufferText: host.bufferText,
      version: host.version,
      lastEdit: host.lastEdit,
      lastRefused: host.lastRefused,
      dirty: host.bufferText !== host.savedText
    }
  })
}

function liveFrame(page: Page) {
  const frame = page.frame({ url: /\/frame/ })
  if (!frame) throw new Error('preview iframe not found')
  return frame
}

async function kettleDensity(page: Page) {
  return liveFrame(page).evaluate(() => document.querySelector('[data-element-id="all-row-kettle"]')?.getAttribute('data-density'))
}

async function kettleCopyText(page: Page) {
  return liveFrame(page).evaluate(() => (document.querySelector('[data-element-id="all-row-kettle-copy"]')?.textContent ?? '').trim())
}

async function pushExternal(page: Page, nextText: string) {
  await liveFrame(page).evaluate((text) => {
    const win = window as unknown as { __simHost: { pushExternal(t: string): void } }
    win.__simHost.pushExternal(text)
  }, nextText)
}

function readyCount(page: Page) {
  return page.evaluate(() => window.evidence.filter((item) => item.type === 'ready').length)
}

async function waitFrameReady(page: Page, previousReady: number) {
  await page.waitForFunction((count) => window.evidence.filter((item) => item.type === 'ready').length > count, previousReady)
}

try {
  preview = await startIsolatedPreview({ repoRoot, hostname: '127.0.0.1', port: 0 })
  const originalSha = sha256Text(preview.originalText)
  assert.equal(originalSha, TODOMVC_SHA256)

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
  const ui = page.frameLocator('[data-role="preview-frame"]')
  const stage = ui.locator('[data-role="stage"]')
  const inspector = ui.locator('[data-role="inspector"]')
  const modePick = ui.locator('[data-role="mode-pick"]')
  const modePreview = ui.locator('[data-role="mode-preview"]')
  const kettle = stage.locator('[data-element-id="all-row-kettle"]')
  const kettleCopy = stage.locator('[data-element-id="all-row-kettle-copy"]')
  const pathKettle = inspector.locator('[data-inspector-ancestor="all-row-kettle"]')

  await stage.locator('.artboard--v2[data-screen-id="screen-all"]').waitFor({ state: 'visible' })
  assert.equal(await page.frames()[1].evaluate(() => self.origin), 'null')
  assert.equal(page.url().startsWith('http://127.0.0.1:'), true)
  await capture(page, '01-wide-open.png')

  async function pickParentRow(key: 'Enter' | 'Space') {
    await modePick.click()
    await kettleCopy.click()
    await inspector.waitFor({ state: 'visible' })
    await pathKettle.waitFor({ state: 'visible' })
    await pathKettle.press(key)
    assert.match(await inspector.locator('[data-inspector="selection-name"]').innerText(), /卡片 · 任务行 · Rinse the camping k/)
    await inspector.locator('[data-inspector="card-group"]').waitFor({ state: 'visible' })
    await waitLayout(page)
  }

  async function previewSpacious() {
    await inspector.locator('[data-card-density="spacious"]').click()
    await inspector.locator('[data-inspector="card-padding"]').selectOption('xl')
    await inspector.locator('[data-inspector="card-gap"]').selectOption('lg')
    await waitLayout(page)
    assert.equal(await kettleDensity(page), 'spacious')
  }

  async function clickInspector(role: 'props-cancel' | 'props-confirm') {
    await page.frames()[1].evaluate((target) => {
      const padding = document.querySelector('[data-inspector="card-padding"]') as HTMLSelectElement | null
      const gap = document.querySelector('[data-inspector="card-gap"]') as HTMLSelectElement | null
      padding?.blur()
      gap?.blur()
      const btn = document.querySelector(`[data-inspector="${target}"]`) as HTMLButtonElement | null
      if (!btn || btn.disabled) throw new Error(`${target} is missing or disabled`)
      btn.click()
    }, role)
    await waitLayout(page)
  }

  // Wide → 680: pick parent row, live preview, cancel writes nothing
  await page.locator('[data-width="680"]').click()
  assert.equal(await page.locator('body').getAttribute('data-width'), '680')
  await pickParentRow('Enter')
  const editsBeforePreview = await edits(page)
  await previewSpacious()
  assert.equal(await edits(page), editsBeforePreview, 'live preview must not applyEdit')
  await capture(page, '02-680-preview.png')
  await clickInspector('props-cancel')
  assert.equal(await kettleDensity(page), 'compact')
  assert.equal(await edits(page), editsBeforePreview, 'cancel must not applyEdit')
  const afterCancel = await hostState(page)
  assert.equal(afterCancel.dirty, false)
  assert.equal(sha256Text(afterCancel.savedText), originalSha)
  assert.equal(sha256Text(afterCancel.bufferText), originalSha)
  console.log('1. 680 pick parent row; live preview; cancel leaves buffer=saved=fixture')

  // Confirm goes to buffer only
  await previewSpacious()
  await clickInspector('props-confirm')
  assert.equal(await kettleDensity(page), 'spacious')
  const afterConfirm = await hostState(page)
  assert.equal(afterConfirm.lastEdit, 'applied')
  assert.equal(afterConfirm.dirty, true)
  assert.equal(sha256Text(afterConfirm.savedText), originalSha)
  assert.notEqual(sha256Text(afterConfirm.bufferText), originalSha)
  assert.equal(preview.savedText(), preview.originalText, 'confirm must not copy buffer into the saved snapshot')
  await capture(page, '03-680-confirm-buffer.png')
  console.log('2. Confirm applyEdit writes buffer only; saved snapshot stays fixture')

  const readyBeforeUnsavedReopen = await readyCount(page)
  await page.locator('[data-host="reopen"]').click()
  await waitFrameReady(page, readyBeforeUnsavedReopen)
  await stage.locator('.artboard--v2[data-screen-id="screen-all"]').waitFor({ state: 'visible' })
  assert.equal(await kettleDensity(page), 'compact')
  const afterReopenUnsaved = await hostState(page)
  assert.equal(afterReopenUnsaved.dirty, false)
  assert.equal(sha256Text(afterReopenUnsaved.bufferText), originalSha)
  assert.equal(sha256Text(preview.savedText()), originalSha)
  console.log('3. Reopen without Save restores compact kettle from saved copy')

  // Save then reopen keeps the confirmed layout
  await pickParentRow('Space')
  await previewSpacious()
  await clickInspector('props-confirm')
  const beforeSave = await hostState(page)
  assert.equal(beforeSave.dirty, true)
  await page.locator('[data-host="save"]').click()
  await page.waitForFunction(() => window.__previewHost.lastEdit === 'saved')
  assert.equal(sha256Text(preview.savedText()), sha256Text(beforeSave.bufferText))
  const readyBeforeSavedReopen = await readyCount(page)
  await page.locator('[data-host="reopen"]').click()
  await waitFrameReady(page, readyBeforeSavedReopen)
  await stage.locator('.artboard--v2[data-screen-id="screen-all"]').waitFor({ state: 'visible' })
  assert.equal(await kettleDensity(page), 'spacious')
  const afterSaveReopen = await hostState(page)
  assert.equal(afterSaveReopen.dirty, false)
  assert.notEqual(sha256Text(afterSaveReopen.savedText), originalSha)
  await capture(page, '04-save-reopen-spacious.png')
  console.log('4. Save then reopen keeps spacious kettle; saved ≠ original fixture')

  // Stale: unconfirmed preview + external update → confirm disabled; applyEdit(old baseVersion) is conflict
  await pickParentRow('Enter')
  await inspector.locator('[data-card-density="compact"]').click()
  await waitLayout(page)
  const versionBeforeExternal = await page.frames()[1].evaluate(async () => (await window.orca.document.get()).version)
  await page.locator('[data-host="external"]').click()
  await page.waitForFunction(() => window.__previewHost.lastEdit === 'external')
  await inspector.locator('[data-inspector="props-resume"]').waitFor({ state: 'visible' })
  await waitLayout(page)
  assert.equal(
    await kettleDensity(page),
    'spacious',
    'stale canvas must display latest external document density rather than stale compact draft'
  )
  assert.equal(await inspector.locator('[data-inspector="props-confirm"]').isDisabled(), true)
  const staleCode = await page.frames()[1].evaluate(async (baseVersion) => {
    try {
      const current = await window.orca.document.get()
      await window.orca.document.applyEdit({
        baseVersion,
        content: { kind: 'text', text: `${current.content.kind === 'text' ? current.content.text : ''}-stale` }
      })
      return 'applied'
    } catch (error) {
      return error && typeof error === 'object' && 'code' in error ? String(error.code) : 'unknown'
    }
  }, versionBeforeExternal)
  assert.equal(staleCode, 'conflict')
  const afterStale = await hostState(page)
  assert.equal(afterStale.lastEdit, 'conflict')
  assert.match(afterStale.savedText, / · external/)
  assert.equal(afterStale.bufferText, afterStale.savedText)
  assert.equal(afterStale.savedText.includes('-stale'), false, 'conflict must not write the stale payload')
  await capture(page, '05-stale-rejected.png')
  console.log('5. External update bumps version; stale applyEdit returns conflict; unconfirmed compact is not saved')

  // 520 width still hosts the real editor
  await page.locator('[data-width="520"]').click()
  assert.equal(await page.locator('body').getAttribute('data-width'), '520')
  await modePreview.click()
  const readyBeforeReset = await readyCount(page)
  await page.locator('[data-host="reset"]').click()
  await waitFrameReady(page, readyBeforeReset)
  await stage.locator('.artboard--v2[data-screen-id="screen-all"]').waitFor({ state: 'visible' })
  await pickParentRow('Space')
  await previewSpacious()
  const editsAt520Preview = await edits(page)
  await clickInspector('props-cancel')
  assert.equal(await kettleDensity(page), 'compact')
  assert.equal(await edits(page), editsAt520Preview)
  await capture(page, '06-520-pick-cancel.png')
  await modePreview.click()
  await stage.locator('[data-element-id="all-filter-active"]').click()
  await stage.locator('.artboard--v2[data-screen-id="screen-active"]').waitFor({ state: 'visible' })
  console.log('6. 520 width: parent-row pick, cancel zero extra writes, filter navigation restored')

  await page.locator('[data-width="wide"]').click()
  await capture(page, '07-wide-after-reset-nav.png')

  // External same-target update regression: stale canvas must show latest external density/copy
  // instead of masking it with pendingDraft; stale confirm stays blocked; cancel/resume write nothing;
  // normal live preview before external update and after cancel/resume remains intact.
  const originalHarborDoc = parseDesignDocument(preview.originalText)
  const externalSameCardText = serializeDesignDocument(
    applyCardLayoutEdit(originalHarborDoc, 'all-row-kettle', { density: 'comfortable' })
  )
  const externalSameCopyText = serializeDesignDocument(
    applyTextAppearanceEdit(originalHarborDoc, 'all-row-kettle-copy', {
      text: 'Rinse the camping kettle · external v2'
    })
  )

  const extCardContext = await browser.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2 })
  try {
    const extPage = await extCardContext.newPage()
    extPage.setDefaultTimeout(8000)
    const extErrors: string[] = []
    extPage.on('pageerror', (error: Error) => extErrors.push(error.message))
    await extPage.goto(preview.url)
    assert.equal(await liveFrame(extPage).evaluate(() => self.origin), 'null')

    const extUi = extPage.frameLocator('[data-role="preview-frame"]')
    const extStage = extUi.locator('[data-role="stage"]')
    const extInspector = extUi.locator('[data-role="inspector"]')
    await extStage.locator('.artboard--v2[data-screen-id="screen-all"]').waitFor({ state: 'visible' })
    await waitLayout(extPage)

    await extUi.locator('[data-role="mode-pick"]').click()
    await extStage.locator('[data-element-id="all-row-kettle-copy"]').click()
    await extInspector.waitFor({ state: 'visible' })
    await extInspector.locator('[data-inspector-ancestor="all-row-kettle"]').click()
    await extInspector.locator('[data-inspector="card-group"]').waitFor({ state: 'visible' })
    assert.equal(await kettleDensity(extPage), 'compact')

    // Normal live preview still renders draft on canvas
    await extInspector.locator('[data-card-density="spacious"]').click()
    await waitLayout(extPage)
    assert.equal(await kettleDensity(extPage), 'spacious', 'normal card live preview must still render spacious')
    assert.equal(await extInspector.locator('[data-inspector="props-confirm"]').isDisabled(), false)
    assert.equal(await edits(extPage), 0)

    // Real external event on the SAME card target -> canvas must show external density, not stale draft
    await pushExternal(extPage, externalSameCardText)
    await extUi.locator('[data-role="banner-bar"]').waitFor({ state: 'visible' })
    await waitLayout(extPage)
    assert.equal(
      await kettleDensity(extPage),
      'comfortable',
      'stale card canvas must show external comfortable density instead of stale spacious draft'
    )
    assert.equal(await extInspector.locator('[data-inspector="props-confirm"]').isDisabled(), true)
    assert.equal(await extInspector.locator('[data-inspector="props-resume"]').isVisible(), true)
    assert.equal(await edits(extPage), 0, 'external card update must not trigger applyEdit')
    assert.equal((await refused(extPage)).length, 0)

    // Cancel after stale keeps external density and writes nothing
    await extInspector.locator('[data-inspector="props-cancel"]').click()
    await extUi.locator('[data-role="banner-bar"]').waitFor({ state: 'hidden' })
    await waitLayout(extPage)
    assert.equal(await kettleDensity(extPage), 'comfortable')
    assert.equal(await extInspector.locator('[data-inspector="props-resume"]').isVisible(), false)
    assert.equal(await edits(extPage), 0, 'cancel after stale card update must not write')
    assert.equal((await refused(extPage)).length, 0)

    // Normal live preview works again after cancel
    await extInspector.locator('[data-card-density="spacious"]').click()
    await waitLayout(extPage)
    assert.equal(await kettleDensity(extPage), 'spacious', 'post-cancel card live preview must still work')
    await extInspector.locator('[data-inspector="props-cancel"]').click()
    await waitLayout(extPage)
    assert.equal(await kettleDensity(extPage), 'comfortable')
    assert.equal(await edits(extPage), 0)
    assert.deepEqual(extErrors, [], `External card regression page errors: ${extErrors.join('; ')}`)
  } finally {
    await extCardContext.close()
  }

  const extCopyContext = await browser.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2 })
  try {
    const extPage = await extCopyContext.newPage()
    extPage.setDefaultTimeout(8000)
    const extErrors: string[] = []
    extPage.on('pageerror', (error: Error) => extErrors.push(error.message))
    await extPage.goto(preview.url)
    assert.equal(await liveFrame(extPage).evaluate(() => self.origin), 'null')

    const extUi = extPage.frameLocator('[data-role="preview-frame"]')
    const extStage = extUi.locator('[data-role="stage"]')
    const extInspector = extUi.locator('[data-role="inspector"]')
    const extCopyInput = extInspector.locator('[data-inspector="copy-input"]')
    await extStage.locator('.artboard--v2[data-screen-id="screen-all"]').waitFor({ state: 'visible' })
    await waitLayout(extPage)

    await extUi.locator('[data-role="mode-pick"]').click()
    await extStage.locator('[data-element-id="all-row-kettle-copy"]').click()
    await extInspector.waitFor({ state: 'visible' })
    assert.equal(await kettleCopyText(extPage), 'Rinse the camping kettle')

    // Normal live preview still renders copy draft on canvas
    await extCopyInput.fill('Rinse the camping kettle · local draft')
    await waitLayout(extPage)
    assert.equal(
      await kettleCopyText(extPage),
      'Rinse the camping kettle · local draft',
      'normal text live preview must still render local draft'
    )
    assert.equal(await extInspector.locator('[data-inspector="props-confirm"]').isDisabled(), false)
    assert.equal(await edits(extPage), 0)

    // Real external event on the SAME text target -> canvas must show external copy, not stale draft
    await pushExternal(extPage, externalSameCopyText)
    await extUi.locator('[data-role="banner-bar"]').waitFor({ state: 'visible' })
    await waitLayout(extPage)
    assert.equal(
      await kettleCopyText(extPage),
      'Rinse the camping kettle · external v2',
      'stale text canvas must show external copy instead of stale local draft'
    )
    assert.equal(await extInspector.locator('[data-inspector="props-confirm"]').isDisabled(), true)
    assert.equal(await extCopyInput.isDisabled(), true)
    assert.equal(await extInspector.locator('[data-inspector="props-resume"]').isVisible(), true)
    assert.equal(await edits(extPage), 0, 'external copy update must not trigger applyEdit')
    assert.equal((await refused(extPage)).length, 0)

    // Discard/resume after stale keeps external copy and writes nothing
    await extInspector.locator('[data-inspector="props-resume"]').click()
    await extUi.locator('[data-role="banner-bar"]').waitFor({ state: 'hidden' })
    await waitLayout(extPage)
    assert.equal(await kettleCopyText(extPage), 'Rinse the camping kettle · external v2')
    assert.equal(await extCopyInput.inputValue(), 'Rinse the camping kettle · external v2')
    assert.equal(await extCopyInput.isDisabled(), false)
    assert.equal(await extInspector.locator('[data-inspector="props-resume"]').isVisible(), false)
    assert.equal(await edits(extPage), 0, 'resume after stale copy update must not write')
    assert.equal((await refused(extPage)).length, 0)

    // Normal live preview works again after resume
    await extCopyInput.fill('Rinse the camping kettle · post-resume preview')
    await waitLayout(extPage)
    assert.equal(
      await kettleCopyText(extPage),
      'Rinse the camping kettle · post-resume preview',
      'post-resume text live preview must still work'
    )
    await extInspector.locator('[data-inspector="props-cancel"]').click()
    await waitLayout(extPage)
    assert.equal(await kettleCopyText(extPage), 'Rinse the camping kettle · external v2')
    assert.equal(await edits(extPage), 0)
    assert.deepEqual(extErrors, [], `External copy regression page errors: ${extErrors.join('; ')}`)
  } finally {
    await extCopyContext.close()
  }
  console.log(
    '6b. External same-target updates show latest density/copy immediately during stale; stale confirm disabled; cancel/resume write nothing; normal preview intact'
  )

  const fixtureOnDisk = createHash('sha256')
    .update(Buffer.from(await Bun.file(preview.fixturePath).arrayBuffer()))
    .digest('hex')
  assert.equal(fixtureOnDisk, TODOMVC_SHA256, 'repo fixture must remain unmodified')
  assert.equal(sha256Text(preview.savedText()), originalSha)
  assert.deepEqual(pageErrors, [], `Harbor preview page errors: ${pageErrors.join('; ')}`)
  console.log(
    `7. Repo fixture SHA-256 unchanged. Chromium ${browser.version()}, zero page errors, 127.0.0.1 isolated context`
  )

  // --- CLI `--design <local.odesign>` checks ---
  tempDir = await mkdtemp(join(tmpdir(), 'odesign-preview-local-'))
  const variantDirName = '中文 预览目录'
  const variantFileName = '本地 合成 变体.odesign'
  const variantDir = join(tempDir, variantDirName)
  const variantPath = join(variantDir, variantFileName)
  const nonDesignPath = join(tempDir, 'not-a-design.txt')
  await mkdir(variantDir, { recursive: true })
  await writeFile(nonDesignPath, '{"hello":"world"}\n', 'utf8')

  // 8. Invalid CLI paths are rejected clearly without falling back to Harbor
  const missingResult = await runPreviewCliExpectFailure(['--design', '缺失 文件.odesign'], tempDir)
  assert.notEqual(missingResult.exitCode, 0, 'missing .odesign path must fail')
  assert.match(missingResult.stderr, /无法读取设计稿文件/)
  assert.equal(missingResult.stdout.includes('127.0.0.1'), false, 'missing path must not start Harbor fallback')
  assert.equal(missingResult.stdout.includes(TODOMVC_SHA256), false)

  const dirResult = await runPreviewCliExpectFailure(['--design', variantDirName], tempDir)
  assert.notEqual(dirResult.exitCode, 0, 'directory path must fail')
  assert.match(dirResult.stderr, /目录/)
  assert.equal(dirResult.stdout.includes('127.0.0.1'), false, 'directory path must not start Harbor fallback')

  const badExtResult = await runPreviewCliExpectFailure(['--design', 'not-a-design.txt'], tempDir)
  assert.notEqual(badExtResult.exitCode, 0, 'non-.odesign file must fail')
  assert.match(badExtResult.stderr, /\.odesign/)
  assert.equal(badExtResult.stdout.includes('127.0.0.1'), false, 'non-.odesign file must not start Harbor fallback')
  console.log('8. Invalid CLI --design paths (missing, directory, non-.odesign) exit non-zero without Harbor fallback')

  // 9. No-arg CLI still serves the default Harbor fixture
  const defaultCli = await startPreviewCli([], repoRoot)
  assert.equal(defaultCli.sha256, TODOMVC_SHA256, 'no-arg CLI must serve Harbor fixture')
  const defaultFixtureRes = await fetch(`${defaultCli.url}fixture`)
  assert.equal(defaultFixtureRes.status, 200)
  assert.equal(sha256Text(await defaultFixtureRes.text()), TODOMVC_SHA256)
  await defaultCli.stop()
  console.log('9. No-arg `bun scripts/preview.ts` CLI remains compatible with default Harbor fixture')

  // 10. Actual CLI with relative Chinese/space `--design` path in unique temp dir
  const variantHeading = 'Local Preview Variant · 本地预览合成变体'
  const variantTaskText = '本地预览变体任务 · Check local snapshot'
  const variantText = preview.originalText
    .replace('"documentId": "todomvc-harbor-list"', '"documentId": "todomvc-local-preview-variant"')
    .replace('"name": "TodoMVC · Harbor weekend list（合成验收稿）"', `"name": "${variantHeading}"`)
    .replaceAll('Rinse the camping kettle', variantTaskText)
  assert.equal(variantText.includes('Rinse the camping kettle'), false)
  assert.equal(variantText.includes(variantTaskText), true)
  await writeFile(variantPath, variantText, 'utf8')
  const variantShaBefore = createHash('sha256')
    .update(Buffer.from(await Bun.file(variantPath).arrayBuffer()))
    .digest('hex')
  assert.notEqual(variantShaBefore, TODOMVC_SHA256)

  const localCli = await startPreviewCli(['--design', `${variantDirName}/${variantFileName}`], tempDir)
  assert.equal(localCli.sha256, variantShaBefore, 'CLI must report the local snapshot SHA-256')
  assert.notEqual(localCli.sha256, TODOMVC_SHA256)

  // 11. HTTP boundary checks: non-loopback refused, bounded read, no-store, CSP frame-ancestors, Host & Origin gates
  await assert.rejects(
    () =>
      startIsolatedPreview({
        repoRoot,
        designPath: `${variantDirName}/${variantFileName}`,
        cwd: tempDir,
        hostname: '0.0.0.0',
        port: 0
      }),
    /127\.0\.0\.1/
  )

  const oversizedPath = join(tempDir, 'oversized.odesign')
  await writeFile(oversizedPath, Buffer.alloc(MAX_DOCUMENT_BYTES + 1, 0x20))
  const oversizedResult = await runPreviewCliExpectFailure(['--design', 'oversized.odesign'], tempDir)
  assert.notEqual(oversizedResult.exitCode, 0, 'oversized .odesign must fail')
  assert.match(oversizedResult.stderr, /大小上限/)
  assert.equal(oversizedResult.stdout.includes('127.0.0.1'), false)

  const localUrl = new URL(localCli.url)
  const localPort = Number(localUrl.port)
  const rawHttp = (opts: {
    method?: string
    path: string
    headers?: Record<string, string>
    body?: string
  }): Promise<{ status: number; body: string }> =>
    new Promise((resolveReq, rejectReq) => {
      const req = httpRequest(
        {
          host: '127.0.0.1',
          port: localPort,
          method: opts.method ?? 'GET',
          path: opts.path,
          headers: opts.headers
        },
        (res) => {
          const chunks: Buffer[] = []
          res.on('data', (chunk) => chunks.push(Buffer.from(chunk)))
          res.on('end', () =>
            resolveReq({ status: res.statusCode ?? 0, body: Buffer.concat(chunks).toString('utf8') })
          )
        }
      )
      req.on('error', rejectReq)
      if (opts.body !== undefined) req.write(opts.body)
      req.end()
    })

  // Document-carrying responses: Cache-Control no-store & frame-ancestors CSP
  const rootRes = await fetch(localCli.url)
  assert.equal(rootRes.status, 200)
  assert.match(rootRes.headers.get('cache-control') ?? '', /\bno-store\b/i)
  assert.match(rootRes.headers.get('content-security-policy') ?? '', /frame-ancestors 'none'/)

  const frameRes = await fetch(`${localCli.url}frame`)
  assert.equal(frameRes.status, 200)
  assert.match(frameRes.headers.get('cache-control') ?? '', /\bno-store\b/i)
  assert.match(frameRes.headers.get('content-security-policy') ?? '', /frame-ancestors 'self'/)
  const frameHtml = await frameRes.text()
  assert.equal(frameHtml.includes(`parent.postMessage(message, '*')`), false, 'frame must not postMessage to wildcard')
  assert.equal(frameHtml.includes(localUrl.origin), true, 'frame must bind postMessage to bound parent origin')

  const fixtureRes = await fetch(`${localCli.url}fixture`)
  assert.equal(fixtureRes.status, 200)
  assert.match(fixtureRes.headers.get('cache-control') ?? '', /\bno-store\b/i)
  assert.equal(sha256Text(await fixtureRes.text()), variantShaBefore)

  const savedRes = await fetch(`${localCli.url}host/saved`)
  assert.equal(savedRes.status, 200)
  assert.match(savedRes.headers.get('cache-control') ?? '', /\bno-store\b/i)
  assert.equal(sha256Text(await savedRes.text()), variantShaBefore)

  // Spoofed Host headers (external domain & wrong port & localhost alias) rejected with 403
  for (const badHost of ['evil.example:9999', `localhost:${localPort}`, `127.0.0.1:${localPort + 1}`]) {
    const badFrame = await rawHttp({ path: '/frame', headers: { Host: badHost } })
    assert.equal(badFrame.status, 403, `wrong Host ${badHost} on /frame must be 403`)
    assert.equal(badFrame.body.includes(variantTaskText), false)
    const badSave = await rawHttp({
      method: 'POST',
      path: '/host/save',
      headers: { Host: badHost, 'Content-Type': 'text/plain' },
      body: 'tampered'
    })
    assert.equal(badSave.status, 403, `wrong Host ${badHost} on /host/save must be 403`)
  }

  // Explicit cross-origin Save / Reset / read rejected with 403, while no-Origin local CLI request stays allowed
  for (const badOrigin of ['https://evil.example', 'null', `http://127.0.0.1:${localPort + 1}`]) {
    const crossSave = await fetch(`${localCli.url}host/save`, {
      method: 'POST',
      headers: { Origin: badOrigin, 'Content-Type': 'text/plain' },
      body: 'tampered'
    })
    assert.equal(crossSave.status, 403, `cross-origin save (${badOrigin}) must be 403`)
    const crossReset = await fetch(`${localCli.url}host/reset`, {
      method: 'POST',
      headers: { Origin: badOrigin }
    })
    assert.equal(crossReset.status, 403, `cross-origin reset (${badOrigin}) must be 403`)
  }
  const savedAfterAttacks = await fetch(`${localCli.url}host/saved`)
  assert.equal(savedAfterAttacks.status, 200)
  assert.equal(sha256Text(await savedAfterAttacks.text()), variantShaBefore, 'rejected saves must not mutate snapshot')

  const cliResetNoOrigin = await fetch(`${localCli.url}host/reset`, { method: 'POST' })
  assert.equal(cliResetNoOrigin.status, 200, 'local CLI POST without Origin must remain allowed')
  console.log(
    '11. HTTP boundaries verified: non-loopback/oversized refused, no-store & frame-ancestors CSP set, spoofed Host & cross-origin Save/Reset 403, no-Origin local CLI allowed'
  )

  const localContext = await browser.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2 })
  const localPage = await localContext.newPage()
  localPage.setDefaultTimeout(8000)
  const localPageErrors: string[] = []
  localPage.on('pageerror', (error: Error) => localPageErrors.push(error.message))

  await localPage.goto(localCli.url)
  const localUi = localPage.frameLocator('[data-role="preview-frame"]')
  const localStage = localUi.locator('[data-role="stage"]')
  const localInspector = localUi.locator('[data-role="inspector"]')

  await localStage.locator('.artboard--v2[data-screen-id="screen-all"]').waitFor({ state: 'visible' })
  assert.equal(await localPage.frames()[1].evaluate(() => self.origin), 'null')
  assert.equal(localPage.url().startsWith('http://127.0.0.1:'), true)
  const chromeNote = await localPage.locator('[data-host="note"]').innerText()
  assert.equal(chromeNote.includes(variantFileName), true, 'chrome should show snapshot basename')
  assert.equal(chromeNote.includes(tempDir), false, 'chrome must not leak full local directory path')

  const initialStageText = await localStage.innerText()
  assert.equal(initialStageText.includes(variantTaskText), true, 'must render the explicit local variant')
  assert.equal(initialStageText.includes('Rinse the camping kettle'), false, 'must not render default Harbor')
  await capture(localPage, '08-local-design-open.png')

  // Real UI interactions: pick parent card, switch density to spacious, confirm edit
  await localUi.locator('[data-role="mode-pick"]').click()
  await localStage.locator('[data-element-id="all-row-kettle-copy"]').click()
  await localInspector.waitFor({ state: 'visible' })
  await localInspector.locator('[data-inspector-ancestor="all-row-kettle"]').click()
  await localInspector.locator('[data-inspector="card-group"]').waitFor({ state: 'visible' })
  assert.equal(await kettleDensity(localPage), 'compact')

  await localInspector.locator('[data-card-density="spacious"]').click()
  await waitLayout(localPage)
  assert.equal(await kettleDensity(localPage), 'spacious')
  await localInspector.locator('[data-inspector="props-confirm"]').click()
  await localPage.waitForFunction(() => {
    const status = document.querySelector('[data-host="status"]')?.textContent ?? ''
    return status.includes('≠') && status.includes('applyEdit applied')
  })
  assert.equal(await kettleDensity(localPage), 'spacious')

  // Simulated Save → Reopen keeps the confirmed edit in memory
  await localPage.locator('[data-host="save"]').click()
  await localPage.waitForFunction(() => {
    const status = document.querySelector('[data-host="status"]')?.textContent ?? ''
    return status.includes('=') && status.includes('applyEdit saved')
  })
  const readyBeforeLocalReopen = await readyCount(localPage)
  await localPage.locator('[data-host="reopen"]').click()
  await waitFrameReady(localPage, readyBeforeLocalReopen)
  await localStage.locator('.artboard--v2[data-screen-id="screen-all"]').waitFor({ state: 'visible' })
  assert.equal(await kettleDensity(localPage), 'spacious', 'reopen must use simulated saved copy')
  assert.equal((await localStage.innerText()).includes(variantTaskText), true)
  await capture(localPage, '09-local-design-save-reopen.png')

  // Simulated Reset restores this explicit file's initial snapshot (not Harbor)
  const readyBeforeLocalReset = await readyCount(localPage)
  await localPage.locator('[data-host="reset"]').click()
  await waitFrameReady(localPage, readyBeforeLocalReset)
  await localStage.locator('.artboard--v2[data-screen-id="screen-all"]').waitFor({ state: 'visible' })
  assert.equal(await kettleDensity(localPage), 'compact', 'reset must restore initial density')
  const resetStageText = await localStage.innerText()
  assert.equal(resetStageText.includes(variantTaskText), true, 'reset must stay on explicit variant')
  assert.equal(resetStageText.includes('Rinse the camping kettle'), false, 'reset must not fall back to Harbor')
  await capture(localPage, '10-local-design-reset.png')

  assert.deepEqual(localPageErrors, [], `Local preview page errors: ${localPageErrors.join('; ')}`)
  await localContext.close()
  await localCli.stop()

  // Verify local source file bytes and repo Harbor bytes are completely unchanged
  const variantShaAfter = createHash('sha256')
    .update(Buffer.from(await Bun.file(variantPath).arrayBuffer()))
    .digest('hex')
  assert.equal(variantShaAfter, variantShaBefore, 'local .odesign source file SHA-256 must remain unchanged')
  const fixtureStill = createHash('sha256')
    .update(Buffer.from(await Bun.file(preview.fixturePath).arrayBuffer()))
    .digest('hex')
  assert.equal(fixtureStill, TODOMVC_SHA256, 'repo Harbor fixture SHA-256 must remain unchanged')
  console.log(
    `10. CLI --design "${variantDirName}/${variantFileName}" rendered variant, confirmed edit, Save/reopen/reset verified, source SHA-256 unchanged (${variantShaAfter.slice(0, 12)})`
  )
} finally {
  for (const stop of runningCliStops) {
    await stop().catch(() => {})
  }
  await browser?.close()
  preview?.stop()
  if (tempDir) {
    await rm(tempDir, { recursive: true, force: true }).catch(() => {})
  }
}
