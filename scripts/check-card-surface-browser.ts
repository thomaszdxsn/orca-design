// Isolated Chromium check for v2 card surface/border in-place
// properties. Reuses the card property session, preview, cancel, and versioned confirm.
// Uses the default isolated host (real editor/main.ts, 127.0.0.1, sandbox="allow-scripts")
// with the repo's examples/todomvc-harbor.odesign fixture. Host Save / Reopen are simulated.
// Real Orca desktop loading, native dialogs, and Bot send are not this check.
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { createRequire } from 'node:module'
import { mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import type { Browser, BrowserType, Page } from 'playwright'
import {
  findNode,
  parseDesignDocument,
  serializeDesignDocument,
  type CardNode,
  type DesignNode
} from '../editor/document'
import { threeScreenDocument } from '../editor/fixture'
import {
  startIsolatedPreview,
  TODOMVC_SHA256,
  sha256Text,
  type IsolatedPreviewServer
} from '../preview/isolated-host'

type Evidence = {
  type: string
  baseVersion?: number
  text?: string
  version?: number
}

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

const repoRoot = join(import.meta.dir, '..')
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

async function waitEdits(page: Page, previousCount: number) {
  await page.waitForFunction(
    (count) => window.evidence.filter((item) => item.type === 'edit').length > count,
    previousCount
  )
}

function readyCount(page: Page) {
  return page.evaluate(() => window.evidence.filter((item) => item.type === 'ready').length)
}

function requireCard(node: DesignNode | undefined, label: string): CardNode {
  assert.ok(node && node.kind === 'card', label)
  return node
}

try {
  preview = await startIsolatedPreview({ repoRoot, hostname: '127.0.0.1', port: 0 })
  assert.equal(preview.fixtureSha256, TODOMVC_SHA256, 'TodoMVC Harbor fixture SHA-256 mismatch; refusing to proceed')
  assert.equal(sha256Text(preview.originalText), TODOMVC_SHA256)
  const originalDoc = parseDesignDocument(preview.originalText)
  const v1Bytes = serializeDesignDocument(threeScreenDocument())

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
  const modePick = ui.locator('[data-role="mode-pick"]')
  const modePreview = ui.locator('[data-role="mode-preview"]')
  const pathKettle = inspector.locator('[data-inspector-ancestor="all-row-kettle"]')
  const kettleCopy = stage.locator('[data-element-id="all-row-kettle-copy"]')
  const kettleMark = stage.locator('[data-element-id="all-row-kettle-mark"]')

  const activeInfo = () =>
    liveFrame(page).evaluate(() => {
      const el = document.activeElement as HTMLElement | null
      return {
        tag: el?.tagName ?? '',
        inspector: el?.getAttribute('data-inspector') ?? '',
        tab: el?.getAttribute('data-inspector-tab') ?? '',
        density: el?.getAttribute('data-card-density') ?? '',
        tone: el?.getAttribute('data-inspector') === 'badge-tone' ? (el as HTMLSelectElement).value : ''
      }
    })

  const cardAttrs = (id: string) =>
    liveFrame(page).evaluate((elementId) => {
      const el = document.querySelector(`[data-element-id="${elementId}"]`) as HTMLElement | null
      return {
        surface: el?.getAttribute('data-surface') ?? '',
        border: el?.getAttribute('data-border') ?? '',
        density: el?.getAttribute('data-density') ?? '',
        padding: el?.getAttribute('data-padding') ?? '',
        gap: el?.getAttribute('data-gap') ?? ''
      }
    }, id)

  const markAttrs = (id: string) =>
    liveFrame(page).evaluate((elementId) => {
      const el = document.querySelector(`[data-element-id="${elementId}"]`) as HTMLElement | null
      return {
        tone: el?.getAttribute('data-tone') ?? '',
        variant: el?.getAttribute('data-variant') ?? '',
        hasDot: Boolean(el?.querySelector('.od-badge-dot')),
        text: el?.textContent ?? ''
      }
    }, id)

  const kettleGeometry = () =>
    liveFrame(page).evaluate(() => {
      const card = document.querySelector('[data-element-id="all-row-kettle"]') as HTMLElement
      const inspectorEl = document.querySelector('[data-role="inspector"]') as HTMLElement
      const stageEl = document.querySelector('[data-role="stage"]') as HTMLElement
      const m = card.getBoundingClientRect()
      const i = inspectorEl.getBoundingClientRect()
      const s = stageEl.getBoundingClientRect()
      const overlap = !(
        m.bottom <= i.top + 0.5 ||
        m.top >= i.bottom - 0.5 ||
        m.right <= i.left + 0.5 ||
        m.left >= i.right - 0.5
      )
      const visible = m.bottom > s.top + 1 && m.top < s.bottom - 1 && m.right > s.left + 1 && m.left < s.right - 1
      return { overlap, visible, cardTop: m.top, cardBottom: m.bottom, inspectorTop: i.top }
    })

  async function clickFilters(label: string) {
    const beforeCount = (await edits(page)).length
    await stage.locator('[data-element-id="all-filter-active"]').click()
    await stage.locator('.artboard--v2[data-screen-id="screen-active"]').waitFor({ state: 'visible' })
    await stage.locator('[data-element-id="active-filter-completed"]').click()
    await stage.locator('.artboard--v2[data-screen-id="screen-completed"]').waitFor({ state: 'visible' })
    await stage.locator('[data-element-id="completed-filter-all"]').click()
    await stage.locator('.artboard--v2[data-screen-id="screen-all"]').waitFor({ state: 'visible' })
    assert.equal((await edits(page)).length, beforeCount, `${label}: filter navigation must not applyEdit`)
  }

  await stage.locator('.artboard--v2[data-screen-id="screen-all"]').waitFor({ state: 'visible' })
  await clickFilters('start preview')

  await modePick.click()
  await kettleCopy.click()
  await inspector.waitFor({ state: 'visible' })
  assert.equal(await inspector.locator('[data-inspector-tab="props"]').getAttribute('aria-selected'), 'true')
  await pathKettle.click()
  assert.equal(
    await inspector.locator('[data-inspector="selection-name"]').innerText(),
    '卡片 · 任务行 · Rinse the camping kettle'
  )
  assert.equal(await inspector.locator('[data-inspector-tab="props"]').getAttribute('aria-selected'), 'true')
  await inspector.locator('[data-inspector="card-group"]').waitFor({ state: 'visible' })
  const opened = await activeInfo()
  assert.notEqual(opened.tag, 'BODY', `parent card focus ${JSON.stringify(opened)}`)
  assert.ok(
    opened.density === 'compact' || opened.inspector === 'card-padding',
    `parent card focus ${JSON.stringify(opened)}`
  )
  assert.equal(await inspector.locator('[data-inspector="card-surface"]').inputValue(), 'muted')
  assert.equal(await inspector.locator('[data-inspector="card-border"]').inputValue(), 'subtle')
  assert.equal(await inspector.locator('[data-inspector="props-confirm"]').isDisabled(), true)
  assert.equal((await edits(page)).length, 0, 'opening properties must not applyEdit')
  await inspector.locator('[data-inspector="card-surface"]').selectOption('muted')
  await inspector.locator('[data-inspector="card-border"]').selectOption('subtle')
  assert.equal(await inspector.locator('[data-inspector="props-confirm"]').isDisabled(), true)
  assert.equal((await edits(page)).length, 0, 'reselecting current surface/border must not applyEdit')
  const before = await cardAttrs('all-row-kettle')
  assert.equal(before.surface, 'muted')
  assert.equal(before.border, 'subtle')
  assert.equal(before.density, 'compact')
  const atlasBefore = await cardAttrs('all-row-atlas')
  const markBefore = await markAttrs('all-row-kettle-mark')
  await capture(page, '01-1440-card-surface-open.png')
  console.log('1. 1440 pick kettle copy, elevate to parent card: 属性, density focus, surface/border current, zero writes')

  await inspector.locator('[data-inspector="card-surface"]').selectOption('accent-soft')
  await inspector.locator('[data-inspector="card-border"]').selectOption('default')
  await inspector.locator('[data-card-density="spacious"]').click()
  await waitLayout(page)
  const comboPreview = await cardAttrs('all-row-kettle')
  assert.equal(comboPreview.surface, 'accent-soft')
  assert.equal(comboPreview.border, 'default')
  assert.equal(comboPreview.density, 'spacious')
  assert.deepEqual(await cardAttrs('all-row-atlas'), atlasBefore)
  assert.deepEqual(await markAttrs('all-row-kettle-mark'), markBefore)
  assert.equal((await edits(page)).length, 0, 'combo preview must not applyEdit')
  await inspector.locator('[data-inspector="props-cancel"]').click()
  await waitLayout(page)
  assert.deepEqual(await cardAttrs('all-row-kettle'), before)
  assert.equal((await edits(page)).length, 0, 'cancel must not applyEdit')
  await capture(page, '02-1440-card-surface-cancel-restored.png')
  console.log('2. 1440 density+surface+border preview then cancel; atlas/Done unchanged; zero writes')

  await inspector.locator('[data-inspector="card-surface"]').selectOption('accent-soft')
  await inspector.locator('[data-inspector="card-border"]').selectOption('default')
  await waitLayout(page)
  const previewAttrs = await cardAttrs('all-row-kettle')
  assert.equal(previewAttrs.surface, 'accent-soft')
  assert.equal(previewAttrs.border, 'default')
  assert.equal(previewAttrs.density, 'compact')
  const previewGeo = await kettleGeometry()
  assert.equal(previewGeo.visible, true, `1440 preview card must be on canvas ${JSON.stringify(previewGeo)}`)
  assert.equal(previewGeo.overlap, false, `1440 preview card must not sit under inspector ${JSON.stringify(previewGeo)}`)
  assert.equal((await edits(page)).length, 0, 'preview must not applyEdit')
  await capture(page, '03-1440-card-surface-preview-accent-default.png')

  const editsBeforeFirst = (await edits(page)).length
  await inspector.locator('[data-inspector="props-confirm"]').click()
  await waitEdits(page, editsBeforeFirst)
  const afterConfirm = await edits(page)
  assert.equal(afterConfirm.length, 1, 'explicit confirm must write once')
  assert.equal(afterConfirm[0]?.baseVersion, 1, 'confirm must pass baseVersion 1')
  const written = parseDesignDocument(afterConfirm[0]?.text ?? '')
  const writtenKettle = requireCard(findNode(written, 'all-row-kettle')?.node, 'written kettle')
  const originalKettle = requireCard(findNode(originalDoc, 'all-row-kettle')?.node, 'original kettle')
  assert.equal(writtenKettle.surface, 'accent-soft')
  assert.equal(writtenKettle.border, 'default')
  assert.equal(writtenKettle.density, originalKettle.density)
  assert.equal(writtenKettle.padding, originalKettle.padding)
  assert.equal(writtenKettle.gap, originalKettle.gap)
  assert.equal(writtenKettle.radius, originalKettle.radius)
  assert.equal(writtenKettle.shadow, originalKettle.shadow)
  assert.deepEqual(writtenKettle.children, originalKettle.children)
  assert.deepEqual(findNode(written, 'all-row-atlas')?.node, findNode(originalDoc, 'all-row-atlas')?.node)
  assert.deepEqual(findNode(written, 'all-row-kettle-mark')?.node, findNode(originalDoc, 'all-row-kettle-mark')?.node)
  assert.deepEqual(findNode(written, 'all-row-kettle-copy')?.node, findNode(originalDoc, 'all-row-kettle-copy')?.node)
  assert.deepEqual(written.screens[1], originalDoc.screens[1])
  assert.deepEqual(written.screens[2], originalDoc.screens[2])
  await capture(page, '04-1440-card-surface-confirmed.png')
  console.log('3. 1440 confirm: one versioned write; only all-row-kettle surface/border')

  // Simulated Save + Reopen via isolated host buttons
  const readyBeforeReopen = await readyCount(page)
  await page.locator('[data-host="save"]').click()
  await page.locator('[data-host="reopen"]').click()
  await page.waitForFunction(
    (prev) => window.evidence.filter((item) => item.type === 'ready').length > prev,
    readyBeforeReopen
  )
  await stage.locator('.artboard--v2[data-screen-id="screen-all"]').waitFor({ state: 'visible' })
  await waitLayout(page)
  const reopened = await cardAttrs('all-row-kettle')
  assert.equal(reopened.surface, 'accent-soft')
  assert.equal(reopened.border, 'default')
  assert.equal(reopened.density, 'compact')
  assert.equal((await edits(page)).length, 1, 'simulated save/reopen must not applyEdit again')
  await clickFilters('after save and reopen')
  console.log('4. Isolated host simulated save/reopen keeps accent-soft/default and filter jumps')

  await modePick.click()
  await kettleCopy.click()
  await inspector.waitFor({ state: 'visible' })
  await pathKettle.click()
  await inspector.locator('[data-inspector="card-group"]').waitFor({ state: 'visible' })
  await inspector.locator('[data-card-density="spacious"]').click()
  await inspector.locator('[data-inspector="card-padding"]').selectOption('xl')
  await inspector.locator('[data-inspector="card-gap"]').selectOption('lg')
  const editsBeforeDensity = (await edits(page)).length
  await inspector.locator('[data-inspector="props-confirm"]').click()
  await waitEdits(page, editsBeforeDensity)
  const afterDensity = await edits(page)
  assert.equal(afterDensity.length, 2, 'density combo confirm must add one write')
  const densityWritten = parseDesignDocument(afterDensity[1]?.text ?? '')
  const densityKettle = requireCard(findNode(densityWritten, 'all-row-kettle')?.node, 'density kettle')
  assert.equal(densityKettle.density, 'spacious')
  assert.equal(densityKettle.padding, 'xl')
  assert.equal(densityKettle.gap, 'lg')
  assert.equal(densityKettle.surface, 'accent-soft')
  assert.equal(densityKettle.border, 'default')
  assert.deepEqual(findNode(densityWritten, 'all-row-atlas')?.node, findNode(originalDoc, 'all-row-atlas')?.node)
  await page.locator('[data-host="save"]').click()
  console.log('5. density/padding/gap combo writes once; surface/border kept')

  await inspector.locator('[data-inspector="card-surface"]').selectOption('canvas')
  await waitLayout(page)
  assert.equal((await cardAttrs('all-row-kettle')).surface, 'canvas')
  assert.equal((await edits(page)).length, 2)
  await page.locator('[data-host="external"]').click()
  await ui.locator('[data-role="banner-bar"]').waitFor({ state: 'visible' })
  assert.equal(await inspector.locator('[data-inspector="props-confirm"]').isDisabled(), true)
  await inspector.locator('[data-inspector="props-resume"]').click()
  await ui.locator('[data-role="banner-bar"]').waitFor({ state: 'hidden' })
  assert.equal((await cardAttrs('all-row-kettle')).surface, 'accent-soft')
  assert.equal((await cardAttrs('all-row-kettle')).border, 'default')
  assert.equal((await edits(page)).length, 2, 'stale resume must not add writes')
  console.log('6. preview during stale version is refused; resume keeps saved surface')

  await kettleMark.click()
  await inspector.locator('[data-inspector="badge-group"]').waitFor({ state: 'visible' })
  assert.equal(await inspector.locator('[data-inspector-tab="props"]').getAttribute('aria-selected'), 'true')
  const badgeFocus = await activeInfo()
  assert.notEqual(badgeFocus.tag, 'BODY', `badge focus ${JSON.stringify(badgeFocus)}`)
  assert.equal(badgeFocus.inspector, 'badge-tone', `badge focus ${JSON.stringify(badgeFocus)}`)
  await inspector.locator('[data-inspector="badge-tone"]').selectOption('success')
  await inspector.locator('[data-inspector="props-cancel"]').click()
  assert.deepEqual(await markAttrs('all-row-kettle-mark'), markBefore)
  assert.equal((await edits(page)).length, 2, 'badge cancel must not add writes')
  console.log('7. v2 badge 属性 still opens with tone focus; cancel zero extra writes')

  // Narrow 520px via isolated host width toggle
  await page.locator('[data-width="520"]').click()
  await waitLayout(page)
  assert.equal(await liveFrame(page).evaluate(() => window.innerWidth), 520)
  await modePreview.click()
  await modePick.click()
  await kettleCopy.click()
  await inspector.waitFor({ state: 'visible' })
  await pathKettle.click()
  await inspector.locator('[data-inspector="card-group"]').waitFor({ state: 'visible' })
  const narrow520Focus = await activeInfo()
  assert.notEqual(narrow520Focus.tag, 'BODY', `520 parent focus ${JSON.stringify(narrow520Focus)}`)
  await inspector.locator('[data-inspector="card-surface"]').selectOption('canvas')
  await inspector.locator('[data-inspector="card-border"]').selectOption('none')
  await waitLayout(page)
  assert.equal((await cardAttrs('all-row-kettle')).surface, 'canvas')
  assert.equal((await cardAttrs('all-row-kettle')).border, 'none')
  const narrow520Geo = await kettleGeometry()
  assert.equal(narrow520Geo.visible, true, `520 preview card must be on canvas ${JSON.stringify(narrow520Geo)}`)
  assert.equal(narrow520Geo.overlap, false, `520 preview card must not sit under inspector ${JSON.stringify(narrow520Geo)}`)
  assert.equal((await edits(page)).length, 2)
  await capture(page, '05-520-card-surface-preview.png')
  await inspector.locator('[data-inspector="props-cancel"]').click()
  await waitLayout(page)
  assert.equal((await cardAttrs('all-row-kettle')).surface, 'accent-soft')
  assert.equal((await cardAttrs('all-row-kettle')).border, 'default')
  assert.equal((await edits(page)).length, 2, '520 cancel must not add writes')
  await inspector.locator('[data-inspector="card-surface"]').selectOption('canvas')
  await waitLayout(page)
  await modePreview.click()
  await inspector.waitFor({ state: 'hidden' })
  await waitLayout(page)
  assert.equal((await cardAttrs('all-row-kettle')).surface, 'accent-soft')
  assert.equal((await cardAttrs('all-row-kettle')).border, 'default')
  assert.equal((await edits(page)).length, 2, '520 exit preview must not add writes')
  await clickFilters('520 after exit')
  await capture(page, '06-520-card-surface-exit.png')
  console.log('8. 520 parent card 属性 preview visible without covering card; cancel/exit restore and keep filter jumps')

  // Narrow 680px via isolated host width toggle
  await page.locator('[data-width="680"]').click()
  await waitLayout(page)
  assert.equal(await liveFrame(page).evaluate(() => window.innerWidth), 680)
  await modePick.click()
  await kettleCopy.click()
  await inspector.waitFor({ state: 'visible' })
  await pathKettle.click()
  await inspector.locator('[data-inspector="card-group"]').waitFor({ state: 'visible' })
  const narrow680Focus = await activeInfo()
  assert.notEqual(narrow680Focus.tag, 'BODY', `680 parent focus ${JSON.stringify(narrow680Focus)}`)
  await inspector.locator('[data-inspector="card-surface"]').selectOption('canvas')
  await inspector.locator('[data-inspector="card-border"]').selectOption('none')
  await waitLayout(page)
  assert.equal((await cardAttrs('all-row-kettle')).surface, 'canvas')
  assert.equal((await cardAttrs('all-row-kettle')).border, 'none')
  const narrow680Geo = await kettleGeometry()
  assert.equal(narrow680Geo.visible, true, `680 preview card must be on canvas ${JSON.stringify(narrow680Geo)}`)
  assert.equal(narrow680Geo.overlap, false, `680 preview card must not sit under inspector ${JSON.stringify(narrow680Geo)}`)
  assert.equal((await edits(page)).length, 2)
  await capture(page, '07-680-card-surface-preview.png')
  await modePreview.click()
  await inspector.waitFor({ state: 'hidden' })
  await waitLayout(page)
  assert.equal((await cardAttrs('all-row-kettle')).surface, 'accent-soft')
  assert.equal((await cardAttrs('all-row-kettle')).border, 'default')
  assert.equal((await edits(page)).length, 2, '680 exit preview must not add writes')
  await capture(page, '08-680-card-surface-exit.png')
  console.log('9. 680 parent card 属性 preview visible without covering card; exit preview restores, zero extra writes')

  // Legacy v1 heading/button regression at wide 1440px
  await page.locator('[data-width="wide"]').click()
  await waitLayout(page)
  assert.equal(await liveFrame(page).evaluate(() => window.innerWidth), 1440)
  await liveFrame(page).evaluate((text) => {
    const win = window as unknown as { __simHost: { pushExternal(t: string): void } }
    win.__simHost.pushExternal(text)
  }, v1Bytes)
  await stage.locator('.artboard:not(.artboard--v2)').waitFor({ state: 'visible' })
  await modePick.click()
  await stage.getByRole('heading', { name: '项目列表' }).click()
  await inspector.waitFor({ state: 'visible' })
  assert.equal(await inspector.locator('[data-inspector-tab="props"]').getAttribute('aria-selected'), 'true')
  assert.equal(await inspector.locator('[data-inspector="copy-group"]').isVisible(), true)
  const v1HeadingFocus = await activeInfo()
  assert.equal(v1HeadingFocus.inspector, 'copy-input', `v1 heading focus ${JSON.stringify(v1HeadingFocus)}`)
  await capture(page, '09-1440-v1-heading-props.png')
  await modePreview.click()
  await stage.getByRole('button', { name: '打开 Alpha', exact: true }).click()
  await stage.getByRole('heading', { name: '项目 Alpha' }).waitFor()
  assert.equal((await edits(page)).length, 2)

  const sourceStill = createHash('sha256')
    .update(Buffer.from(await Bun.file(preview.fixturePath).arrayBuffer()))
    .digest('hex')
  assert.equal(sourceStill, TODOMVC_SHA256, 'source fixture must remain unmodified')
  assert.deepEqual(pageErrors, [])
  console.log(`10. v1 heading/button keep 属性 and nav; source fixture unchanged. Chromium ${browser.version()}`)
} finally {
  await browser?.close()
  preview?.stop()
}
