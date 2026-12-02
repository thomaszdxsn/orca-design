// Isolated Chromium check for D-PLAY named viewports (窄分栏 520 / 中分栏 680 / 桌面 1440)
// and small-scope evidence receipt + key-state screenshots.
// Uses the default isolated host (real editor/main.ts, 127.0.0.1, sandbox="allow-scripts")
// and synthetic repo fixture examples/todomvc-harbor.odesign. Does not modify the source file.
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { createRequire } from 'node:module'
import { mkdir, mkdtemp, readdir, readFile, stat, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { Browser, BrowserType, Frame, Page } from 'playwright'
import {
  NAMED_VIEWPORT_PRESETS,
  TODOMVC_RELATIVE_PATH,
  TODOMVC_SHA256,
  sha256Text,
  startIsolatedPreview,
  type IsolatedPreviewServer,
  type NamedViewportPreset
} from '../preview/isolated-host'

declare global {
  interface Window {
    evidence: Array<{ type: string; text?: string; version?: number }>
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

type CapturedEvidence = {
  key: string
  presetId: NamedViewportPreset['id']
  presetLabel: NamedViewportPreset['label']
  widthKey: NamedViewportPreset['widthKey']
  expectedWidth: NamedViewportPreset['expectedWidth']
  viewportActual: {
    iframeWidth: number
    iframeHeight: number
    frameInnerWidth: number
    frameInnerHeight: number
  }
  screenId: string
  documentId: string
  inputSourceSha256: string
  screenshot: {
    path: string
    sha256: string
    bytes: number
  }
}

const PNG_MAGIC = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT_MODULE ?? 'playwright') as {
  chromium: BrowserType
}

const repoRoot = join(import.meta.dir, '..')

function sha256Bytes(bytes: Uint8Array): string {
  return createHash('sha256').update(bytes).digest('hex')
}

function isPngBytes(bytes: Uint8Array): boolean {
  if (bytes.length < PNG_MAGIC.length) return false
  for (let i = 0; i < PNG_MAGIC.length; i += 1) {
    if (bytes[i] !== PNG_MAGIC[i]) return false
  }
  return true
}

function utcRunStamp(): string {
  return new Date().toISOString().replace(/[-:]/g, '').replace(/\.\d+Z$/, 'Z')
}

async function prepareEvidenceDirectory(explicitDir: string | undefined): Promise<{
  evidenceDir: string
  screenshotsDir: string
}> {
  if (explicitDir === undefined) {
    const baseDir = join(repoRoot, '.orca/viewport-evidence')
    await mkdir(baseDir, { recursive: true })
    const evidenceDir = await mkdtemp(join(baseDir, `${utcRunStamp()}-`))
    const screenshotsDir = join(evidenceDir, 'screenshots')
    await mkdir(screenshotsDir)
    return { evidenceDir, screenshotsDir }
  }

  const trimmed = explicitDir.trim()
  assert.ok(trimmed.length > 0, 'EVIDENCE_DIR cannot be empty when specified')
  let existing: Awaited<ReturnType<typeof stat>> | null = null
  try {
    existing = await stat(trimmed)
  } catch (error) {
    const code = error && typeof error === 'object' && 'code' in error ? String(error.code) : undefined
    if (code !== 'ENOENT') throw error
  }

  if (existing) {
    if (!existing.isDirectory()) {
      throw new Error(`EVIDENCE_DIR exists and is not a directory: ${trimmed}`)
    }
    const entries = await readdir(trimmed)
    if (entries.length > 0) {
      throw new Error(`EVIDENCE_DIR is non-empty; refusing to overwrite prior evidence: ${trimmed}`)
    }
  } else {
    await mkdir(trimmed, { recursive: true })
  }

  const screenshotsDir = join(trimmed, 'screenshots')
  try {
    await mkdir(screenshotsDir)
  } catch (error) {
    const code = error && typeof error === 'object' && 'code' in error ? String(error.code) : undefined
    if (code === 'EEXIST') {
      throw new Error(`EVIDENCE_DIR 已被占用（screenshots 目录已存在），拒绝覆盖: ${trimmed}`)
    }
    throw error
  }
  return { evidenceDir: trimmed, screenshotsDir }
}

function getEditorFrame(page: Page): Frame {
  const frame = page.frames()[1]
  assert.ok(frame, 'expected isolated editor iframe')
  return frame
}

async function waitLayout(page: Page) {
  await getEditorFrame(page).evaluate(() => {
    const { promise, resolve } = Promise.withResolvers<void>()
    requestAnimationFrame(() => requestAnimationFrame(() => resolve()))
    return promise
  })
}

async function readyCount(page: Page): Promise<number> {
  return page.evaluate(() => window.evidence.filter((item) => item.type === 'ready').length)
}

async function editCount(page: Page): Promise<number> {
  return page.evaluate(() => window.evidence.filter((item) => item.type === 'edit').length)
}

async function waitFrameReady(page: Page, previousReady: number) {
  await page.waitForFunction(
    (count) => window.evidence.filter((item) => item.type === 'ready').length > count,
    previousReady
  )
}

async function hostSnapshot(page: Page) {
  return page.evaluate(() => ({
    savedText: window.__previewHost.savedText,
    bufferText: window.__previewHost.bufferText,
    version: window.__previewHost.version,
    lastEdit: window.__previewHost.lastEdit,
    dirty: window.__previewHost.bufferText !== window.__previewHost.savedText
  }))
}

async function kettleDensity(page: Page): Promise<string | null> {
  return getEditorFrame(page).evaluate(
    () => document.querySelector('[data-element-id="all-row-kettle"]')?.getAttribute('data-density') ?? null
  )
}

async function observeViewportAndScreen(
  page: Page,
  preset: NamedViewportPreset,
  expectedScreenId: string,
  expectedDocumentId: string,
  validScreenIds: ReadonlySet<string>
) {
  await waitLayout(page)
  const iframeBox = await page.evaluate(() => {
    const iframe = document.querySelector<HTMLIFrameElement>('[data-role="preview-frame"]')
    if (!iframe) throw new Error('preview-frame missing')
    const rect = iframe.getBoundingClientRect()
    return {
      iframeWidth: Math.round(rect.width),
      iframeHeight: Math.round(rect.height),
      bodyWidthAttr: document.body.getAttribute('data-width')
    }
  })

  const frameInfo = await getEditorFrame(page).evaluate(() => {
    const visibleBoard = [...document.querySelectorAll<HTMLElement>('.artboard--v2')].find(
      (el) => !el.hidden && el.offsetParent !== null
    )
    return {
      frameInnerWidth: window.innerWidth,
      frameInnerHeight: window.innerHeight,
      screenId: visibleBoard?.getAttribute('data-screen-id') ?? '',
      documentId: visibleBoard?.getAttribute('data-document-id') ?? ''
    }
  })

  assert.equal(iframeBox.bodyWidthAttr, preset.widthKey)
  assert.equal(
    iframeBox.iframeWidth,
    preset.expectedWidth,
    `${preset.id}/${expectedScreenId}: iframeWidth=${iframeBox.iframeWidth} != ${preset.expectedWidth}`
  )
  assert.ok(iframeBox.iframeHeight > 0, `${preset.id}: iframeHeight must be positive`)
  assert.equal(
    frameInfo.frameInnerWidth,
    preset.expectedWidth,
    `${preset.id}/${expectedScreenId}: frameInnerWidth=${frameInfo.frameInnerWidth} != ${preset.expectedWidth}`
  )
  assert.ok(frameInfo.frameInnerHeight > 0, `${preset.id}: frameInnerHeight must be positive`)
  assert.equal(validScreenIds.has(frameInfo.screenId), true, `unexpected screenId: ${frameInfo.screenId}`)
  assert.equal(
    frameInfo.screenId,
    expectedScreenId,
    `${preset.id}: screenId=${frameInfo.screenId} != ${expectedScreenId}`
  )
  assert.equal(
    frameInfo.documentId,
    expectedDocumentId,
    `${preset.id}: documentId=${frameInfo.documentId} != ${expectedDocumentId}`
  )

  return {
    viewportActual: {
      iframeWidth: iframeBox.iframeWidth,
      iframeHeight: iframeBox.iframeHeight,
      frameInnerWidth: frameInfo.frameInnerWidth,
      frameInnerHeight: frameInfo.frameInnerHeight
    },
    screenId: frameInfo.screenId,
    documentId: frameInfo.documentId
  }
}

async function selectNamedViewport(page: Page, preset: NamedViewportPreset) {
  const btn = page.locator(`#chrome button[data-viewport-preset="${preset.id}"]`)
  await btn.waitFor({ state: 'visible' })
  const labelText = (await btn.innerText()).trim()
  assert.equal(labelText.includes(preset.label), true, `button must expose readable label ${preset.label}`)
  assert.equal(await btn.getAttribute('data-width'), preset.widthKey)
  await btn.click()
  await waitLayout(page)
  assert.equal(await btn.getAttribute('aria-pressed'), 'true')
  for (const other of NAMED_VIEWPORT_PRESETS) {
    if (other.id === preset.id) continue
    assert.equal(
      await page.locator(`#chrome button[data-viewport-preset="${other.id}"]`).getAttribute('aria-pressed'),
      'false'
    )
  }
  assert.equal(await page.locator('body').getAttribute('data-width'), preset.widthKey)
}

let preview: IsolatedPreviewServer | undefined
let browser: Browser | undefined

try {
  const { evidenceDir } = await prepareEvidenceDirectory(process.env.EVIDENCE_DIR)

  const harborAbsPath = join(repoRoot, TODOMVC_RELATIVE_PATH)
  const sourceBytesBefore = new Uint8Array(await readFile(harborAbsPath))
  const sourceShaBefore = sha256Bytes(sourceBytesBefore)
  assert.equal(sourceShaBefore, TODOMVC_SHA256)

  const parsedSource = JSON.parse(Buffer.from(sourceBytesBefore).toString('utf8')) as {
    documentId: string
    screens: Array<{ id: string }>
  }
  const sourceDocumentId = parsedSource.documentId
  const sourceScreenIds = parsedSource.screens.map((s) => s.id)
  const validScreenIds = new Set(sourceScreenIds)
  assert.equal(sourceDocumentId, 'todomvc-harbor-list')
  assert.deepEqual(sourceScreenIds, ['screen-all', 'screen-active', 'screen-completed'])

  preview = await startIsolatedPreview({ repoRoot, hostname: '127.0.0.1', port: 0 })
  assert.equal(preview.fixtureSha256, TODOMVC_SHA256)

  browser = await chromium.launch({
    executablePath: process.env.CHROMIUM_EXECUTABLE,
    headless: true
  })
  const browserViewport = { width: 1440, height: 900, deviceScaleFactor: 2 }
  const context = await browser.newContext({
    viewport: { width: browserViewport.width, height: browserViewport.height },
    deviceScaleFactor: browserViewport.deviceScaleFactor
  })
  const page = await context.newPage()
  page.setDefaultTimeout(8000)
  const pageErrors: string[] = []
  page.on('pageerror', (error: Error) => pageErrors.push(error.message))

  await page.goto(preview.url)
  assert.equal(page.url().startsWith('http://127.0.0.1:'), true)
  const ui = page.frameLocator('[data-role="preview-frame"]')
  const stage = ui.locator('[data-role="stage"]')
  const inspector = ui.locator('[data-role="inspector"]')

  await stage.locator('.artboard--v2[data-screen-id="screen-all"]').waitFor({ state: 'visible' })
  assert.equal(await getEditorFrame(page).evaluate(() => self.origin), 'null')
  const initialReady = await readyCount(page)
  assert.equal(initialReady, 1)

  const captures: CapturedEvidence[] = []
  const verifiedFilterNav: Record<string, string[]> = {}

  async function captureKeyState(params: {
    key: string
    fileName: string
    preset: NamedViewportPreset
    expectedScreenId: string
  }) {
    const observed = await observeViewportAndScreen(
      page,
      params.preset,
      params.expectedScreenId,
      sourceDocumentId,
      validScreenIds
    )
    const relPath = `screenshots/${params.fileName}`
    const absPath = join(evidenceDir, relPath)
    await page.screenshot({ path: absPath })
    const pngBytes = new Uint8Array(await readFile(absPath))
    assert.equal(isPngBytes(pngBytes), true, `${relPath} must be valid PNG`)
    assert.ok(pngBytes.byteLength > 0, `${relPath} must be non-empty`)
    captures.push({
      key: params.key,
      presetId: params.preset.id,
      presetLabel: params.preset.label,
      widthKey: params.preset.widthKey,
      expectedWidth: params.preset.expectedWidth,
      viewportActual: observed.viewportActual,
      screenId: observed.screenId,
      documentId: observed.documentId,
      inputSourceSha256: sourceShaBefore,
      screenshot: {
        path: relPath,
        sha256: sha256Bytes(pngBytes),
        bytes: pngBytes.byteLength
      }
    })
  }

  // 1. All 3 named viewports: verify All -> Active -> Completed -> All with real clicks and actual viewport/screen assertions
  const keyNavShots = new Map<string, { key: string; fileName: string }>([
    ['narrow-split:0', { key: 'narrow-split-all', fileName: '01-narrow-split-520-all.png' }],
    ['medium-split:1', { key: 'medium-split-active', fileName: '02-medium-split-680-active.png' }],
    ['desktop:2', { key: 'desktop-completed', fileName: '03-desktop-1440-completed.png' }]
  ])

  for (const preset of NAMED_VIEWPORT_PRESETS) {
    const readyBeforeSwitch = await readyCount(page)
    const hostBeforeSwitch = await hostSnapshot(page)

    await selectNamedViewport(page, preset)
    assert.equal(await readyCount(page), readyBeforeSwitch, `${preset.id}: switching viewport must not reload editor`)
    assert.equal(await editCount(page), 0, `${preset.id}: switching viewport must not applyEdit`)
    const hostAfterSwitch = await hostSnapshot(page)
    assert.equal(hostAfterSwitch.bufferText, hostBeforeSwitch.bufferText)
    assert.equal(hostAfterSwitch.savedText, hostBeforeSwitch.savedText)
    assert.equal(hostAfterSwitch.version, hostBeforeSwitch.version)

    const seq: string[] = []

    const checkStep = async (stepIdx: number, expectedScreenId: string) => {
      await stage.locator(`.artboard--v2[data-screen-id="${expectedScreenId}"]`).waitFor({ state: 'visible' })
      const shotSpec = keyNavShots.get(`${preset.id}:${stepIdx}`)
      if (shotSpec) {
        await captureKeyState({
          key: shotSpec.key,
          fileName: shotSpec.fileName,
          preset,
          expectedScreenId
        })
      } else {
        await observeViewportAndScreen(page, preset, expectedScreenId, sourceDocumentId, validScreenIds)
      }
      seq.push(expectedScreenId)
    }

    await checkStep(0, 'screen-all')
    await stage.locator('[data-element-id="all-filter-active"]').click()
    await checkStep(1, 'screen-active')
    await stage.locator('[data-element-id="active-filter-completed"]').click()
    await checkStep(2, 'screen-completed')
    await stage.locator('[data-element-id="completed-filter-all"]').click()
    await checkStep(3, 'screen-all')

    assert.deepEqual(seq, ['screen-all', 'screen-active', 'screen-completed', 'screen-all'])
    verifiedFilterNav[preset.id] = seq
    assert.equal(await editCount(page), 0)
    assert.equal(await readyCount(page), initialReady)
  }
  console.log('1. All three named viewports (窄分栏 520 / 中分栏 680 / 桌面 1440) verified All→Active→Completed→All with zero writes/reloads')

  const [narrowPreset, mediumPreset, desktopPreset] = NAMED_VIEWPORT_PRESETS

  // 2. Switching named viewports preserves active screen + pick/live-preview state
  await stage.locator('[data-element-id="all-filter-active"]').click()
  await stage.locator('.artboard--v2[data-screen-id="screen-active"]').waitFor({ state: 'visible' })

  await selectNamedViewport(page, narrowPreset)
  assert.equal(await readyCount(page), initialReady)
  assert.equal(await editCount(page), 0)
  await captureKeyState({
    key: 'state-preserve-narrow-active',
    fileName: '04-state-preserve-narrow-520-active.png',
    preset: narrowPreset,
    expectedScreenId: 'screen-active'
  })

  await selectNamedViewport(page, mediumPreset)
  assert.equal(await readyCount(page), initialReady)
  assert.equal(await editCount(page), 0)
  await observeViewportAndScreen(page, mediumPreset, 'screen-active', sourceDocumentId, validScreenIds)

  await stage.locator('[data-element-id="active-filter-all"]').click()
  await stage.locator('.artboard--v2[data-screen-id="screen-all"]').waitFor({ state: 'visible' })
  await ui.locator('[data-role="mode-pick"]').click()
  await stage.locator('[data-element-id="all-row-kettle-copy"]').click()
  await inspector.waitFor({ state: 'visible' })
  await inspector.locator('[data-inspector-ancestor="all-row-kettle"]').click()
  await inspector.locator('[data-inspector="card-group"]').waitFor({ state: 'visible' })
  await inspector.locator('[data-card-density="spacious"]').click()
  await waitLayout(page)
  assert.equal(await kettleDensity(page), 'spacious')

  await selectNamedViewport(page, narrowPreset)
  assert.equal(await ui.locator('[data-role="mode-pick"]').getAttribute('aria-pressed'), 'true')
  assert.equal(await kettleDensity(page), 'spacious')
  await observeViewportAndScreen(page, narrowPreset, 'screen-all', sourceDocumentId, validScreenIds)
  assert.equal(await readyCount(page), initialReady)
  assert.equal(await editCount(page), 0)

  await selectNamedViewport(page, desktopPreset)
  assert.equal(await ui.locator('[data-role="mode-pick"]').getAttribute('aria-pressed'), 'true')
  assert.match(await inspector.locator('[data-inspector="selection-name"]').innerText(), /卡片 · 任务行 · Rinse the camping k/)
  assert.equal(await kettleDensity(page), 'spacious')
  await observeViewportAndScreen(page, desktopPreset, 'screen-all', sourceDocumentId, validScreenIds)
  assert.equal(await readyCount(page), initialReady)
  assert.equal(await editCount(page), 0)
  console.log('2. Viewport switches preserved active screen, pick mode, selection, and unconfirmed spacious preview with zero writes/reloads')

  // 3. Simulated edit (Confirm + simulated Save) then existing Reset restores startup snapshot
  await inspector.locator('[data-inspector="props-confirm"]').click()
  await page.waitForFunction(() => window.__previewHost.lastEdit === 'applied')
  assert.equal(await editCount(page), 1)
  assert.equal(await kettleDensity(page), 'spacious')

  await page.locator('[data-host="save"]').click()
  await page.waitForFunction(() => window.__previewHost.lastEdit === 'saved')
  const editedHost = await hostSnapshot(page)
  assert.equal(editedHost.dirty, false)
  assert.notEqual(sha256Text(editedHost.savedText), sourceShaBefore)
  assert.notEqual(sha256Text(preview.savedText()), sourceShaBefore)
  await captureKeyState({
    key: 'edit-saved-desktop-spacious',
    fileName: '05-edit-saved-desktop-1440-spacious.png',
    preset: desktopPreset,
    expectedScreenId: 'screen-all'
  })

  const readyBeforeReset = await readyCount(page)
  await page.locator('[data-host="reset"]').click()
  await waitFrameReady(page, readyBeforeReset)
  await stage.locator('.artboard--v2[data-screen-id="screen-all"]').waitFor({ state: 'visible' })
  assert.equal(await kettleDensity(page), 'compact')
  const afterReset = await hostSnapshot(page)
  assert.equal(afterReset.dirty, false)
  assert.equal(afterReset.version, 1)
  assert.equal(afterReset.lastEdit, 'none')
  assert.equal(sha256Text(afterReset.bufferText), sourceShaBefore)
  assert.equal(sha256Text(afterReset.savedText), sourceShaBefore)
  assert.equal(sha256Text(preview.savedText()), sourceShaBefore)
  await captureKeyState({
    key: 'reset-restored-desktop-compact',
    fileName: '06-reset-restored-desktop-1440-compact.png',
    preset: desktopPreset,
    expectedScreenId: 'screen-all'
  })
  console.log('3. Simulated edit confirmed/saved then existing Reset restored startup snapshot and compact kettle')

  const sourceShaAfter = sha256Bytes(new Uint8Array(await readFile(harborAbsPath)))
  assert.equal(sourceShaAfter, sourceShaBefore, 'source fixture bytes must remain unchanged')
  assert.equal(sourceShaAfter, TODOMVC_SHA256)
  assert.deepEqual(pageErrors, [], `unexpected page errors: ${pageErrors.join('; ')}`)
  assert.equal(captures.length, 6, 'expected all 6 key-state screenshots to succeed before writing receipt')

  const receipt = {
    schemaVersion: 1,
    kind: 'orca-design-viewport-evidence',
    synthetic: true,
    source: {
      relativePath: TODOMVC_RELATIVE_PATH,
      documentId: sourceDocumentId,
      screenIds: sourceScreenIds,
      sha256Before: sourceShaBefore,
      sha256After: sourceShaAfter,
      unchanged: true
    },
    runtime: {
      hostOrigin: new URL(preview.url).origin,
      frameOrigin: 'null',
      browserVersion: browser.version(),
      browserViewport,
      capturedAt: new Date().toISOString()
    },
    verified: {
      filterNavByPreset: verifiedFilterNav,
      viewportSwitchPreservesState: true,
      simulatedEditThenResetRestored: true
    },
    captures,
    unverifiedBoundaries: [
      '仅独立回环浏览器模拟宿主（非真实 Orca 桌面、非原生文件选择器、非真 Cmd+S、非插件安装/批准、非真实 Bot 会话）',
      '源稿为仓库合成 TodoMVC Harbor 夹具（examples/todomvc-harbor.odesign），非外部用户真实稿'
    ]
  }

  const receiptPath = join(evidenceDir, 'receipt.json')
  await writeFile(receiptPath, `${JSON.stringify(receipt, null, 2)}\n`, { encoding: 'utf8', flag: 'wx' })
  console.log(
    `4. Evidence written (${captures.length} PNGs, source SHA-256 ${sourceShaAfter.slice(0, 12)}, Chromium ${browser.version()}) -> ${receiptPath}`
  )
} finally {
  await browser?.close()
  preview?.stop()
}
