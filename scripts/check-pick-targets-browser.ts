// Isolated Chromium regression for pick-mode pointer targets and single-target hover.
// Uses the default isolated host (real editor/main.ts, 127.0.0.1, sandbox="allow-scripts")
// with the repo's examples/todomvc-harbor.odesign fixture. Does not start Orca desktop.
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import type { Browser, BrowserType, Page } from 'playwright'
import { parseChangeRequestBytes } from '../editor/change-request'
import {
  startIsolatedPreview,
  TODOMVC_SHA256,
  sha256Text,
  type IsolatedPreviewServer
} from '../preview/isolated-host'

type Evidence = {
  type: string
  data?: string
}

declare global {
  interface Window {
    evidence: Evidence[]
  }
}

type RectBox = {
  left: number
  right: number
  top: number
  bottom: number
  width: number
  height: number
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
    requestAnimationFrame(() => requestAnimationFrame(() => requestAnimationFrame(() => resolve())))
    return promise
  })
}

async function getFrameOffset(page: Page): Promise<{ x: number; y: number }> {
  const box = await page.locator('[data-role="preview-frame"]').boundingBox()
  assert.ok(box, 'preview iframe bounding box missing')
  return { x: box.x, y: box.y }
}

async function dashedStageIds(page: Page): Promise<string[]> {
  return page.frames()[1].evaluate(() =>
    [...document.querySelectorAll('[data-role="stage"] [data-element-id]')]
      .filter((el) => getComputedStyle(el).outlineStyle === 'dashed')
      .map((el) => el.getAttribute('data-element-id') ?? '')
  )
}

async function selectedStageIds(page: Page): Promise<string[]> {
  return page.frames()[1].evaluate(() =>
    [...document.querySelectorAll('[data-role="stage"] .is-selected')].map(
      (el) => el.getAttribute('data-element-id') ?? ''
    )
  )
}

async function measureTextLines(page: Page, elementId: string): Promise<{ box: RectBox; lines: RectBox[] }> {
  return page.frames()[1].evaluate((id) => {
    const el = document.querySelector(`[data-element-id="${id}"]`) as HTMLElement | null
    if (!el) throw new Error(`missing text element ${id}`)
    const textHost = el.firstElementChild ?? el
    const range = document.createRange()
    range.selectNodeContents(textHost)
    const lines = [...range.getClientRects()]
      .filter((r) => r.width > 0 && r.height > 0)
      .map((r) => ({ left: r.left, right: r.right, top: r.top, bottom: r.bottom, width: r.width, height: r.height }))
    const b = el.getBoundingClientRect()
    return {
      box: { left: b.left, right: b.right, top: b.top, bottom: b.bottom, width: b.width, height: b.height },
      lines
    }
  }, elementId)
}

async function measureNodeBox(page: Page, elementId: string): Promise<RectBox> {
  return page.frames()[1].evaluate((id) => {
    const el = document.querySelector(`[data-element-id="${id}"]`) as HTMLElement | null
    if (!el) throw new Error(`missing element ${id}`)
    const b = el.getBoundingClientRect()
    return { left: b.left, right: b.right, top: b.top, bottom: b.bottom, width: b.width, height: b.height }
  }, elementId)
}

try {
  preview = await startIsolatedPreview({ repoRoot, hostname: '127.0.0.1', port: 0 })
  assert.equal(preview.fixtureSha256, TODOMVC_SHA256)
  assert.equal(sha256Text(preview.originalText), TODOMVC_SHA256)

  browser = await chromium.launch({
    executablePath: process.env.CHROMIUM_EXECUTABLE,
    headless: true
  })
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 }, deviceScaleFactor: 2 })
  page.setDefaultTimeout(8000)
  const pageErrors: string[] = []
  page.on('pageerror', (error: Error) => pageErrors.push(error.message))

  await page.goto(preview.url)
  const ui = page.frameLocator('[data-role="preview-frame"]')
  const stage = ui.locator('[data-role="stage"]')
  const inspector = ui.locator('[data-role="inspector"]')
  const modePick = ui.locator('[data-role="mode-pick"]')
  const modePreview = ui.locator('[data-role="mode-preview"]')

  const editsCount = () => page.evaluate(() => window.evidence.filter((item) => item.type === 'edit').length)
  const saveAsList = () => page.evaluate(() => window.evidence.filter((item) => item.type === 'save-as'))

  await stage.locator('.artboard--v2[data-screen-id="screen-all"]').waitFor({ state: 'visible' })
  // Navigate to Completed via preview filter click
  await stage.locator('[data-element-id="all-filter-completed"]').click()
  await stage.locator('.artboard--v2[data-screen-id="screen-completed"]').waitFor({ state: 'visible' })
  await modePick.click()
  await waitLayout(page)

  // 1. 1280x800 Completed/kettle: hover & click row blank space -> directly hits completed-row-kettle
  {
    const frameOffset = await getFrameOffset(page)
    const rowBox = await measureNodeBox(page, 'completed-row-kettle')
    const copyGeo = await measureTextLines(page, 'completed-row-kettle-copy')
    const markBox = await measureNodeBox(page, 'completed-row-kettle-mark')
    assert.equal(copyGeo.lines.length, 1, '1280 Completed kettle copy should be single line')
    assert.ok(markBox.left - copyGeo.lines[0]!.right > 40, 'expected ample row blank space between copy and Done')

    const blankX = frameOffset.x + (copyGeo.lines[0]!.right + markBox.left) / 2
    const blankY = frameOffset.y + (rowBox.top + rowBox.bottom) / 2
    await page.mouse.move(blankX, blankY)
    await waitLayout(page)
    assert.deepEqual(
      await dashedStageIds(page),
      ['completed-row-kettle'],
      'hovering row blank space must dash ONLY completed-row-kettle (no copy, ancestors, or bottom line)'
    )
    await capture(page, '01-1280-after-hover-blank.png')

    await page.mouse.click(blankX, blankY)
    await inspector.waitFor({ state: 'visible' })
    await waitLayout(page)
    assert.deepEqual(await selectedStageIds(page), ['completed-row-kettle'])
    assert.equal(await inspector.locator('[data-inspector="selection-name"]').innerText(), '卡片 · 任务行 · Rinse the camping kettle')
    assert.equal(await inspector.locator('[data-inspector="card-group"]').isVisible(), true)
    assert.deepEqual(await dashedStageIds(page), [], 'redraw after click must clear hover outline')
    const selectedOutline = await page.frames()[1].evaluate(() => {
      const el = document.querySelector('[data-element-id="completed-row-kettle"]') as HTMLElement
      return getComputedStyle(el).outlineStyle
    })
    assert.equal(selectedOutline, 'solid', 'explicit selection solid ring must remain')
    await capture(page, '02-1280-after-click-blank.png')
    console.log('1. 1280×800 Completed kettle row blank hover/click directly selects completed-row-kettle with single dashed outline')
  }

  // 2. 1280x800 Completed/kettle: hover & click actual text -> hits completed-row-kettle-copy (directly editable)
  {
    const frameOffset = await getFrameOffset(page)
    const copyGeo = await measureTextLines(page, 'completed-row-kettle-copy')
    const textX = frameOffset.x + (copyGeo.lines[0]!.left + copyGeo.lines[0]!.right) / 2
    const textY = frameOffset.y + (copyGeo.lines[0]!.top + copyGeo.lines[0]!.bottom) / 2
    await page.mouse.move(textX, textY)
    await waitLayout(page)
    assert.deepEqual(
      await dashedStageIds(page),
      ['completed-row-kettle-copy'],
      'hovering text glyphs must dash ONLY completed-row-kettle-copy'
    )
    assert.deepEqual(await selectedStageIds(page), ['completed-row-kettle'], 'hover must not drop existing selection')
    await capture(page, '03-1280-after-hover-text.png')

    await page.mouse.click(textX, textY)
    await waitLayout(page)
    assert.deepEqual(await selectedStageIds(page), ['completed-row-kettle-copy'])
    assert.equal(await inspector.locator('[data-inspector="selection-name"]').innerText(), '文案 · Rinse the camping kettle')
    assert.equal(await inspector.locator('[data-inspector="copy-input"]').isVisible(), true)
    assert.equal(
      await page.frames()[1].evaluate(() => (document.activeElement as HTMLElement | null)?.getAttribute('data-inspector')),
      'copy-input',
      'explicit text click must focus copy-input for direct editing'
    )
    await capture(page, '04-1280-after-click-text.png')
    console.log('2. 1280×800 Completed kettle text hover/click selects completed-row-kettle-copy and focuses copy-input')
  }

  // 3. 1280x800 Completed/kettle: hover & click Done badge and Completed toggle
  {
    const frameOffset = await getFrameOffset(page)
    const markBox = await measureNodeBox(page, 'completed-row-kettle-mark')
    const markX = frameOffset.x + (markBox.left + markBox.right) / 2
    const markY = frameOffset.y + (markBox.top + markBox.bottom) / 2
    await page.mouse.move(markX, markY)
    await waitLayout(page)
    assert.deepEqual(await dashedStageIds(page), ['completed-row-kettle-mark'])
    await capture(page, '05-1280-after-hover-done.png')
    await page.mouse.click(markX, markY)
    await waitLayout(page)
    assert.deepEqual(await selectedStageIds(page), ['completed-row-kettle-mark'])
    assert.equal(await inspector.locator('[data-inspector="badge-group"]').isVisible(), true)

    const checkBox = await measureNodeBox(page, 'completed-row-kettle-check')
    const checkX = frameOffset.x + (checkBox.left + checkBox.right) / 2
    const checkY = frameOffset.y + (checkBox.top + checkBox.bottom) / 2
    await page.mouse.move(checkX, checkY)
    await waitLayout(page)
    assert.deepEqual(await dashedStageIds(page), ['completed-row-kettle-check'])
    await page.mouse.click(checkX, checkY)
    await waitLayout(page)
    assert.deepEqual(await selectedStageIds(page), ['completed-row-kettle-check'])
    assert.equal(await inspector.locator('[data-inspector="request-intent"]').isVisible(), true)
    console.log('3. 1280×800 Done badge and Completed toggle hover/click directly select their own IDs')
  }

  // 4. Pointer leave clears hover; canvas outside containers creates no hover & no fake anchor; change-request anchors row ID; Esc preview cancel zero writes
  {
    const frameOffset = await getFrameOffset(page)
    const rowBox = await measureNodeBox(page, 'completed-row-kettle')
    const copyGeo = await measureTextLines(page, 'completed-row-kettle-copy')
    const markBox = await measureNodeBox(page, 'completed-row-kettle-mark')
    const blankX = frameOffset.x + (copyGeo.lines[0]!.right + markBox.left) / 2
    const blankY = frameOffset.y + (rowBox.top + rowBox.bottom) / 2
    await page.mouse.move(blankX, blankY)
    await waitLayout(page)
    assert.deepEqual(await dashedStageIds(page), ['completed-row-kettle'])

    // Leave stage onto toolbar
    await page.mouse.move(frameOffset.x + 16, frameOffset.y + 16)
    await waitLayout(page)
    assert.deepEqual(await dashedStageIds(page), [], 'leaving stage must clear hover outline')
    assert.deepEqual(await selectedStageIds(page), ['completed-row-kettle-check'], 'leaving stage must preserve selection')

    // Re-select kettle row via blank space, preview density change then Esc cancel (zero writes), and verify change request anchor
    await page.mouse.click(blankX, blankY)
    await waitLayout(page)
    assert.deepEqual(await selectedStageIds(page), ['completed-row-kettle'])
    await inspector.locator('[data-card-density="spacious"]').click()
    await waitLayout(page)
    assert.equal(await editsCount(), 0)
    await page.keyboard.press('Escape')
    await waitLayout(page)
    assert.equal(
      await page.frames()[1].evaluate(() =>
        (document.querySelector('[data-element-id="completed-row-kettle"]') as HTMLElement).getAttribute('data-density')
      ),
      'compact',
      'Esc must cancel preview without writing'
    )
    assert.equal(await editsCount(), 0)

    // Save change request anchored to completed-row-kettle
    await inspector.locator('[data-inspector-tab="request"]').click()
    await inspector.locator('[data-inspector="request-intent"]').fill('简化 kettle 完成状态展示')
    const beforeSaves = (await saveAsList()).length
    await inspector.locator('[data-inspector="request-save"]').click()
    await page.waitForFunction(
      (count) => window.evidence.filter((item) => item.type === 'save-as').length > count,
      beforeSaves
    )
    const latestSave = (await saveAsList()).at(-1)
    assert.ok(latestSave?.data, 'change request payload missing')
    const parsedReq = parseChangeRequestBytes(Buffer.from(latestSave.data))
    assert.equal(parsedReq.targetScreenId, 'screen-completed')
    assert.equal(parsedReq.targetElementId, 'completed-row-kettle')
    assert.equal(parsedReq.targetKind, 'card')

    // Clear selection via Esc, then hover/click outside containers (both below completed-root inside artboard and on stage margin)
    await page.keyboard.press('Escape')
    await inspector.waitFor({ state: 'hidden' })
    const emptyPoints = await page.frames()[1].evaluate(() => {
      const stageEl = document.querySelector('[data-role="stage"]') as HTMLElement
      const artboard = document.querySelector('.artboard--v2') as HTMLElement
      const rootNode = document.querySelector('[data-element-id="completed-root"]') as HTMLElement
      const s = stageEl.getBoundingClientRect()
      const a = artboard.getBoundingClientRect()
      const r = rootNode.getBoundingClientRect()
      return {
        stageMargin: { x: s.left + 8, y: s.top + 8 },
        artboardBelowRoot: a.bottom - r.bottom > 10 ? { x: (a.left + a.right) / 2, y: (r.bottom + a.bottom) / 2 } : null
      }
    })
    assert.ok(emptyPoints.artboardBelowRoot, 'expected canvas area below completed-root inside artboard')
    const emptyOffset = await getFrameOffset(page)
    for (const pt of [emptyPoints.stageMargin, emptyPoints.artboardBelowRoot]) {
      await page.mouse.move(emptyOffset.x + pt.x, emptyOffset.y + pt.y)
      await waitLayout(page)
      assert.deepEqual(await dashedStageIds(page), [], 'hover outside containers must not dash any node')
      await page.mouse.click(emptyOffset.x + pt.x, emptyOffset.y + pt.y)
      await waitLayout(page)
      assert.deepEqual(await selectedStageIds(page), [], 'click outside containers must not invent fake anchor')
      assert.equal(await inspector.isVisible(), false)
    }
    console.log('4. leave clears hover; outside-container click never invents anchor; Esc cancel zero writes; change-request anchors completed-row-kettle')
  }

  // 5. Narrow 520 split: wrapped copy (all-row-north-pier-copy & all-row-kettle-copy) distinguishes real text lines vs trailing line blank
  {
    await modePreview.click()
    await stage.locator('[data-element-id="completed-filter-all"]').click()
    await stage.locator('.artboard--v2[data-screen-id="screen-all"]').waitFor({ state: 'visible' })
    await page.locator('[data-width="520"]').click()
    await waitLayout(page)
    assert.equal(await page.frames()[1].evaluate(() => window.innerWidth), 520)

    // Measure wrapped lines in preview mode first to prove pick mode keeps visual wrapping identical
    const previewNorthLines = await measureTextLines(page, 'all-row-north-pier-copy')
    const previewKettleLines = await measureTextLines(page, 'all-row-kettle-copy')
    assert.ok(previewNorthLines.lines.length >= 2, '520 north-pier copy must wrap onto >= 2 lines')
    assert.ok(previewKettleLines.lines.length >= 2, '520 kettle copy must wrap onto >= 2 lines')

    await modePick.click()
    await waitLayout(page)
    const pickNorthLines = await measureTextLines(page, 'all-row-north-pier-copy')
    const pickKettleLines = await measureTextLines(page, 'all-row-kettle-copy')
    assert.equal(pickNorthLines.lines.length, previewNorthLines.lines.length, 'pick mode must keep north-pier wrapping line count identical')
    assert.equal(pickKettleLines.lines.length, previewKettleLines.lines.length, 'pick mode must keep kettle wrapping line count identical')
    assert.ok(
      Math.abs(pickNorthLines.box.height - previewNorthLines.box.height) <= 1,
      'pick mode must keep wrapped copy height identical'
    )

    const frameOffset = await getFrameOffset(page)
    const northLine1 = pickNorthLines.lines[0]!
    const northLine2 = pickNorthLines.lines[1]!
    const northRowBox = await measureNodeBox(page, 'all-row-north-pier')

    // Hover & click Line 1 text
    const l1X = frameOffset.x + (northLine1.left + northLine1.right) / 2
    const l1Y = frameOffset.y + (northLine1.top + northLine1.bottom) / 2
    await page.mouse.move(l1X, l1Y)
    await waitLayout(page)
    assert.deepEqual(await dashedStageIds(page), ['all-row-north-pier-copy'])
    await page.mouse.click(l1X, l1Y)
    await waitLayout(page)
    assert.deepEqual(await selectedStageIds(page), ['all-row-north-pier-copy'])

    // Re-measure after bottom-sheet inspector opens and revealPickedInStage settles
    const afterL1Lines = await measureTextLines(page, 'all-row-north-pier-copy')
    const afterL1Line2 = afterL1Lines.lines[1]!
    const afterL1Offset = await getFrameOffset(page)

    // Hover & click trailing blank space on Line 2 (to the right of short wrapped Line 2)
    const l2BlankX = afterL1Offset.x + (afterL1Line2.right + afterL1Lines.box.right) / 2
    const l2BlankY = afterL1Offset.y + (afterL1Line2.top + afterL1Line2.bottom) / 2
    assert.ok(afterL1Lines.box.right - afterL1Line2.right > 40, 'expected trailing blank right of line 2 in north-pier')
    await page.mouse.move(l2BlankX, l2BlankY)
    await waitLayout(page)
    assert.deepEqual(
      await dashedStageIds(page),
      ['all-row-north-pier'],
      'hovering trailing blank right of wrapped line 2 must dash parent row card'
    )
    await capture(page, '06-520-after-wrapped-line2-blank-hover.png')
    await page.mouse.click(l2BlankX, l2BlankY)
    await waitLayout(page)
    assert.deepEqual(await selectedStageIds(page), ['all-row-north-pier'])
    assert.equal(await inspector.locator('[data-inspector="card-group"]').isVisible(), true)

    // Now re-select Line 2 text directly on the wrapped second line ("invoice")
    const afterCardLines = await measureTextLines(page, 'all-row-north-pier-copy')
    const afterCardLine2 = afterCardLines.lines[1]!
    const l2TextX = afterL1Offset.x + (afterCardLine2.left + afterCardLine2.right) / 2
    const l2TextY = afterL1Offset.y + (afterCardLine2.top + afterCardLine2.bottom) / 2
    await page.mouse.move(l2TextX, l2TextY)
    await waitLayout(page)
    assert.deepEqual(
      await dashedStageIds(page),
      ['all-row-north-pier-copy'],
      'hovering wrapped line 2 glyphs must dash copy node'
    )
    await page.mouse.click(l2TextX, l2TextY)
    await waitLayout(page)
    assert.deepEqual(await selectedStageIds(page), ['all-row-north-pier-copy'])

    // Verify 520 wrapped kettle row: line-2 trailing blank selects card, Done & toggle still direct
    await page.keyboard.press('Escape')
    await inspector.waitFor({ state: 'hidden' })
    await waitLayout(page)
    const kLines = await measureTextLines(page, 'all-row-kettle-copy')
    const kLine2 = kLines.lines[1]!
    const kBlankX = afterL1Offset.x + (kLine2.right + kLines.box.right) / 2
    const kBlankY = afterL1Offset.y + (kLine2.top + kLine2.bottom) / 2
    await page.mouse.move(kBlankX, kBlankY)
    await waitLayout(page)
    assert.deepEqual(await dashedStageIds(page), ['all-row-kettle'])
    await page.mouse.click(kBlankX, kBlankY)
    await waitLayout(page)
    assert.deepEqual(await selectedStageIds(page), ['all-row-kettle'])
    assert.ok(northRowBox.width > 0)

    const kMark = await measureNodeBox(page, 'all-row-kettle-mark')
    await page.mouse.click(afterL1Offset.x + (kMark.left + kMark.right) / 2, afterL1Offset.y + (kMark.top + kMark.bottom) / 2)
    await waitLayout(page)
    assert.deepEqual(await selectedStageIds(page), ['all-row-kettle-mark'])

    // Pure keyboard Tab still reaches exact IDs and keeps focus-visible ring when mouse hovers another element
    await page.keyboard.press('Escape')
    await inspector.waitFor({ state: 'hidden' })
    let reachedCard = false
    for (let i = 0; i < 30; i += 1) {
      await page.keyboard.press('Tab')
      const focusedId = await page.frames()[1].evaluate(() =>
        (document.activeElement as HTMLElement | null)?.getAttribute('data-element-id') ?? ''
      )
      if (focusedId === 'all-row-kettle') {
        reachedCard = true
        break
      }
    }
    assert.equal(reachedCard, true, '520 keyboard Tab must still reach all-row-kettle card')
    // Hover another element while keyboard focus is on all-row-kettle -> focus-visible outline must remain solid
    const oatBox = await measureNodeBox(page, 'all-row-oat-milk')
    await page.mouse.move(frameOffset.x + oatBox.right - 20, frameOffset.y + (oatBox.top + oatBox.bottom) / 2)
    await waitLayout(page)
    const kbdRing = await page.frames()[1].evaluate(() => {
      const el = document.querySelector('[data-element-id="all-row-kettle"]') as HTMLElement
      return {
        isActive: document.activeElement === el,
        focusVisible: el.matches(':focus-visible'),
        outlineStyle: getComputedStyle(el).outlineStyle
      }
    })
    assert.equal(kbdRing.isActive, true)
    assert.equal(kbdRing.focusVisible, true)
    assert.equal(kbdRing.outlineStyle, 'solid', 'hovering elsewhere must not delete keyboard focus ring')

    // Exit pick mode -> filter jump works cleanly
    await modePreview.click()
    await stage.locator('[data-element-id="all-filter-completed"]').click()
    await stage.locator('.artboard--v2[data-screen-id="screen-completed"]').waitFor({ state: 'visible' })
    console.log('5. 520 wrapped copy (north-pier & kettle): line1/line2 text vs line2 blank accurate; keyboard focus ring & filter nav intact')
  }

  assert.equal(await editsCount(), 0, 'all pick/hover/preview-cancel checks must keep zero applyEdit writes')
  assert.deepEqual(pageErrors, [])
  assert.equal(sha256Text(await Bun.file(preview.fixturePath).text()), TODOMVC_SHA256)
  console.log(`Pick target & hover checks passed in Chromium ${browser.version()}; zero applyEdit; source SHA unchanged`)
} finally {
  await browser?.close()
  preview?.stop()
}
