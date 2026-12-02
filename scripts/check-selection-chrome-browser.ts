// Isolated Chromium regression for segmented selected vs focus-visible clarity
// and topbar document-name width / redundant artboard badge removal.
// Uses the default isolated host (real editor/main.ts, 127.0.0.1, sandbox="allow-scripts")
// with the repo's examples/todomvc-harbor.odesign fixture. Does not start Orca desktop.
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { mkdir, mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Browser, BrowserType, Page } from 'playwright'
import { parseDesignDocument, serializeDesignDocument } from '../editor/document'
import {
  startIsolatedPreview,
  TODOMVC_SHA256,
  sha256Text,
  type IsolatedPreviewServer
} from '../preview/isolated-host'

type Evidence = {
  type: string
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
const tmpDir = await mkdtemp(join(tmpdir(), 'odesign-selection-chrome-'))
let preview: IsolatedPreviewServer | undefined
let longTitlePreview: IsolatedPreviewServer | undefined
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

async function measureTopbar(page: Page) {
  return page.frames()[1].evaluate(() => {
    const box = (el: Element | null): RectBox | null => {
      if (!el) return null
      const r = el.getBoundingClientRect()
      return { left: r.left, right: r.right, top: r.top, bottom: r.bottom, width: r.width, height: r.height }
    }
    const header = document.querySelector('header.chrome')
    const docName = document.querySelector<HTMLElement>('[data-role="doc-name"]')
    const screenBadge = document.querySelector('[data-role="screen-name"]')
    const tabs = document.querySelector<HTMLElement>('[data-role="screen-tabs"]')
    const activeTab = document.querySelector<HTMLElement>('[data-role="screen-tabs"] [aria-current="page"]')
    const actions = document.querySelector<HTMLElement>('.chrome-actions')
    const docStyle = docName ? getComputedStyle(docName) : null
    return {
      innerWidth: window.innerWidth,
      docScrollWidth: document.documentElement.scrollWidth,
      header: box(header),
      docName: box(docName),
      docClientWidth: docName?.clientWidth ?? 0,
      docScrollWidthEl: docName?.scrollWidth ?? 0,
      docText: docName?.textContent ?? '',
      docTitleAttr: docName?.getAttribute('title') ?? '',
      docTextOverflow: docStyle?.textOverflow ?? '',
      hasRedundantBadge: Boolean(screenBadge),
      tabs: box(tabs),
      activeTabText: activeTab?.textContent ?? '',
      activeTabSelected: activeTab?.getAttribute('aria-selected') ?? '',
      actions: box(actions)
    }
  })
}

async function measureSegmentedState(page: Page) {
  return page.frames()[1].evaluate(() => {
    const compact = document.querySelector<HTMLButtonElement>('[data-card-density="compact"]')
    const comfortable = document.querySelector<HTMLButtonElement>('[data-card-density="comfortable"]')
    const spacious = document.querySelector<HTMLButtonElement>('[data-card-density="spacious"]')
    if (!compact || !comfortable || !spacious) {
      throw new Error('density segmented buttons missing')
    }
    const inspect = (el: HTMLButtonElement) => {
      const cs = getComputedStyle(el)
      return {
        pressed: el.getAttribute('aria-pressed'),
        focused: document.activeElement === el,
        focusVisible: el.matches(':focus-visible'),
        fontWeight: Number(cs.fontWeight),
        backgroundColor: cs.backgroundColor,
        borderTopStyle: cs.borderTopStyle,
        borderTopWidth: parseFloat(cs.borderTopWidth),
        borderTopColor: cs.borderTopColor,
        outlineStyle: cs.outlineStyle,
        outlineWidth: parseFloat(cs.outlineWidth),
        outlineColor: cs.outlineColor
      }
    }
    return {
      compact: inspect(compact),
      comfortable: inspect(comfortable),
      spacious: inspect(spacious)
    }
  })
}

function assertNoHorizontalOverlap(a: RectBox | null, b: RectBox | null, label: string) {
  assert.ok(a && b, `${label}: missing boxes`)
  const sameRow = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > 4
  if (sameRow) {
    assert.ok(a.right <= b.left + 0.5, `${label}: overlap detected (${a.right} > ${b.left})`)
  }
}

function assertSelectedClearlyDistinctFromFocus(
  seg: Awaited<ReturnType<typeof measureSegmentedState>>,
  label: string
) {
  assert.equal(seg.compact.pressed, 'true', `${label}: compact must be selected`)
  assert.equal(seg.comfortable.pressed, 'false', `${label}: comfortable must stay unselected`)
  assert.equal(seg.comfortable.focused, true, `${label}: comfortable must hold keyboard focus`)
  assert.equal(seg.comfortable.focusVisible, true, `${label}: comfortable must match :focus-visible`)

  assert.ok(
    seg.compact.fontWeight >= 700 && seg.compact.fontWeight > seg.comfortable.fontWeight,
    `${label}: selected fontWeight (${seg.compact.fontWeight}) must clearly exceed unselected (${seg.comfortable.fontWeight})`
  )
  assert.notEqual(
    seg.compact.backgroundColor,
    'rgba(0, 0, 0, 0)',
    `${label}: selected segment must have a visible neutral background fill`
  )
  assert.equal(
    seg.comfortable.backgroundColor,
    'rgba(0, 0, 0, 0)',
    `${label}: focused unselected segment must keep transparent background`
  )
  assert.equal(seg.compact.borderTopStyle, 'solid', `${label}: selected segment must have solid border contour`)
  assert.ok(seg.compact.borderTopWidth >= 1, `${label}: selected border width must be >= 1px`)
  assert.notEqual(seg.compact.borderTopColor, 'rgba(0, 0, 0, 0)', `${label}: selected border must be visible`)
  assert.equal(seg.comfortable.borderTopColor, 'rgba(0, 0, 0, 0)', `${label}: focused unselected border must stay transparent`)
  assert.notEqual(seg.comfortable.outlineStyle, 'none', `${label}: focus-visible outline must stay visible`)
  assert.ok(seg.comfortable.outlineWidth >= 2, `${label}: focus-visible outline must be >= 2px`)
}

try {
  preview = await startIsolatedPreview({ repoRoot, hostname: '127.0.0.1', port: 0 })
  assert.equal(preview.fixtureSha256, TODOMVC_SHA256)
  assert.equal(sha256Text(preview.originalText), TODOMVC_SHA256)

  const longTitle =
    'TodoMVC · Harbor weekend list（超长标题验证：宽屏充分利用真实可用空间、窄屏与超长名称按需省略且不与画板标签碰撞；即使超过七百六十像素仍保持单行省略并保留完整标题可读）'
  const parsed = parseDesignDocument(preview.originalText)
  const longTitlePath = join(tmpDir, 'todomvc-long-title.odesign')
  await Bun.write(longTitlePath, serializeDesignDocument({ ...parsed, name: longTitle }))
  longTitlePreview = await startIsolatedPreview({
    repoRoot,
    designPath: longTitlePath,
    hostname: '127.0.0.1',
    port: 0
  })

  browser = await chromium.launch({
    executablePath: process.env.CHROMIUM_EXECUTABLE || undefined,
    headless: true
  })
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 }, deviceScaleFactor: 2 })
  page.setDefaultTimeout(8000)
  const pageErrors: string[] = []
  page.on('pageerror', (error: Error) => pageErrors.push(error.message))

  const editsCount = () => page.evaluate(() => window.evidence.filter((item) => item.type === 'edit').length)

  await page.goto(preview.url)
  const ui = page.frameLocator('[data-role="preview-frame"]')
  const stage = ui.locator('[data-role="stage"]')
  const inspector = ui.locator('[data-role="inspector"]')
  const modePick = ui.locator('[data-role="mode-pick"]')

  await stage.locator('.artboard--v2[data-screen-id="screen-all"]').waitFor({ state: 'visible' })
  await waitLayout(page)

  // 1. 1280x800 initial topbar: complete title, no redundant badge, no collision, keyboard artboard switch
  {
    const top = await measureTopbar(page)
    assert.equal(top.hasRedundantBadge, false, '1280: redundant screen-name badge must be removed')
    assert.equal(top.docText, 'TodoMVC · Harbor weekend list（合成验收稿）')
    assert.equal(top.docTitleAttr, top.docText)
    assert.ok(
      top.docScrollWidthEl <= top.docClientWidth + 1,
      `1280: TodoMVC title should not truncate (${top.docScrollWidthEl} <= ${top.docClientWidth})`
    )
    assert.ok(top.docScrollWidth <= top.innerWidth, `1280: horizontal overflow (${top.docScrollWidth} > ${top.innerWidth})`)
    assert.equal(top.activeTabText, 'All')
    assert.equal(top.activeTabSelected, 'true')
    assertNoHorizontalOverlap(top.docName, top.tabs, '1280 title vs tabs')
    assertNoHorizontalOverlap(top.tabs, top.actions, '1280 tabs vs actions')
    await capture(page, 'after-1280-initial.png')

    // Keyboard artboard switching: Tab from All -> Active -> Completed, press Enter
    await ui.locator('[data-screen-tab="screen-all"]').focus()
    await page.keyboard.press('Tab')
    await page.keyboard.press('Tab')
    await page.keyboard.press('Enter')
    await stage.locator('.artboard--v2[data-screen-id="screen-completed"]').waitFor({ state: 'visible' })
    await waitLayout(page)
    const afterKeySwitch = await measureTopbar(page)
    assert.equal(afterKeySwitch.activeTabText, 'Completed')
    assert.equal(afterKeySwitch.activeTabSelected, 'true')
    const focusedTab = await page.frames()[1].evaluate(
      () => (document.activeElement as HTMLElement | null)?.dataset.screenTab ?? ''
    )
    assert.equal(focusedTab, 'screen-completed', 'keyboard switch must keep focus on Completed tab')
    assert.equal(await editsCount(), 0)
  }

  // 2. 1280x800 Pick Completed/kettle card -> compact selected & comfortable focused -> trial edit + Esc / Cancel (0 writes)
  await modePick.click()
  await stage.locator('[data-element-id="completed-row-kettle"]').click({ position: { x: 4, y: 4 } })
  await inspector.locator('[data-card-density="compact"]').waitFor({ state: 'visible' })
  await waitLayout(page)
  const kettleCard = stage.locator('[data-element-id="completed-row-kettle"]')
  assert.equal(await kettleCard.getAttribute('data-density'), 'compact')

  // Focus moves from compact (focused by focusPrimary) to comfortable via Tab
  await page.keyboard.press('Tab')
  await waitLayout(page)
  assertSelectedClearlyDistinctFromFocus(await measureSegmentedState(page), '1280')
  await capture(page, 'after-1280-focus-vs-selected.png')

  // Trial edit via keyboard Enter on comfortable -> live preview -> Escape restores compact with 0 writes
  await page.keyboard.press('Enter')
  await waitLayout(page)
  assert.equal(await inspector.locator('[data-card-density="comfortable"]').getAttribute('aria-pressed'), 'true')
  assert.equal(await inspector.locator('[data-card-density="compact"]').getAttribute('aria-pressed'), 'false')
  assert.equal(await kettleCard.getAttribute('data-density'), 'comfortable')
  assert.equal(await inspector.locator('[data-inspector="props-cancel"]').isDisabled(), false)
  assert.equal(await editsCount(), 0)

  await page.keyboard.press('Escape')
  await waitLayout(page)
  assert.equal(await inspector.locator('[data-card-density="compact"]').getAttribute('aria-pressed'), 'true')
  assert.equal(await inspector.locator('[data-card-density="comfortable"]').getAttribute('aria-pressed'), 'false')
  assert.equal(await kettleCard.getAttribute('data-density'), 'compact')
  assert.equal(await inspector.locator('[data-inspector="props-cancel"]').isDisabled(), true)
  assert.equal(await editsCount(), 0)

  // Trial edit via pointer click on spacious -> Cancel button restores compact with 0 writes
  await inspector.locator('[data-card-density="spacious"]').click()
  await waitLayout(page)
  assert.equal(await inspector.locator('[data-card-density="spacious"]').getAttribute('aria-pressed'), 'true')
  assert.equal(await kettleCard.getAttribute('data-density'), 'spacious')
  assert.equal(await editsCount(), 0)

  await inspector.locator('[data-inspector="props-cancel"]').click()
  await waitLayout(page)
  assert.equal(await inspector.locator('[data-card-density="compact"]').getAttribute('aria-pressed'), 'true')
  assert.equal(await kettleCard.getAttribute('data-density'), 'compact')
  assert.equal(await editsCount(), 0)

  // 3. 680 medium split: full title visible, no overflow/overlap, compact selected + comfortable focused
  await page.locator('[data-width="680"]').click()
  await waitLayout(page)
  await inspector.locator('[data-card-density="compact"]').focus()
  await page.keyboard.press('Tab')
  await waitLayout(page)
  {
    const top680 = await measureTopbar(page)
    assert.equal(top680.hasRedundantBadge, false)
    assert.ok(top680.docScrollWidth <= top680.innerWidth, `680: overflow (${top680.docScrollWidth} > ${top680.innerWidth})`)
    assert.ok(
      top680.docScrollWidthEl <= top680.docClientWidth + 1,
      `680: TodoMVC title should fit without truncation (${top680.docScrollWidthEl} <= ${top680.docClientWidth})`
    )
    assert.equal(top680.activeTabText, 'Completed')
    assertNoHorizontalOverlap(top680.docName, top680.tabs, '680 title vs tabs')
    assertSelectedClearlyDistinctFromFocus(await measureSegmentedState(page), '680')
    await capture(page, 'after-680-focus-vs-selected.png')
  }

  // 4. 520 narrow split: uses real available width, no overflow/overlap, compact selected + comfortable focused, Esc restores with 0 writes
  await page.locator('[data-width="520"]').click()
  await waitLayout(page)
  await inspector.locator('[data-card-density="compact"]').focus()
  await page.keyboard.press('Tab')
  await waitLayout(page)
  {
    const top520 = await measureTopbar(page)
    assert.equal(top520.hasRedundantBadge, false)
    assert.ok(top520.docScrollWidth <= top520.innerWidth, `520: overflow (${top520.docScrollWidth} > ${top520.innerWidth})`)
    assert.ok(
      top520.docClientWidth >= 240,
      `520: doc-name should use real available width >= 240px, got ${top520.docClientWidth}`
    )
    assert.equal(top520.activeTabText, 'Completed')
    assertNoHorizontalOverlap(top520.docName, top520.tabs, '520 title vs tabs')
    assertSelectedClearlyDistinctFromFocus(await measureSegmentedState(page), '520')
    await capture(page, 'after-520-focus-vs-selected.png')

    // Trial edit + Escape at 520 narrow split -> zero writes
    await page.keyboard.press('Enter')
    await waitLayout(page)
    assert.equal(await inspector.locator('[data-card-density="comfortable"]').getAttribute('aria-pressed'), 'true')
    assert.equal(await editsCount(), 0)
    await page.keyboard.press('Escape')
    await waitLayout(page)
    assert.equal(await inspector.locator('[data-card-density="compact"]').getAttribute('aria-pressed'), 'true')
    assert.equal(await editsCount(), 0)

    // Keyboard artboard switch back to All at 520 narrow split
    await ui.locator('[data-screen-tab="screen-all"]').focus()
    await page.keyboard.press('Enter')
    await stage.locator('.artboard--v2[data-screen-id="screen-all"]').waitFor({ state: 'visible' })
    await waitLayout(page)
    const after520Switch = await measureTopbar(page)
    assert.equal(after520Switch.activeTabText, 'All')
    assert.equal(await editsCount(), 0)
  }

  // 5. Very long title edge case across 1280, 680, 520: ellipsis + full title readable, uses real width, zero overflow/collision
  await page.goto(longTitlePreview.url)
  await stage.locator('.artboard--v2[data-screen-id="screen-all"]').waitFor({ state: 'visible' })
  await waitLayout(page)
  for (const preset of [
    { widthKey: 'wide', label: '1280-long', minDocWidth: 600 },
    { widthKey: '680', label: '680-long', minDocWidth: 380 },
    { widthKey: '520', label: '520-long', minDocWidth: 240 }
  ]) {
    await page.locator(`button[data-width="${preset.widthKey}"]`).click()
    await waitLayout(page)
    const top = await measureTopbar(page)
    assert.equal(top.hasRedundantBadge, false, `${preset.label}: no redundant badge`)
    assert.equal(top.docText, longTitle, `${preset.label}: DOM text must keep full title`)
    assert.equal(top.docTitleAttr, longTitle, `${preset.label}: title attribute must keep full title`)
    assert.equal(top.docTextOverflow, 'ellipsis', `${preset.label}: must ellipsize very long title`)
    assert.ok(
      top.docClientWidth >= preset.minDocWidth,
      `${preset.label}: doc-name clientWidth (${top.docClientWidth}) should use real width >= ${preset.minDocWidth}`
    )
    assert.ok(
      top.docScrollWidthEl > top.docClientWidth,
      `${preset.label}: very long title should cleanly ellipsize (${top.docScrollWidthEl} > ${top.docClientWidth})`
    )
    assert.ok(top.docScrollWidth <= top.innerWidth, `${preset.label}: zero horizontal overflow`)
    assertNoHorizontalOverlap(top.docName, top.tabs, `${preset.label}: title vs tabs`)
    assert.equal(top.activeTabText, 'All', `${preset.label}: current artboard tab remains visible`)
  }
  await page.locator('button[data-width="wide"]').click()
  await waitLayout(page)
  await capture(page, 'after-1280-long-title.png')

  assert.equal(await editsCount(), 0)
  assert.deepEqual(pageErrors, [])
  console.log(
    'selection-chrome: 1280/680/520 selected vs focus-visible clarity, Esc/Cancel zero-write restore, full title width without redundant badge, long-title ellipsis, and keyboard artboard switch passed'
  )
} finally {
  await browser?.close()
  preview?.stop()
  longTitlePreview?.stop()
  await rm(tmpDir, { recursive: true, force: true })
}
