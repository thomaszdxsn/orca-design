// Isolated Chromium check for v2 text copy/size/tone in-place
// properties. Reuses the inspector property session, live preview, cancel, and versioned confirm.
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
  type DesignNode,
  type TextNode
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
const SELECT_ALL_KEY = process.platform === 'darwin' ? 'Meta+a' : 'Control+a'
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

function requireText(node: DesignNode | undefined, label: string): TextNode {
  assert.ok(node && node.kind === 'text', label)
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
  const kettleCheck = stage.locator('[data-element-id="all-row-kettle-check"]')

  const activeInfo = () =>
    liveFrame(page).evaluate(() => {
      const el = document.activeElement as HTMLElement | null
      return {
        tag: el?.tagName ?? '',
        inspector: el?.getAttribute('data-inspector') ?? '',
        tab: el?.getAttribute('data-inspector-tab') ?? '',
        density: el?.getAttribute('data-card-density') ?? ''
      }
    })

  const copyAttrs = (id: string) =>
    liveFrame(page).evaluate((elementId) => {
      const el = document.querySelector(`[data-element-id="${elementId}"]`) as HTMLElement | null
      return {
        text: el?.textContent ?? '',
        size: el?.getAttribute('data-size') ?? '',
        tone: el?.getAttribute('data-tone') ?? '',
        weight: el?.getAttribute('data-weight') ?? ''
      }
    }, id)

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

  const copyGeometry = () =>
    liveFrame(page).evaluate(() => {
      const copy = document.querySelector('[data-element-id="all-row-kettle-copy"]') as HTMLElement
      const inspectorEl = document.querySelector('[data-role="inspector"]') as HTMLElement
      const stageEl = document.querySelector('[data-role="stage"]') as HTMLElement
      const m = copy.getBoundingClientRect()
      const i = inspectorEl.getBoundingClientRect()
      const s = stageEl.getBoundingClientRect()
      const overlap = !(
        m.bottom <= i.top + 0.5 ||
        m.top >= i.bottom - 0.5 ||
        m.right <= i.left + 0.5 ||
        m.left >= i.right - 0.5
      )
      const visible = m.bottom > s.top + 1 && m.top < s.bottom - 1 && m.right > s.left + 1 && m.left < s.right - 1
      return { overlap, visible, copyTop: m.top, copyBottom: m.bottom, inspectorTop: i.top }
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

  // 1. 1440 pick kettle copy -> 属性 tab, copy-input focus, current values, zero writes
  await modePick.click()
  await kettleCopy.click()
  await inspector.waitFor({ state: 'visible' })
  assert.equal(
    await inspector.locator('[data-inspector="selection-name"]').innerText(),
    '文案 · Rinse the camping kettle'
  )
  assert.equal(await inspector.locator('[data-inspector-tab="props"]').getAttribute('aria-selected'), 'true')
  assert.equal(await inspector.locator('[data-inspector-tab="request"]').isVisible(), true)
  await inspector.locator('[data-inspector="copy-group"]').waitFor({ state: 'visible' })
  await inspector.locator('[data-inspector="text-group"]').waitFor({ state: 'visible' })
  const opened = await activeInfo()
  assert.notEqual(opened.tag, 'BODY', `kettle copy focus ${JSON.stringify(opened)}`)
  assert.equal(opened.inspector, 'copy-input', `kettle copy focus ${JSON.stringify(opened)}`)
  assert.equal(await inspector.locator('[data-inspector="copy-input"]').inputValue(), 'Rinse the camping kettle')
  assert.equal(await inspector.locator('[data-inspector="text-size"]').inputValue(), 'md')
  assert.equal(await inspector.locator('[data-inspector="text-tone"]').inputValue(), 'muted')
  assert.equal(await inspector.locator('[data-inspector="props-confirm"]').isDisabled(), true)
  assert.equal((await edits(page)).length, 0, 'opening text properties must not applyEdit')
  await inspector.locator('[data-inspector="text-size"]').selectOption('md')
  await inspector.locator('[data-inspector="text-tone"]').selectOption('muted')
  assert.equal(await inspector.locator('[data-inspector="props-confirm"]').isDisabled(), true)
  assert.equal((await edits(page)).length, 0, 'reselecting current size/tone must not applyEdit')
  const before = await copyAttrs('all-row-kettle-copy')
  assert.equal(before.text, 'Rinse the camping kettle')
  assert.equal(before.size, 'md')
  assert.equal(before.tone, 'muted')
  assert.equal(before.weight, 'regular')
  const parentBefore = await cardAttrs('all-row-kettle')
  const atlasBefore = await cardAttrs('all-row-atlas')
  const markBefore = await markAttrs('all-row-kettle-mark')
  await capture(page, '01-1440-text-props-open.png')
  console.log('1. 1440 pick kettle copy: 属性, copy-input focus, size/tone current, 提修改 reachable, zero writes')

  // 2. 1440 keyboard-driven copy + size + tone live preview, then cancel -> zero writes & restored
  await inspector.locator('[data-inspector="copy-input"]').focus()
  await page.keyboard.press(SELECT_ALL_KEY)
  await page.keyboard.type('Pack the harbor kettle')
  await page.keyboard.press('Tab')
  assert.equal((await activeInfo()).inspector, 'text-size', 'Tab from copy-input must land on text-size')
  await inspector.locator('[data-inspector="text-size"]').selectOption('lg')
  assert.equal(await inspector.locator('[data-inspector="text-size"]').inputValue(), 'lg')
  await page.keyboard.press('Tab')
  assert.equal((await activeInfo()).inspector, 'text-tone', 'Tab from text-size must land on text-tone')
  await inspector.locator('[data-inspector="text-tone"]').selectOption('accent')
  assert.equal(await inspector.locator('[data-inspector="text-tone"]').inputValue(), 'accent')
  await waitLayout(page)
  const comboPreview = await copyAttrs('all-row-kettle-copy')
  assert.equal(comboPreview.text, 'Pack the harbor kettle')
  assert.equal(comboPreview.size, 'lg')
  assert.equal(comboPreview.tone, 'accent')
  assert.equal(comboPreview.weight, 'regular')
  assert.deepEqual(await cardAttrs('all-row-kettle'), parentBefore)
  assert.deepEqual(await cardAttrs('all-row-atlas'), atlasBefore)
  assert.deepEqual(await markAttrs('all-row-kettle-mark'), markBefore)
  const previewGeo = await copyGeometry()
  assert.equal(previewGeo.visible, true, `1440 preview copy must be on canvas ${JSON.stringify(previewGeo)}`)
  assert.equal(previewGeo.overlap, false, `1440 preview copy must not sit under inspector ${JSON.stringify(previewGeo)}`)
  assert.equal((await edits(page)).length, 0, 'keyboard combo preview must not applyEdit')
  await capture(page, '02-1440-text-preview-combo.png')

  await page.keyboard.press('Tab')
  assert.equal((await activeInfo()).inspector, 'props-cancel', 'Tab from text-tone must land on props-cancel')
  await page.keyboard.press('Enter')
  await waitLayout(page)
  assert.deepEqual(await copyAttrs('all-row-kettle-copy'), before)
  assert.equal(await inspector.locator('[data-inspector="copy-input"]').inputValue(), before.text)
  assert.equal(await inspector.locator('[data-inspector="text-size"]').inputValue(), 'md')
  assert.equal(await inspector.locator('[data-inspector="text-tone"]').inputValue(), 'muted')
  assert.equal((await edits(page)).length, 0, 'cancel must not applyEdit')
  await capture(page, '03-1440-text-cancel-restored.png')
  console.log('2. 1440 keyboard copy+size+tone preview then cancel; parent/atlas/Done unchanged; zero writes')

  // 3. 1440 edit copy+size+tone via keyboard/select and confirm -> single versioned applyEdit targeting only kettle copy
  await inspector.locator('[data-inspector="copy-input"]').focus()
  await page.keyboard.press(SELECT_ALL_KEY)
  await page.keyboard.type('Rinse the harbor kettle')
  await page.keyboard.press('Tab')
  assert.equal((await activeInfo()).inspector, 'text-size')
  await inspector.locator('[data-inspector="text-size"]').selectOption('lg')
  await page.keyboard.press('Tab')
  assert.equal((await activeInfo()).inspector, 'text-tone')
  await inspector.locator('[data-inspector="text-tone"]').selectOption('accent')
  await waitLayout(page)
  assert.equal((await copyAttrs('all-row-kettle-copy')).text, 'Rinse the harbor kettle')
  assert.equal((await copyAttrs('all-row-kettle-copy')).size, 'lg')
  assert.equal((await copyAttrs('all-row-kettle-copy')).tone, 'accent')
  assert.equal((await edits(page)).length, 0)

  const editsBeforeConfirm = (await edits(page)).length
  await inspector.locator('[data-inspector="props-confirm"]').click()
  await waitEdits(page, editsBeforeConfirm)
  const afterConfirm = await edits(page)
  assert.equal(afterConfirm.length, 1, 'explicit confirm must write once')
  assert.equal(afterConfirm[0]?.baseVersion, 1, 'confirm must pass baseVersion 1')
  const written = parseDesignDocument(afterConfirm[0]?.text ?? '')
  const writtenCopy = requireText(findNode(written, 'all-row-kettle-copy')?.node, 'written kettle copy')
  const originalCopy = requireText(findNode(originalDoc, 'all-row-kettle-copy')?.node, 'original kettle copy')
  assert.equal(writtenCopy.id, 'all-row-kettle-copy')
  assert.equal(writtenCopy.text, 'Rinse the harbor kettle')
  assert.equal(writtenCopy.size, 'lg')
  assert.equal(writtenCopy.tone, 'accent')
  assert.equal(writtenCopy.weight, originalCopy.weight)
  assert.deepEqual(await cardAttrs('all-row-kettle'), parentBefore)
  assert.deepEqual(findNode(written, 'all-row-kettle-mark')?.node, findNode(originalDoc, 'all-row-kettle-mark')?.node)
  assert.deepEqual(findNode(written, 'all-row-kettle-check')?.node, findNode(originalDoc, 'all-row-kettle-check')?.node)
  assert.deepEqual(findNode(written, 'all-row-atlas')?.node, findNode(originalDoc, 'all-row-atlas')?.node)
  assert.deepEqual(written.screens[1], originalDoc.screens[1])
  assert.deepEqual(written.screens[2], originalDoc.screens[2])
  // Selection remains on all-row-kettle-copy with updated display label
  assert.equal(
    await inspector.locator('[data-inspector="selection-name"]').innerText(),
    '文案 · Rinse the harbor kettle'
  )
  await capture(page, '04-1440-text-confirmed.png')
  console.log('3. 1440 confirm: one versioned write; only all-row-kettle-copy text/size/tone changed; parent/Done/atlas/selection kept')

  // 4. Simulated Save + Reopen via isolated host buttons
  const readyBeforeReopen = await readyCount(page)
  await page.locator('[data-host="save"]').click()
  await page.locator('[data-host="reopen"]').click()
  await page.waitForFunction(
    (prev) => window.evidence.filter((item) => item.type === 'ready').length > prev,
    readyBeforeReopen
  )
  await stage.locator('.artboard--v2[data-screen-id="screen-all"]').waitFor({ state: 'visible' })
  await waitLayout(page)
  const reopened = await copyAttrs('all-row-kettle-copy')
  assert.equal(reopened.text, 'Rinse the harbor kettle')
  assert.equal(reopened.size, 'lg')
  assert.equal(reopened.tone, 'accent')
  assert.equal(reopened.weight, 'regular')
  assert.equal((await edits(page)).length, 1, 'simulated save/reopen must not applyEdit again')
  await clickFilters('after save and reopen')
  console.log('4. Isolated host simulated save/reopen keeps confirmed copy/size/tone and filter jumps')

  // 5. Unsupported node (field) still defaults to 提修改
  await modePick.click()
  await kettleCheck.click()
  await inspector.waitFor({ state: 'visible' })
  assert.equal(await inspector.locator('[data-inspector-tab="request"]').getAttribute('aria-selected'), 'true')
  await inspector.locator('[data-inspector="request-intent"]').waitFor({ state: 'visible' })
  assert.equal((await activeInfo()).inspector, 'request-intent')
  console.log('5. field without new props still opens 提修改 with request-intent focus')

  // 6. Version conflict during live preview refused, safe resume restores saved appearance
  await kettleCopy.click()
  await inspector.locator('[data-inspector="text-group"]').waitFor({ state: 'visible' })
  await inspector.locator('[data-inspector="text-tone"]').selectOption('danger')
  await waitLayout(page)
  assert.equal((await copyAttrs('all-row-kettle-copy')).tone, 'danger')
  assert.equal((await edits(page)).length, 1)
  await page.locator('[data-host="external"]').click()
  await ui.locator('[data-role="banner-bar"]').waitFor({ state: 'visible' })
  assert.equal(await inspector.locator('[data-inspector="props-confirm"]').isDisabled(), true)
  await inspector.locator('[data-inspector="props-resume"]').click()
  await ui.locator('[data-role="banner-bar"]').waitFor({ state: 'hidden' })
  assert.equal((await copyAttrs('all-row-kettle-copy')).tone, 'accent')
  assert.equal((await copyAttrs('all-row-kettle-copy')).text, 'Rinse the harbor kettle')
  assert.equal((await edits(page)).length, 1, 'stale resume must not add writes')
  console.log('6. preview during stale version is refused; resume keeps saved text appearance')

  // 7. v2 card surface/border and v2 badge appearance regression checks
  await pathKettle.click()
  await inspector.locator('[data-inspector="card-group"]').waitFor({ state: 'visible' })
  assert.equal(await inspector.locator('[data-inspector-tab="props"]').getAttribute('aria-selected'), 'true')
  await inspector.locator('[data-inspector="card-surface"]').selectOption('accent-soft')
  await inspector.locator('[data-inspector="props-cancel"]').click()
  assert.deepEqual(await cardAttrs('all-row-kettle'), parentBefore)
  await kettleMark.click()
  await inspector.locator('[data-inspector="badge-group"]').waitFor({ state: 'visible' })
  assert.equal(await inspector.locator('[data-inspector-tab="props"]').getAttribute('aria-selected'), 'true')
  const badgeFocus = await activeInfo()
  assert.notEqual(badgeFocus.tag, 'BODY', `badge focus ${JSON.stringify(badgeFocus)}`)
  assert.equal(badgeFocus.inspector, 'badge-tone', `badge focus ${JSON.stringify(badgeFocus)}`)
  await inspector.locator('[data-inspector="badge-tone"]').selectOption('success')
  await inspector.locator('[data-inspector="props-cancel"]').click()
  assert.deepEqual(await markAttrs('all-row-kettle-mark'), markBefore)
  assert.equal((await edits(page)).length, 1, 'card/badge cancel must not add writes')
  console.log('7. v2 card and v2 badge 属性 stay intact; cancel zero extra writes')

  // 8. Narrow 520px via isolated host width toggle: keyboard edit, preview visible & non-overlapping, cancel/exit restore + filters
  await page.locator('[data-width="520"]').click()
  await waitLayout(page)
  assert.equal(await liveFrame(page).evaluate(() => window.innerWidth), 520)
  await modePreview.click()
  await modePick.click()
  await kettleCopy.click()
  await inspector.waitFor({ state: 'visible' })
  assert.equal(await inspector.locator('[data-inspector-tab="props"]').getAttribute('aria-selected'), 'true')
  await inspector.locator('[data-inspector="text-group"]').waitFor({ state: 'visible' })
  const narrow520Focus = await activeInfo()
  assert.notEqual(narrow520Focus.tag, 'BODY', `520 text focus ${JSON.stringify(narrow520Focus)}`)
  assert.equal(narrow520Focus.inspector, 'copy-input', `520 text focus ${JSON.stringify(narrow520Focus)}`)
  await page.keyboard.press('Tab')
  assert.equal((await activeInfo()).inspector, 'text-size')
  await inspector.locator('[data-inspector="text-size"]').selectOption('xs')
  assert.equal(await inspector.locator('[data-inspector="text-size"]').inputValue(), 'xs')
  await page.keyboard.press('Tab')
  assert.equal((await activeInfo()).inspector, 'text-tone')
  await inspector.locator('[data-inspector="text-tone"]').selectOption('subtle')
  assert.equal(await inspector.locator('[data-inspector="text-tone"]').inputValue(), 'subtle')
  await waitLayout(page)
  assert.equal((await copyAttrs('all-row-kettle-copy')).size, 'xs')
  assert.equal((await copyAttrs('all-row-kettle-copy')).tone, 'subtle')
  const narrow520Geo = await copyGeometry()
  assert.equal(narrow520Geo.visible, true, `520 preview copy must be on canvas ${JSON.stringify(narrow520Geo)}`)
  assert.equal(narrow520Geo.overlap, false, `520 preview copy must not sit under inspector ${JSON.stringify(narrow520Geo)}`)
  assert.equal((await edits(page)).length, 1)
  await capture(page, '05-520-text-preview.png')
  await inspector.locator('[data-inspector="props-cancel"]').click()
  await waitLayout(page)
  assert.equal((await copyAttrs('all-row-kettle-copy')).size, 'lg')
  assert.equal((await copyAttrs('all-row-kettle-copy')).tone, 'accent')
  assert.equal((await edits(page)).length, 1, '520 cancel must not add writes')
  await inspector.locator('[data-inspector="text-size"]').selectOption('sm')
  await waitLayout(page)
  await modePreview.click()
  await inspector.waitFor({ state: 'hidden' })
  await waitLayout(page)
  assert.equal((await copyAttrs('all-row-kettle-copy')).size, 'lg')
  assert.equal((await copyAttrs('all-row-kettle-copy')).tone, 'accent')
  assert.equal((await edits(page)).length, 1, '520 exit preview must not add writes')
  await clickFilters('520 after exit')
  await capture(page, '06-520-text-exit.png')
  console.log('8. 520 copy 属性 keyboard preview visible without covering text; cancel/exit restore and keep filters')

  // 9. Narrow 680px via isolated host width toggle
  await page.locator('[data-width="680"]').click()
  await waitLayout(page)
  assert.equal(await liveFrame(page).evaluate(() => window.innerWidth), 680)
  await modePick.click()
  await kettleCopy.click()
  await inspector.waitFor({ state: 'visible' })
  assert.equal(await inspector.locator('[data-inspector-tab="props"]').getAttribute('aria-selected'), 'true')
  await inspector.locator('[data-inspector="text-group"]').waitFor({ state: 'visible' })
  assert.equal((await activeInfo()).inspector, 'copy-input')
  await inspector.locator('[data-inspector="text-size"]').selectOption('xs')
  await inspector.locator('[data-inspector="text-tone"]').selectOption('subtle')
  await waitLayout(page)
  const narrow680Geo = await copyGeometry()
  assert.equal(narrow680Geo.visible, true, `680 preview copy must be on canvas ${JSON.stringify(narrow680Geo)}`)
  assert.equal(narrow680Geo.overlap, false, `680 preview copy must not sit under inspector ${JSON.stringify(narrow680Geo)}`)
  assert.equal((await edits(page)).length, 1)
  await capture(page, '07-680-text-preview.png')
  await modePreview.click()
  await inspector.waitFor({ state: 'hidden' })
  await waitLayout(page)
  assert.equal((await copyAttrs('all-row-kettle-copy')).size, 'lg')
  assert.equal((await copyAttrs('all-row-kettle-copy')).tone, 'accent')
  assert.equal((await edits(page)).length, 1, '680 exit preview must not add writes')
  console.log('9. 680 copy 属性 preview visible without covering text; exit preview restores, zero extra writes')

  // 10. Legacy v1 heading/button regression at wide 1440px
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
  assert.equal(await inspector.locator('[data-inspector="text-group"]').isVisible(), false)
  const v1Heading = await activeInfo()
  assert.equal(v1Heading.inspector, 'copy-input', `v1 heading focus ${JSON.stringify(v1Heading)}`)
  await capture(page, '08-1440-v1-heading-props.png')
  await modePreview.click()
  await stage.getByRole('button', { name: '打开 Alpha', exact: true }).click()
  await stage.getByRole('heading', { name: '项目 Alpha' }).waitFor()
  assert.equal((await edits(page)).length, 1)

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
