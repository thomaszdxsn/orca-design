// Isolated Chromium check for compact horizontal task rows: keeps
// switch + copy + Done badge in-row at 520px. Uses the default isolated host
// (real editor/main.ts, 127.0.0.1, sandbox="allow-scripts"). Offline review.html
// is a separate zero-script export. Does not start Orca or touch user browsers.
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { execFile } from 'node:child_process'
import { copyFile, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { promisify } from 'node:util'
import type { Browser, BrowserType, Page } from 'playwright'
import {
  findNodeInScreen,
  isV2Document,
  isV2Screen,
  parseDesignDocument,
  serializeDesignDocument
} from '../editor/document'
import { buildDesignExport } from '../editor/export'
import {
  startIsolatedPreview,
  TODOMVC_SHA256,
  sha256Text,
  type IsolatedPreviewServer
} from '../preview/isolated-host'

const execFileAsync = promisify(execFile)
const EXPORT_SCRIPT = fileURLToPath(new URL('./export-design.ts', import.meta.url))
const ROW_IDS = [
  'all-row-oat-milk',
  'all-row-north-pier',
  'all-row-kettle',
  'all-row-market-stall',
  'all-row-atlas'
] as const

type RowGeo = {
  id: string
  height: number
  overflowX: number
  overflow: string
  toggleBottom: number
  toggleRight: number
  textLeft: number
  textOverflow: string
  badgeTop: number | null
  badgeLeft: number | null
  extraCount: number
  extraVisible: number
}

const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT_MODULE ?? 'playwright') as {
  chromium: BrowserType
}

const screenshotDir = process.env.SCREENSHOT_DIR
if (screenshotDir) {
  await mkdir(screenshotDir, { recursive: true })
}

const repoRoot = join(import.meta.dir, '..')
const tmp = await mkdtemp(join(tmpdir(), 'odesign-narrow-task-row-'))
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

function assertDoneBesideSwitch(geo: RowGeo, label: string) {
  assert.ok(geo.badgeTop !== null && geo.badgeLeft !== null, `${label}: missing Done badge`)
  assert.ok(
    geo.badgeTop + 1 < geo.toggleBottom,
    `${label}: Done must not drop below the switch (badgeTop=${geo.badgeTop} toggleBottom=${geo.toggleBottom})`
  )
  assert.ok(
    geo.badgeLeft > geo.toggleRight - 1,
    `${label}: Done must stay to the right of the switch (badgeLeft=${geo.badgeLeft} toggleRight=${geo.toggleRight})`
  )
}

function assertNoWideOverflow(geo: RowGeo, label: string) {
  assert.ok(geo.overflowX <= 1, `${label}: row overflowX=${geo.overflowX}`)
  assert.notEqual(geo.overflow, 'hidden', `${label}: must not clip the row with overflow:hidden`)
  assert.notEqual(geo.textOverflow, 'hidden', `${label}: must not clip task copy`)
}

async function measureRows(page: Page, ids: readonly string[]): Promise<RowGeo[]> {
  return page.evaluate((rowIds) => {
    return rowIds.map((id) => {
      const row = document.querySelector(`[data-element-id="${id}"]`) as HTMLElement | null
      if (!row) throw new Error(`missing row ${id}`)
      const toggle = row.querySelector('.od-field--toggle') as HTMLElement | null
      const text = row.querySelector('.od-text') as HTMLElement | null
      const badge = row.querySelector('.od-badge') as HTMLElement | null
      const extras = [...row.querySelectorAll('[data-element-id^="synth-extra-"]')] as HTMLElement[]
      if (!toggle || !text) throw new Error(`missing toggle/text in ${id}`)
      const toggleBox = toggle.getBoundingClientRect()
      const badgeBox = badge?.getBoundingClientRect() ?? null
      return {
        id,
        height: row.getBoundingClientRect().height,
        overflowX: row.scrollWidth - row.clientWidth,
        overflow: getComputedStyle(row).overflow,
        toggleBottom: toggleBox.bottom,
        toggleRight: toggleBox.right,
        textLeft: text.getBoundingClientRect().left,
        textOverflow: getComputedStyle(text).overflow,
        badgeTop: badgeBox?.top ?? null,
        badgeLeft: badgeBox?.left ?? null,
        extraCount: extras.length,
        extraVisible: extras.filter((el) => {
          const box = el.getBoundingClientRect()
          return box.width > 1 && box.height > 1
        }).length
      }
    })
  }, ids)
}

function assertHarborRows(rows: RowGeo[], label: string) {
  const byId = Object.fromEntries(rows.map((row) => [row.id, row]))
  const oat = byId['all-row-oat-milk']
  const kettle = byId['all-row-kettle']
  const atlas = byId['all-row-atlas']
  const north = byId['all-row-north-pier']
  const stall = byId['all-row-market-stall']
  assert.ok(oat && kettle && atlas && north && stall, `${label}: missing task rows`)
  for (const row of rows) assertNoWideOverflow(row, `${label} ${row.id}`)
  assertDoneBesideSwitch(kettle, `${label} kettle`)
  assertDoneBesideSwitch(atlas, `${label} atlas`)
  assert.ok(
    kettle.height - oat.height <= 20,
    `${label}: kettle height ${kettle.height} exceeds oat ${oat.height} by >20px`
  )
  assert.ok(
    atlas.height - stall.height <= 20,
    `${label}: atlas height ${atlas.height} exceeds stall ${stall.height} by >20px`
  )
  assert.ok(north.textLeft > north.toggleRight - 1, `${label}: north-pier copy must stay beside the switch`)
}

try {
  preview = await startIsolatedPreview({ repoRoot, hostname: '127.0.0.1', port: 0 })
  assert.equal(preview.fixtureSha256, TODOMVC_SHA256)
  assert.equal(sha256Text(preview.originalText), TODOMVC_SHA256)

  browser = await chromium.launch({
    executablePath: process.env.CHROMIUM_EXECUTABLE,
    headless: true
  })
  const page = await browser.newPage({ viewport: { width: 520, height: 820 }, deviceScaleFactor: 2 })
  page.setDefaultTimeout(8000)
  const pageErrors: string[] = []
  page.on('pageerror', (error: Error) => pageErrors.push(error.message))

  await page.goto(preview.url)
  assert.equal(page.url().startsWith('http://127.0.0.1:'), true)
  const ui = page.frameLocator('[data-role="preview-frame"]')
  const stage = ui.locator('[data-role="stage"]')
  await stage.locator('.artboard--v2[data-screen-id="screen-all"]').waitFor({ state: 'visible' })
  assert.equal(await page.frames()[1].evaluate(() => self.origin), 'null')

  async function rowsFromEditor(): Promise<RowGeo[]> {
    return page.frames()[1].evaluate((rowIds) => {
      return rowIds.map((id) => {
        const row = document.querySelector(`[data-element-id="${id}"]`) as HTMLElement | null
        if (!row) throw new Error(`missing row ${id}`)
        const toggle = row.querySelector('.od-field--toggle') as HTMLElement | null
        const text = row.querySelector('.od-text') as HTMLElement | null
        const badge = row.querySelector('.od-badge') as HTMLElement | null
        if (!toggle || !text) throw new Error(`missing toggle/text in ${id}`)
        const toggleBox = toggle.getBoundingClientRect()
        const badgeBox = badge?.getBoundingClientRect() ?? null
        return {
          id,
          height: row.getBoundingClientRect().height,
          overflowX: row.scrollWidth - row.clientWidth,
          overflow: getComputedStyle(row).overflow,
          toggleBottom: toggleBox.bottom,
          toggleRight: toggleBox.right,
          textLeft: text.getBoundingClientRect().left,
          textOverflow: getComputedStyle(text).overflow,
          badgeTop: badgeBox?.top ?? null,
          badgeLeft: badgeBox?.left ?? null,
          extraCount: 0,
          extraVisible: 0
        }
      })
    }, ROW_IDS)
  }

  const editor520 = await rowsFromEditor()
  assertHarborRows(editor520, '422 520×820')
  await capture(page, '01-422-520-all.png')
  console.log('1. 520×820: kettle/atlas Done stays beside switch; compact rows do not overflow')

  await ui.locator('[data-role="mode-pick"]').click()
  await stage.locator('[data-element-id="all-row-kettle-copy"]').click()
  await ui.locator('[data-role="inspector"]').waitFor({ state: 'visible' })
  await ui.locator('[data-role="mode-preview"]').click()
  await stage.locator('[data-element-id="all-filter-active"]').click()
  await stage.locator('.artboard--v2[data-screen-id="screen-active"]').waitFor({ state: 'visible' })
  await stage.locator('[data-element-id="active-filter-all"]').click()
  await stage.locator('.artboard--v2[data-screen-id="screen-all"]').waitFor({ state: 'visible' })
  console.log('2. 520 pick then filter click works')

  await page.setViewportSize({ width: 680, height: 860 })
  await waitLayout(page)
  assertHarborRows(await rowsFromEditor(), '422 680×860')
  await page.setViewportSize({ width: 1440, height: 900 })
  await waitLayout(page)
  assertHarborRows(await rowsFromEditor(), '422 1440×900')
  console.log('3. 680/1440 layout intact')

  const cliOut = join(tmp, 'cli-out')
  await copyFile(preview.fixturePath, join(tmp, 'todomvc-harbor.odesign'))
  await execFileAsync('bun', [EXPORT_SCRIPT, join(tmp, 'todomvc-harbor.odesign'), cliOut])
  const shared = await buildDesignExport(Buffer.from(preview.originalText))
  const cliHtml = await readFile(join(cliOut, 'review.html'), 'utf8')
  assert.equal(cliHtml, shared.html)
  assert.equal(/<script[\s>/]/i.test(cliHtml), false)
  const htmlUrl = pathToFileURL(join(cliOut, 'review.html')).href

  const review = await browser.newPage({ viewport: { width: 520, height: 820 }, deviceScaleFactor: 2 })
  await review.goto(htmlUrl, { waitUntil: 'domcontentloaded' })
  await review.locator('#screen-all').waitFor({ state: 'visible' })
  const review520 = await measureRows(review, ROW_IDS)
  assertHarborRows(review520, 'review 520×820')
  const kettleDelta = Math.abs(
    review520.find((row) => row.id === 'all-row-kettle')!.height -
      editor520.find((row) => row.id === 'all-row-kettle')!.height
  )
  assert.ok(kettleDelta <= 8, `422/review kettle height mismatch ${kettleDelta}`)
  await review.locator('[data-element-id="all-filter-completed"]').click()
  await review.locator('#screen-completed').waitFor({ state: 'visible' })
  await review.locator('[data-element-id="completed-filter-all"]').click()
  await review.locator('#screen-all').waitFor({ state: 'visible' })
  await capture(review, '02-review-520-all.png')
  await review.close()
  console.log('4. offline review.html 520×820 matches isolated-host compact-row layout; filter nav works')

  const parsed = parseDesignDocument(preview.originalText)
  assert.equal(isV2Document(parsed), true)
  const allScreen = parsed.screens.find((screen) => screen.id === 'screen-all')
  assert.ok(allScreen && isV2Screen(allScreen), 'screen-all missing')
  const longCopy = findNodeInScreen(allScreen, 'all-row-north-pier-copy')
  assert.ok(longCopy && longCopy.node.kind === 'text')
  longCopy.node.text =
    'Email North Pier about the berth invoice and also confirm the spare-parts crate, weekend weather window, and the extra-long harbor-side delivery note'
  const kettleNode = findNodeInScreen(allScreen, 'all-row-kettle')
  assert.ok(kettleNode && kettleNode.node.kind === 'card')
  kettleNode.node.children.push(
    { id: 'synth-extra-1', kind: 'button', text: 'Snooze', variant: 'outline', size: 'sm' },
    { id: 'synth-extra-2', kind: 'button', text: 'Defer', variant: 'ghost', size: 'sm' }
  )
  const mutatedPath = join(tmp, 'todomvc-harbor-counterexample.odesign')
  await writeFile(mutatedPath, serializeDesignDocument(parsed))
  const counterOut = join(tmp, 'counter-out')
  await execFileAsync('bun', [EXPORT_SCRIPT, mutatedPath, counterOut])
  const counterPage = await browser.newPage({ viewport: { width: 520, height: 820 }, deviceScaleFactor: 2 })
  await counterPage.goto(pathToFileURL(join(counterOut, 'review.html')).href, { waitUntil: 'domcontentloaded' })
  await counterPage.locator('#screen-all').waitFor({ state: 'visible' })
  const counterRows = await measureRows(counterPage, ['all-row-north-pier', 'all-row-kettle', 'all-row-oat-milk'])
  const counterById = Object.fromEntries(counterRows.map((row) => [row.id, row]))
  assertNoWideOverflow(counterById['all-row-north-pier']!, 'counter long copy')
  assertNoWideOverflow(counterById['all-row-kettle']!, 'counter extra controls')
  assert.ok(
    counterById['all-row-north-pier']!.textLeft > counterById['all-row-north-pier']!.toggleRight - 1,
    'long copy must remain beside the switch while wrapping'
  )
  assert.ok(
    counterById['all-row-north-pier']!.height > counterById['all-row-oat-milk']!.height + 8,
    'long copy should wrap to extra lines'
  )
  assert.equal(counterById['all-row-kettle']!.extraCount, 2)
  assert.equal(counterById['all-row-kettle']!.extraVisible, 2)
  const footer = await counterPage.locator('[data-element-id="all-footer"]').evaluate((el) => {
    const node = el as HTMLElement
    return { wrap: getComputedStyle(node).flexWrap, overflowX: node.scrollWidth - node.clientWidth }
  })
  assert.equal(footer.wrap, 'wrap')
  assert.ok(footer.overflowX <= 1, `footer overflowX=${footer.overflowX}`)
  await counterPage.close()
  console.log('5. counterexample: long copy wraps in-column; extra controls stay visible; footer still wraps')

  assert.deepEqual(pageErrors, [])
  assert.equal(sha256Text(await Bun.file(preview.fixturePath).text()), TODOMVC_SHA256)
  console.log(`Narrow task row checks passed in Chromium ${browser.version()}; source SHA unchanged`)
} finally {
  await browser?.close()
  preview?.stop()
  await rm(tmp, { recursive: true, force: true })
}
