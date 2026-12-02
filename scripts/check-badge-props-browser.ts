// Isolated Chromium check for v2 badge tone/variant/dot in-place
// properties. Reuses card preview/cancel/versioned confirm and inspector focus rules.
// Uses the default isolated host (real editor/main.ts, 127.0.0.1, sandbox="allow-scripts")
// with the repo's examples/todomvc-harbor.odesign fixture. Host Save / Reopen are simulated.
// Real Orca desktop loading, native dialogs, and Bot send are not this check.
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { createRequire } from 'node:module'
import { mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import type { Browser, BrowserType, Page } from 'playwright'
import { findNode, parseDesignDocument, serializeDesignDocument } from '../editor/document'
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
  const kettleMark = stage.locator('[data-element-id="all-row-kettle-mark"]')
  const atlasMark = stage.locator('[data-element-id="all-row-atlas-mark"]')
  const kettleCopy = stage.locator('[data-element-id="all-row-kettle-copy"]')
  const kettleCheck = stage.locator('[data-element-id="all-row-kettle-check"]')

  const activeInfo = () =>
    liveFrame(page).evaluate(() => {
      const el = document.activeElement as HTMLElement | null
      return {
        tag: el?.tagName ?? '',
        inspector: el?.getAttribute('data-inspector') ?? '',
        variant: el?.getAttribute('data-badge-variant') ?? '',
        tab: el?.getAttribute('data-inspector-tab') ?? '',
        tone: el?.getAttribute('data-inspector') === 'badge-tone' ? (el as HTMLSelectElement).value : ''
      }
    })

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

  const markGeometry = () =>
    liveFrame(page).evaluate(() => {
      const mark = document.querySelector('[data-element-id="all-row-kettle-mark"]') as HTMLElement
      const inspectorEl = document.querySelector('[data-role="inspector"]') as HTMLElement
      const stageEl = document.querySelector('[data-role="stage"]') as HTMLElement
      const m = mark.getBoundingClientRect()
      const i = inspectorEl.getBoundingClientRect()
      const s = stageEl.getBoundingClientRect()
      const overlap = !(
        m.bottom <= i.top + 0.5 ||
        m.top >= i.bottom - 0.5 ||
        m.right <= i.left + 0.5 ||
        m.left >= i.right - 0.5
      )
      const visible = m.bottom > s.top + 1 && m.top < s.bottom - 1 && m.right > s.left + 1 && m.left < s.right - 1
      return { overlap, visible, markTop: m.top, markBottom: m.bottom, inspectorTop: i.top }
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
  await kettleMark.click()
  await inspector.waitFor({ state: 'visible' })
  assert.equal(await inspector.locator('[data-inspector-tab="props"]').getAttribute('aria-selected'), 'true')
  await inspector.locator('[data-inspector="badge-group"]').waitFor({ state: 'visible' })
  assert.equal(await inspector.locator('[data-inspector-tab="request"]').isVisible(), true)
  const opened = await activeInfo()
  assert.notEqual(opened.tag, 'BODY', `badge open focus ${JSON.stringify(opened)}`)
  assert.equal(opened.inspector, 'badge-tone', `badge open focus ${JSON.stringify(opened)}`)
  assert.equal(await inspector.locator('[data-inspector="props-confirm"]').isDisabled(), true)
  assert.equal((await edits(page)).length, 0, 'opening properties must not applyEdit')
  await inspector.locator('[data-inspector="badge-tone"]').selectOption('neutral')
  assert.equal(await inspector.locator('[data-inspector="props-confirm"]').isDisabled(), true)
  assert.equal((await edits(page)).length, 0, 'reselecting current tone must not applyEdit')
  const before = await markAttrs('all-row-kettle-mark')
  assert.equal(before.tone, 'neutral')
  assert.equal(before.variant, 'outline')
  assert.equal(before.hasDot, false)
  const atlasBefore = await markAttrs('all-row-atlas-mark')
  await capture(page, '01-1440-badge-props-open.png')
  console.log('1. 1440 pick Done badge: 属性 default, tone focus, 提修改 present, zero writes')

  // Real keyboard operation across badge controls (tone select -> Tab to solid variant -> Space -> Tab to dot -> Space)
  await inspector.locator('[data-inspector="badge-tone"]').selectOption('success')
  await page.keyboard.press('Tab')
  await page.keyboard.press('Tab')
  await page.keyboard.press('Tab')
  const variantFocus = await activeInfo()
  assert.equal(variantFocus.variant, 'solid', `Tab from badge-tone must reach solid variant ${JSON.stringify(variantFocus)}`)
  await page.keyboard.press('Space')
  await page.keyboard.press('Tab')
  const dotFocus = await activeInfo()
  assert.equal(dotFocus.inspector, 'badge-dot', `Tab from solid variant must reach badge-dot ${JSON.stringify(dotFocus)}`)
  await page.keyboard.press('Space')
  await waitLayout(page)
  const previewMark = await markAttrs('all-row-kettle-mark')
  assert.equal(previewMark.tone, 'success')
  assert.equal(previewMark.variant, 'solid')
  assert.equal(previewMark.hasDot, true)
  assert.match(previewMark.text, /Done/)
  assert.deepEqual(await markAttrs('all-row-atlas-mark'), atlasBefore)
  const previewGeo = await markGeometry()
  assert.equal(previewGeo.visible, true, `1440 preview mark must be on canvas ${JSON.stringify(previewGeo)}`)
  assert.equal(previewGeo.overlap, false, `1440 preview mark must not sit under inspector ${JSON.stringify(previewGeo)}`)
  assert.equal((await edits(page)).length, 0, 'preview must not applyEdit')
  await capture(page, '02-1440-badge-preview-success-solid-dot.png')

  await inspector.locator('[data-inspector="props-cancel"]').click()
  await waitLayout(page)
  assert.deepEqual(await markAttrs('all-row-kettle-mark'), before)
  assert.deepEqual(await markAttrs('all-row-atlas-mark'), atlasBefore)
  assert.equal((await edits(page)).length, 0, 'cancel must not applyEdit')
  await capture(page, '03-1440-badge-cancel-restored.png')
  console.log('2. 1440 keyboard-operable success/solid/dot preview visible; atlas unchanged; cancel zero writes')

  await inspector.locator('[data-inspector="badge-tone"]').selectOption('success')
  await inspector.locator('[data-badge-variant="solid"]').click()
  await inspector.locator('[data-inspector="badge-dot"]').check()
  const editsBeforeConfirm = (await edits(page)).length
  await inspector.locator('[data-inspector="props-confirm"]').click()
  await waitEdits(page, editsBeforeConfirm)
  const afterConfirm = await edits(page)
  assert.equal(afterConfirm.length, 1, 'explicit confirm must write once')
  assert.equal(afterConfirm[0]?.baseVersion, 1, 'confirm must pass baseVersion 1')
  const written = parseDesignDocument(afterConfirm[0]?.text ?? '')
  const writtenMark = findNode(written, 'all-row-kettle-mark')?.node
  assert.ok(writtenMark && writtenMark.kind === 'badge')
  assert.equal(writtenMark.text, 'Done')
  assert.equal(writtenMark.tone, 'success')
  assert.equal(writtenMark.variant, 'solid')
  assert.equal(writtenMark.dot, true)
  const writtenCard = findNode(written, 'all-row-kettle')?.node
  const originalCard = findNode(originalDoc, 'all-row-kettle')?.node
  assert.ok(writtenCard && writtenCard.kind === 'card' && originalCard && originalCard.kind === 'card')
  assert.equal(writtenCard.density, originalCard.density)
  assert.equal(writtenCard.padding, originalCard.padding)
  assert.equal(writtenCard.gap, originalCard.gap)
  assert.equal(writtenCard.surface, originalCard.surface)
  assert.equal(writtenCard.label, originalCard.label)
  assert.deepEqual(findNode(written, 'all-row-atlas-mark')?.node, findNode(originalDoc, 'all-row-atlas-mark')?.node)
  assert.deepEqual(findNode(written, 'all-row-kettle-check')?.node, findNode(originalDoc, 'all-row-kettle-check')?.node)
  assert.deepEqual(findNode(written, 'all-row-kettle-copy')?.node, findNode(originalDoc, 'all-row-kettle-copy')?.node)
  assert.deepEqual(written.screens[1], originalDoc.screens[1])
  assert.deepEqual(written.screens[2], originalDoc.screens[2])
  await capture(page, '04-1440-badge-confirmed.png')
  console.log('3. 1440 confirm: one versioned write; only all-row-kettle-mark tone/variant/dot changed; card/atlas unchanged')

  // Simulated Save + Reopen via isolated host buttons
  const readyBeforeReopen = await readyCount(page)
  await page.locator('[data-host="save"]').click()
  await page.locator('[data-host="reopen"]').click()
  await page.waitForFunction((prev) => window.evidence.filter((item) => item.type === 'ready').length > prev, readyBeforeReopen)
  await stage.locator('.artboard--v2[data-screen-id="screen-all"]').waitFor({ state: 'visible' })
  await waitLayout(page)
  const reopened = await markAttrs('all-row-kettle-mark')
  assert.equal(reopened.tone, 'success')
  assert.equal(reopened.variant, 'solid')
  assert.equal(reopened.hasDot, true)
  assert.equal((await edits(page)).length, 1, 'simulated save/reopen must not applyEdit again')
  await clickFilters('after save and reopen')
  console.log('4. Isolated host simulated save/reopen keeps success/solid/dot and filter jumps')

  await modePick.click()
  await kettleCopy.click()
  assert.equal(await inspector.locator('[data-inspector-tab="props"]').getAttribute('aria-selected'), 'true')
  await inspector.locator('[data-inspector="text-group"]').waitFor({ state: 'visible' })
  const copyFocus = await activeInfo()
  assert.equal(copyFocus.inspector, 'copy-input')
  await kettleCheck.click()
  assert.equal(await inspector.locator('[data-inspector-tab="request"]').getAttribute('aria-selected'), 'true')
  await inspector.locator('[data-inspector="request-intent"]').waitFor({ state: 'visible' })
  const fieldFocus = await activeInfo()
  assert.equal(fieldFocus.inspector, 'request-intent')
  console.log('5. v2 text opens 属性 with copy focus; field without new props still opens 提修改 with request-intent focus')

  await kettleMark.click()
  await inspector.locator('[data-inspector="badge-group"]').waitFor({ state: 'visible' })
  await inspector.locator('[data-inspector="badge-tone"]').selectOption('warning')
  await waitLayout(page)
  assert.equal((await markAttrs('all-row-kettle-mark')).tone, 'warning')
  assert.equal((await edits(page)).length, 1)
  await page.locator('[data-host="external"]').click()
  await ui.locator('[data-role="banner-bar"]').waitFor({ state: 'visible' })
  assert.equal(await inspector.locator('[data-inspector="props-confirm"]').isDisabled(), true)
  await inspector.locator('[data-inspector="props-resume"]').click()
  await ui.locator('[data-role="banner-bar"]').waitFor({ state: 'hidden' })
  assert.equal((await markAttrs('all-row-kettle-mark')).tone, 'success')
  assert.equal((await edits(page)).length, 1, 'stale resume must not add writes')
  console.log('6. preview during stale version is refused; resume keeps saved appearance')

  // Narrow 520px via isolated host width toggle
  await page.locator('[data-width="520"]').click()
  await waitLayout(page)
  assert.equal(await liveFrame(page).evaluate(() => window.innerWidth), 520)
  await modePreview.click()
  await modePick.click()
  await kettleMark.click()
  await inspector.waitFor({ state: 'visible' })
  assert.equal(await inspector.locator('[data-inspector-tab="props"]').getAttribute('aria-selected'), 'true')
  await inspector.locator('[data-inspector="badge-group"]').waitFor({ state: 'visible' })
  const narrow520Focus = await activeInfo()
  assert.notEqual(narrow520Focus.tag, 'BODY', `520 badge focus ${JSON.stringify(narrow520Focus)}`)
  assert.equal(narrow520Focus.inspector, 'badge-tone', `520 badge focus ${JSON.stringify(narrow520Focus)}`)
  await inspector.locator('[data-inspector="badge-tone"]').selectOption('info')
  await inspector.locator('[data-badge-variant="soft"]').click()
  await inspector.locator('[data-inspector="badge-dot"]').uncheck()
  await waitLayout(page)
  const narrow520Mark = await markAttrs('all-row-kettle-mark')
  assert.equal(narrow520Mark.tone, 'info')
  assert.equal(narrow520Mark.variant, 'soft')
  assert.equal(narrow520Mark.hasDot, false)
  const narrow520Geo = await markGeometry()
  assert.equal(narrow520Geo.visible, true, `520 preview mark must be on canvas ${JSON.stringify(narrow520Geo)}`)
  assert.equal(narrow520Geo.overlap, false, `520 preview mark must not sit under inspector ${JSON.stringify(narrow520Geo)}`)
  assert.equal((await edits(page)).length, 1)
  await capture(page, '05-520-badge-preview.png')
  await modePreview.click()
  await inspector.waitFor({ state: 'hidden' })
  await waitLayout(page)
  const after520Exit = await markAttrs('all-row-kettle-mark')
  assert.equal(after520Exit.tone, 'success')
  assert.equal(after520Exit.variant, 'solid')
  assert.equal(after520Exit.hasDot, true)
  assert.equal((await edits(page)).length, 1, '520 exit preview must not add writes')
  await clickFilters('520 after exit')
  await capture(page, '06-520-exit-preview.png')
  console.log('7. 520 badge 属性 preview visible without covering mark; exit preview restores and keeps filter jumps')

  // Narrow 680px via isolated host width toggle
  await page.locator('[data-width="680"]').click()
  await waitLayout(page)
  assert.equal(await liveFrame(page).evaluate(() => window.innerWidth), 680)
  await modePick.click()
  await kettleMark.click()
  await inspector.waitFor({ state: 'visible' })
  assert.equal(await inspector.locator('[data-inspector-tab="props"]').getAttribute('aria-selected'), 'true')
  await inspector.locator('[data-inspector="badge-group"]').waitFor({ state: 'visible' })
  const narrow680Focus = await activeInfo()
  assert.notEqual(narrow680Focus.tag, 'BODY', `680 badge focus ${JSON.stringify(narrow680Focus)}`)
  assert.equal(narrow680Focus.inspector, 'badge-tone', `680 badge focus ${JSON.stringify(narrow680Focus)}`)
  await inspector.locator('[data-inspector="badge-tone"]').selectOption('info')
  await inspector.locator('[data-badge-variant="soft"]').click()
  await waitLayout(page)
  const narrow680Geo = await markGeometry()
  assert.equal(narrow680Geo.visible, true, `680 preview mark must be on canvas ${JSON.stringify(narrow680Geo)}`)
  assert.equal(narrow680Geo.overlap, false, `680 preview mark must not sit under inspector ${JSON.stringify(narrow680Geo)}`)
  assert.equal((await edits(page)).length, 1)
  await capture(page, '07-680-badge-preview.png')
  await modePreview.click()
  await inspector.waitFor({ state: 'hidden' })
  await waitLayout(page)
  assert.equal((await markAttrs('all-row-kettle-mark')).tone, 'success')
  assert.equal((await edits(page)).length, 1, '680 exit preview must not add writes')
  await capture(page, '08-680-exit-preview.png')
  console.log('8. 680 badge 属性 preview visible without covering mark; exit preview restores, zero extra writes')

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
  assert.equal((await edits(page)).length, 1)

  const sourceStill = createHash('sha256')
    .update(Buffer.from(await Bun.file(preview.fixturePath).arrayBuffer()))
    .digest('hex')
  assert.equal(sourceStill, TODOMVC_SHA256, 'source fixture must remain unmodified')
  assert.deepEqual(pageErrors, [])
  console.log(`9. v1 heading/button keep 属性 and nav; source fixture unchanged. Chromium ${browser.version()}`)
} finally {
  await browser?.close()
  preview?.stop()
}
