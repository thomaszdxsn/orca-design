// Isolated Chromium check for default inspector tab & focus: unsupported picks open 「提修改」
// with inspector focus (not BODY). v2 badge has tone/variant/dot on 属性;
// v2 text has copy/size/tone on 属性; field still defaults to 提修改.
// Card/copy/v1 stay on 属性.
// Uses the default isolated host (real editor/main.ts, 127.0.0.1, sandbox="allow-scripts")
// with the repo's examples/todomvc-harbor.odesign fixture. Host Save / Save As are simulated.
// Real Orca desktop loading, native dialogs, and Bot send are not this check.
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { createRequire } from 'node:module'
import { mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import type { Browser, BrowserType, Page } from 'playwright'
import { SAVED_CHANGE_REQUEST_STATUS } from '../editor/inspector-ui'
import { serializeDesignDocument } from '../editor/document'
import { threeScreenDocument } from '../editor/fixture'
import {
  startIsolatedPreview,
  TODOMVC_SHA256,
  sha256Text,
  type IsolatedPreviewServer
} from '../preview/isolated-host'

const INTENT = '把 kettle 这一行任务卡片调得更紧凑'

type Evidence = {
  type: string
  baseVersion?: number
  text?: string
  suggestedName?: string
  mimeType?: string
  data?: string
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

async function waitEdits(page: Page, previousCount: number) {
  await page.waitForFunction(
    (count) => window.evidence.filter((item) => item.type === 'edit').length > count,
    previousCount
  )
}

try {
  preview = await startIsolatedPreview({ repoRoot, hostname: '127.0.0.1', port: 0 })
  assert.equal(preview.fixtureSha256, TODOMVC_SHA256, 'TodoMVC Harbor fixture SHA-256 mismatch; refusing to proceed')
  assert.equal(sha256Text(preview.originalText), TODOMVC_SHA256)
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
  assert.equal(await page.frames()[1].evaluate(() => self.origin), 'null')

  const ui = page.frameLocator('[data-role="preview-frame"]')
  const stage = ui.locator('[data-role="stage"]')
  const inspector = ui.locator('[data-role="inspector"]')
  const modePick = ui.locator('[data-role="mode-pick"]')
  const modePreview = ui.locator('[data-role="mode-preview"]')
  const requestIntent = inspector.locator('[data-inspector="request-intent"]')
  const requestSave = inspector.locator('[data-inspector="request-save"]')
  const requestStatus = inspector.locator('[data-inspector="request-status"]')
  const requestGuard = inspector.locator('[data-inspector="request-guard"]')
  const copyInput = inspector.locator('[data-inspector="copy-input"]')
  const pathKettle = inspector.locator('[data-inspector-ancestor="all-row-kettle"]')
  const kettleCopy = stage.locator('[data-element-id="all-row-kettle-copy"]')
  const kettleMark = stage.locator('[data-element-id="all-row-kettle-mark"]')
  const kettleCheck = stage.locator('[data-element-id="all-row-kettle-check"]')

  const activeInfo = () =>
    page.frames()[1].evaluate(() => {
      const el = document.activeElement as HTMLElement | null
      const stageEl = document.querySelector('[data-role="stage"]') as HTMLElement | null
      const cs = el ? getComputedStyle(el) : null
      return {
        tag: el?.tagName ?? '',
        role: el?.getAttribute('role') ?? '',
        dataRole: el?.getAttribute('data-role') ?? '',
        elementId: el?.getAttribute('data-element-id') ?? '',
        ariaLabel: el?.getAttribute('aria-label') ?? '',
        ariaRoleDescription: el?.getAttribute('aria-roledescription') ?? '',
        ariaKeyShortcuts: el?.getAttribute('aria-keyshortcuts') ?? '',
        ariaDescription: el?.getAttribute('aria-description') ?? '',
        ariaPressed: el?.getAttribute('aria-pressed') ?? '',
        inspector: el?.getAttribute('data-inspector') ?? '',
        tab: el?.getAttribute('data-inspector-tab') ?? '',
        density: el?.getAttribute('data-card-density') ?? '',
        tone: el?.getAttribute('data-inspector') === 'badge-tone' ? (el as HTMLSelectElement).value : '',
        inStage: Boolean(stageEl && el && stageEl.contains(el)),
        focusVisible: el instanceof HTMLElement ? el.matches(':focus-visible') : false,
        outlineWidth: cs?.outlineWidth ?? '',
        outlineStyle: cs?.outlineStyle ?? '',
        text: el?.textContent?.trim() ?? '',
        stageScrollTop: stageEl?.scrollTop ?? 0,
        windowScrollY: window.scrollY
      }
    })

  const selectedStageIds = () =>
    page.frames()[1].evaluate(() =>
      [...document.querySelectorAll('[data-role="stage"] .is-selected')].map(
        (el) => el.getAttribute('data-element-id') ?? ''
      )
    )

  async function tabUntil(
    direction: 'Tab' | 'Shift+Tab',
    predicate: (info: Awaited<ReturnType<typeof activeInfo>>) => boolean,
    maxSteps: number,
    label: string
  ) {
    for (let i = 0; i < maxSteps; i += 1) {
      await page.keyboard.press(direction)
      const info = await activeInfo()
      if (predicate(info)) return info
    }
    const last = await activeInfo()
    throw new Error(`${label}: failed to reach target via ${direction} within ${maxSteps} steps (last=${JSON.stringify(last)})`)
  }

  async function clickFilters(label: string) {
    const before = (await edits(page)).length
    await stage.locator('[data-element-id="all-filter-active"]').click()
    await stage.locator('.artboard--v2[data-screen-id="screen-active"]').waitFor({ state: 'visible' })
    await stage.locator('[data-element-id="active-filter-completed"]').click()
    await stage.locator('.artboard--v2[data-screen-id="screen-completed"]').waitFor({ state: 'visible' })
    await stage.locator('[data-element-id="completed-filter-all"]').click()
    await stage.locator('.artboard--v2[data-screen-id="screen-all"]').waitFor({ state: 'visible' })
    assert.equal((await edits(page)).length, before, `${label}: filter navigation must not applyEdit`)
  }

  async function assertRequestPrimary(selection: string) {
    await inspector.waitFor({ state: 'visible' })
    assert.equal(
      await inspector.locator('[data-inspector-tab="request"]').getAttribute('aria-selected'),
      'true',
      `${selection} must open 提修改`
    )
    await requestIntent.waitFor({ state: 'visible' })
    assert.equal(await inspector.locator('[data-inspector-panel="request"]').isVisible(), true)
    assert.equal(await inspector.locator('[data-inspector="unsupported-group"]').isVisible(), false)
    const active = await activeInfo()
    assert.notEqual(active.tag, 'BODY', `${selection}: focus must not fall back to BODY ${JSON.stringify(active)}`)
    assert.equal(active.inspector, 'request-intent', `${selection}: focus ${JSON.stringify(active)}`)
  }

  async function assertBadgePropsPrimary(selection: string) {
    await inspector.waitFor({ state: 'visible' })
    assert.equal(
      await inspector.locator('[data-inspector-tab="props"]').getAttribute('aria-selected'),
      'true',
      `${selection} must open 属性`
    )
    await inspector.locator('[data-inspector="badge-group"]').waitFor({ state: 'visible' })
    assert.equal(await inspector.locator('[data-inspector-tab="request"]').isVisible(), true)
    const badgeFocus = await activeInfo()
    assert.notEqual(badgeFocus.tag, 'BODY', `${selection} focus ${JSON.stringify(badgeFocus)}`)
    assert.ok(
      badgeFocus.inspector === 'badge-tone' || badgeFocus.inspector === 'badge-dot',
      `${selection} focus ${JSON.stringify(badgeFocus)}`
    )
    assert.equal((await edits(page)).length, 0, `${selection}: opening badge properties must not applyEdit`)
  }

  await stage.locator('.artboard--v2[data-screen-id="screen-all"]').waitFor({ state: 'visible' })
  await clickFilters('start preview')
  console.log('1. 1440 preview filters All→Active→Completed→All before pick; zero applyEdit')

  // 1b. Preview mode Tab order stays limited to native interactive controls (no task-row tab stops)
  {
    await tabUntil('Tab', (info) => info.dataRole === 'mode-preview', 30, 'preview Tab to mode-preview')
    const previewStageIds: string[] = []
    let enteredStage = false
    for (let i = 0; i < 20; i += 1) {
      await page.keyboard.press('Tab')
      const info = await activeInfo()
      if (info.inStage) {
        enteredStage = true
        previewStageIds.push(info.elementId)
      } else if (enteredStage) {
        break
      }
    }
    assert.deepEqual(
      previewStageIds,
      ['all-filter-all', 'all-filter-active', 'all-filter-completed', 'all-clear'],
      `preview mode Tab order in stage must stay unchanged: ${JSON.stringify(previewStageIds)}`
    )
    await tabUntil('Shift+Tab', (info) => info.inStage && info.elementId === 'all-filter-completed', 10, 'preview Shift+Tab to Completed filter')
    await page.keyboard.press('Enter')
    await stage.locator('.artboard--v2[data-screen-id="screen-completed"]').waitFor({ state: 'visible' })
    await tabUntil('Tab', (info) => info.inStage && info.elementId === 'completed-filter-all', 25, 'preview Tab to All filter')
    await page.keyboard.press('Enter')
    await stage.locator('.artboard--v2[data-screen-id="screen-all"]').waitFor({ state: 'visible' })
    assert.equal((await edits(page)).length, 0, 'preview keyboard filter navigation must not applyEdit')
  }

  // 1c. Keyboard-only pick mode (wide 1440 & narrow 520): Tab/Shift+Tab + Enter/Space distinguish and select
  //     the same task row's card, text, and Done badge, edit & cancel properties, avoid Space scroll, and preserve stage focus on redraw.
  async function runKeyboardPickFlow(label: 'wide' | '520') {
    await tabUntil('Tab', (info) => info.dataRole === 'mode-pick', 40, `${label}: Tab to mode-pick`)
    assert.equal((await activeInfo()).focusVisible, true, `${label}: mode-pick must be focus-visible`)
    await page.keyboard.press('Enter')
    assert.equal(await modePick.getAttribute('aria-pressed'), 'true', `${label}: Enter must enable pick mode`)
    await waitLayout(page)
    const pickTipText = await ui.locator('[data-role="pick-tip"]').innerText()
    assert.match(pickTipText, /Tab/, `${label}: pick tip must explain Tab navigation`)
    assert.match(pickTipText, /Enter\/空格/, `${label}: pick tip must explain Enter/Space selection`)

    // Verify no nested native <button> inside pickable containers
    const nestedButtons = await page.frames()[1].evaluate(
      () => document.querySelectorAll('[data-role="stage"] button button').length
    )
    assert.equal(nestedButtons, 0, `${label}: stage must never nest native <button> inside <button>`)

    // Tab forward to kettle task row card
    const focusedCard = await tabUntil(
      'Tab',
      (info) => info.inStage && info.elementId === 'all-row-kettle',
      40,
      `${label}: Tab to kettle row card`
    )
    assert.equal(focusedCard.tag, 'DIV', `${label}: task row card must stay a non-button container`)
    assert.equal(focusedCard.role, 'group')
    assert.equal(focusedCard.ariaLabel, '卡片 · 任务行 · Rinse the camping kettle')
    assert.equal(focusedCard.ariaRoleDescription, '可点选卡片')
    assert.equal(focusedCard.ariaKeyShortcuts, 'Enter Space')
    assert.match(focusedCard.ariaDescription, /Enter.*空格.*Tab/)
    assert.equal(focusedCard.focusVisible, true, `${label}: focused card must be :focus-visible`)
    assert.notEqual(focusedCard.outlineWidth, '0px', `${label}: focused card must show visible outline`)
    assert.notEqual(focusedCard.outlineStyle, 'none')
    assert.equal(await stage.locator('.artboard--v2[data-screen-id="screen-all"]').isVisible(), true)
    await capture(page, `kbd-pick-${label}-01-row-card-focused.png`)

    // Activate row card with Space: must not scroll page on Space keydown/keyup, must select card & open props
    const scrollBeforeCardSpace = await page.frames()[1].evaluate(() => ({
      stageScrollTop: (document.querySelector('[data-role="stage"]') as HTMLElement).scrollTop,
      windowScrollY: window.scrollY
    }))
    await page.keyboard.press('Space')
    const scrollImmediateAfterCardSpace = await page.frames()[1].evaluate(() => ({
      stageScrollTop: (document.querySelector('[data-role="stage"]') as HTMLElement).scrollTop,
      windowScrollY: window.scrollY
    }))
    assert.equal(
      scrollImmediateAfterCardSpace.stageScrollTop,
      scrollBeforeCardSpace.stageScrollTop,
      `${label}: Space activation on row card must not scroll stage`
    )
    assert.equal(
      scrollImmediateAfterCardSpace.windowScrollY,
      scrollBeforeCardSpace.windowScrollY,
      `${label}: Space activation on row card must not scroll window`
    )
    await inspector.waitFor({ state: 'visible' })
    await waitLayout(page)
    assert.deepEqual(await selectedStageIds(), ['all-row-kettle'], `${label}: only kettle card should be selected`)
    assert.equal(
      await inspector.locator('[data-inspector="selection-name"]').innerText(),
      '卡片 · 任务行 · Rinse the camping kettle'
    )
    assert.equal(await inspector.locator('[data-inspector-tab="props"]').getAttribute('aria-selected'), 'true')
    assert.equal(await stage.locator('.artboard--v2[data-screen-id="screen-all"]').isVisible(), true)
    const afterCardSelect = await activeInfo()
    assert.equal(afterCardSelect.density, 'compact', `${label}: selecting card should focus primary density control`)
    assert.equal((await edits(page)).length, 0)

    // Walk to spacious density via Tab, preview with Space, then walk to Cancel via Tab and cancel with Enter
    const spaciousFocus = await tabUntil(
      'Tab',
      (info) => info.density === 'spacious',
      10,
      `${label}: Tab to spacious density`
    )
    assert.equal(spaciousFocus.focusVisible, true)
    await page.keyboard.press('Space')
    await waitLayout(page)
    assert.equal(
      await page.frames()[1].evaluate(
        () => document.querySelector('[data-element-id="all-row-kettle"]')?.getAttribute('data-density')
      ),
      'spacious',
      `${label}: Space on spacious must live-preview card density`
    )
    assert.equal((await edits(page)).length, 0, `${label}: keyboard preview must not applyEdit`)
    await capture(page, `kbd-pick-${label}-02-row-card-preview.png`)

    const cancelFocus = await tabUntil(
      'Tab',
      (info) => info.inspector === 'props-cancel',
      15,
      `${label}: Tab to props-cancel`
    )
    assert.equal(cancelFocus.focusVisible, true)
    await page.keyboard.press('Enter')
    await waitLayout(page)
    assert.equal(
      await page.frames()[1].evaluate(
        () => document.querySelector('[data-element-id="all-row-kettle"]')?.getAttribute('data-density')
      ),
      'compact',
      `${label}: Enter on Cancel must revert density to compact`
    )
    assert.equal((await edits(page)).length, 0, `${label}: keyboard cancel must not applyEdit`)
    const afterCancelFocus = await activeInfo()
    assert.notEqual(afterCancelFocus.tag, 'BODY', `${label}: focus after keyboard Cancel must not drop to BODY`)
    assert.equal(afterCancelFocus.density, 'compact', `${label}: focus after keyboard Cancel should return to primary control`)

    // Pure Shift+Tab back into stage to reach the same row's Done badge and activate with Space (no scroll)
    const focusedBadge = await tabUntil(
      'Shift+Tab',
      (info) => info.inStage && info.elementId === 'all-row-kettle-mark',
      40,
      `${label}: Shift+Tab to kettle Done badge`
    )
    assert.equal(focusedBadge.tag, 'SPAN')
    assert.equal(focusedBadge.role, 'button')
    assert.equal(focusedBadge.text, 'Done')
    assert.equal(focusedBadge.focusVisible, true, `${label}: focused Done badge must be :focus-visible`)
    assert.notEqual(focusedBadge.outlineWidth, '0px')

    const scrollBeforeBadgeSpace = await page.frames()[1].evaluate(() => ({
      stageScrollTop: (document.querySelector('[data-role="stage"]') as HTMLElement).scrollTop,
      windowScrollY: window.scrollY
    }))
    await page.keyboard.press('Space')
    const scrollImmediateAfterBadgeSpace = await page.frames()[1].evaluate(() => ({
      stageScrollTop: (document.querySelector('[data-role="stage"]') as HTMLElement).scrollTop,
      windowScrollY: window.scrollY
    }))
    assert.equal(
      scrollImmediateAfterBadgeSpace.stageScrollTop,
      scrollBeforeBadgeSpace.stageScrollTop,
      `${label}: Space activation on Done badge must not scroll stage`
    )
    assert.equal(
      scrollImmediateAfterBadgeSpace.windowScrollY,
      scrollBeforeBadgeSpace.windowScrollY,
      `${label}: Space activation on Done badge must not scroll window`
    )
    await waitLayout(page)
    assert.deepEqual(await selectedStageIds(), ['all-row-kettle-mark'], `${label}: only Done badge should be selected`)
    assert.equal(await inspector.locator('[data-inspector="selection-name"]').innerText(), '状态标签 · Done')
    await assertBadgePropsPrimary(`${label} keyboard Done badge`)
    assert.equal(await stage.locator('.artboard--v2[data-screen-id="screen-all"]').isVisible(), true)
    await capture(page, `kbd-pick-${label}-03-badge-selected.png`)

    // Pure Shift+Tab to reach the same row's text copy and activate with Enter
    const focusedCopy = await tabUntil(
      'Shift+Tab',
      (info) => info.inStage && info.elementId === 'all-row-kettle-copy',
      40,
      `${label}: Shift+Tab to kettle text copy`
    )
    assert.equal(focusedCopy.tag, 'P')
    assert.equal(focusedCopy.role, 'button')
    assert.equal(focusedCopy.text, 'Rinse the camping kettle')
    assert.equal(focusedCopy.focusVisible, true, `${label}: focused text copy must be :focus-visible`)
    assert.notEqual(focusedCopy.outlineWidth, '0px')
    await page.keyboard.press('Enter')
    await waitLayout(page)
    assert.deepEqual(await selectedStageIds(), ['all-row-kettle-copy'], `${label}: only kettle copy should be selected`)
    assert.equal(
      await inspector.locator('[data-inspector="selection-name"]').innerText(),
      '文案 · Rinse the camping kettle'
    )
    assert.equal(await inspector.locator('[data-inspector-tab="props"]').getAttribute('aria-selected'), 'true')
    assert.equal((await activeInfo()).inspector, 'copy-input', `${label}: selecting copy should focus copy-input`)
    assert.equal(await stage.locator('.artboard--v2[data-screen-id="screen-all"]').isVisible(), true)
    assert.equal((await edits(page)).length, 0)
    await capture(page, `kbd-pick-${label}-04-text-selected.png`)

    // Real stage redraw while keyboard focus is on a stage node preserves focus on the same elementId
    const focusedCopyBeforeRedraw = await tabUntil(
      'Shift+Tab',
      (info) => info.inStage && info.elementId === 'all-row-kettle-copy',
      40,
      `${label}: Shift+Tab back to kettle copy before redraw`
    )
    assert.equal(focusedCopyBeforeRedraw.focusVisible, true)
    await page.frames()[1].evaluate((text) => {
      const win = window as unknown as { __simHost: { pushExternal(t: string): void } }
      win.__simHost.pushExternal(text)
    }, preview.originalText)
    await waitLayout(page)
    const afterRedrawFocus = await activeInfo()
    assert.equal(afterRedrawFocus.inStage, true, `${label}: stage redraw must retain focus inside stage`)
    assert.equal(afterRedrawFocus.elementId, 'all-row-kettle-copy', `${label}: stage redraw must keep focus on same elementId`)
    assert.equal(afterRedrawFocus.focusVisible, true, `${label}: stage redraw must preserve :focus-visible`)

    // Return to preview mode via keyboard Tab/Shift+Tab + Enter
    await tabUntil('Shift+Tab', (info) => info.dataRole === 'mode-preview', 40, `${label}: Shift+Tab to mode-preview`)
    await page.keyboard.press('Enter')
    await waitLayout(page)
    assert.equal(await modePreview.getAttribute('aria-pressed'), 'true')
    assert.equal(await inspector.isVisible(), false)
    assert.equal((await edits(page)).length, 0)
  }

  await runKeyboardPickFlow('wide')
  await page.locator('[data-width="520"]').click()
  await waitLayout(page)
  assert.equal(await page.frames()[1].evaluate(() => window.innerWidth), 520)
  await runKeyboardPickFlow('520')
  await page.locator('[data-width="wide"]').click()
  await waitLayout(page)
  assert.equal(await page.frames()[1].evaluate(() => window.innerWidth), 1440)
  console.log('1b. wide & 520 pure-keyboard pick: preview Tab order preserved; Tab/Shift+Tab + Enter/Space distinguish & select kettle card/copy/Done, preview+cancel props, no Space scroll, redraw retains stage focus, zero applyEdit')

  // 1c. Same-id re-activation boundary: repeated real mouse clicks on already-selected card/copy/button keep focus
  //     out of the inspector (pointer no-op), while keyboard same-id Enter (including native button synthetic click) enters inspector.
  {
    await modePick.click()
    const kettleCard = stage.locator('[data-element-id="all-row-kettle"]')
    const clearBtn = stage.locator('[data-element-id="all-clear"]')

    // Card: first pointer click focuses inspector; repeated pointer click does NOT pull focus into inspector
    await kettleCard.click({ position: { x: 4, y: 4 } })
    await inspector.waitFor({ state: 'visible' })
    assert.equal((await activeInfo()).density, 'compact', 'first mouse click on card must focus inspector density')
    await kettleCard.click({ position: { x: 4, y: 4 } })
    await waitLayout(page)
    const afterRepeatCardClick = await activeInfo()
    assert.equal(afterRepeatCardClick.inStage, true, `repeated mouse click on selected card must not pull focus to inspector: ${JSON.stringify(afterRepeatCardClick)}`)
    assert.equal(afterRepeatCardClick.elementId, 'all-row-kettle')
    assert.equal(afterRepeatCardClick.density, '')

    // Copy: first pointer click focuses copy-input; repeated pointer click stays in stage; keyboard Enter enters copy-input
    await kettleCopy.click()
    assert.equal((await activeInfo()).inspector, 'copy-input', 'first mouse click on copy must focus copy-input')
    await kettleCopy.click()
    await waitLayout(page)
    const afterRepeatCopyClick = await activeInfo()
    assert.equal(afterRepeatCopyClick.inStage, true, `repeated mouse click on selected copy must not pull focus to inspector: ${JSON.stringify(afterRepeatCopyClick)}`)
    assert.equal(afterRepeatCopyClick.elementId, 'all-row-kettle-copy')
    assert.equal(afterRepeatCopyClick.inspector, '')
    await page.keyboard.press('Enter')
    await waitLayout(page)
    assert.equal((await activeInfo()).inspector, 'copy-input', 'keyboard Enter on already-selected copy must enter inspector copy-input')

    // Native <button>: repeated pointer click stays in stage; keyboard Enter (synthetic click detail=0) enters copy-input
    await clearBtn.click()
    assert.equal((await activeInfo()).inspector, 'copy-input', 'first mouse click on native button must focus copy-input')
    await clearBtn.click()
    await waitLayout(page)
    const afterRepeatBtnClick = await activeInfo()
    assert.equal(afterRepeatBtnClick.inStage, true, `repeated mouse click on selected native button must not pull focus to inspector: ${JSON.stringify(afterRepeatBtnClick)}`)
    assert.equal(afterRepeatBtnClick.elementId, 'all-clear')
    await page.keyboard.press('Enter')
    await waitLayout(page)
    assert.equal((await activeInfo()).inspector, 'copy-input', 'keyboard Enter on already-selected native button must enter inspector copy-input')

    assert.equal((await edits(page)).length, 0, 'same-id mouse/keyboard checks must not applyEdit')
    await modePreview.click()
    console.log('1c. same-id boundary: repeated mouse click on card/copy/button stays pointer no-op (no focus pull); keyboard Enter enters inspector; zero applyEdit')
  }

  await modePick.click()
  await kettleCopy.click()
  await inspector.waitFor({ state: 'visible' })
  assert.equal(
    await inspector.locator('[data-inspector-tab="props"]').getAttribute('aria-selected'),
    'true',
    '1440 kettle copy must open 属性'
  )
  await inspector.locator('[data-inspector="copy-group"]').waitFor({ state: 'visible' })
  await inspector.locator('[data-inspector="text-group"]').waitFor({ state: 'visible' })
  assert.equal(await inspector.locator('[data-inspector-tab="request"]').isVisible(), true)
  const copyOpened = await activeInfo()
  assert.notEqual(copyOpened.tag, 'BODY', `1440 kettle copy focus ${JSON.stringify(copyOpened)}`)
  assert.equal(copyOpened.inspector, 'copy-input', `1440 kettle copy focus ${JSON.stringify(copyOpened)}`)
  await capture(page, '01-1440-pick-copy-request.png')

  await copyInput.press('Tab')
  assert.equal((await saveAsList(page)).length, 0, 'Tab must not Save As')
  assert.equal((await edits(page)).length, 0, 'Tab must not applyEdit')
  await copyInput.press('Enter')
  assert.equal((await saveAsList(page)).length, 0, 'Enter in copy must not Save As')
  assert.equal((await edits(page)).length, 0, 'Enter in copy must not applyEdit')

  await inspector.locator('[data-inspector-tab="request"]').click()
  await requestIntent.waitFor({ state: 'visible' })
  await requestIntent.click()
  const intentFocus = await activeInfo()
  assert.equal(intentFocus.inspector, 'request-intent')
  await page.keyboard.type('直接键入意图')
  assert.equal(await requestIntent.inputValue(), '直接键入意图', 'focused request-intent must accept direct keyboard typing')
  await requestIntent.fill('')
  await requestIntent.press('Tab')
  assert.equal((await saveAsList(page)).length, 0, 'Tab in intent must not Save As')
  await requestIntent.press('Enter')
  assert.equal((await saveAsList(page)).length, 0, 'Enter in intent must not Save As')
  assert.equal((await edits(page)).length, 0, 'Enter in intent must not applyEdit')

  await inspector.locator('[data-inspector-tab="props"]').click()
  assert.equal(await inspector.locator('[data-inspector-tab="props"]').getAttribute('aria-selected'), 'true')
  await inspector.locator('[data-inspector="text-group"]').waitFor({ state: 'visible' })
  await waitLayout(page)
  assert.equal(
    await inspector.locator('[data-inspector-tab="props"]').getAttribute('aria-selected'),
    'true',
    'explicit 属性 tab must survive redraw on the same selection'
  )
  await inspector.locator('[data-inspector-tab="request"]').click()
  await requestIntent.waitFor({ state: 'visible' })
  console.log('2. 1440 kettle copy opens 属性 with copy focus; 提修改 reachable; Tab/Enter do not submit; explicit 属性 kept')

  await kettleMark.click()
  await assertBadgePropsPrimary('1440 Done badge')
  await capture(page, '02-1440-pick-badge-props.png')
  await kettleCheck.click()
  await assertRequestPrimary('1440 Completed toggle')
  await capture(page, '03-1440-pick-field-request.png')
  console.log('3. 1440 Done badge opens 属性 with tone focus; toggle still opens 提修改')

  await pathKettle.click()
  assert.match(await inspector.locator('[data-inspector="selection-name"]').innerText(), /卡片 · 任务行 · Rinse the camping k/)
  assert.equal(await inspector.locator('[data-inspector-tab="props"]').getAttribute('aria-selected'), 'true')
  await inspector.locator('[data-inspector="card-group"]').waitFor({ state: 'visible' })
  const parentFocus = await activeInfo()
  assert.notEqual(parentFocus.tag, 'BODY', `parent card focus ${JSON.stringify(parentFocus)}`)
  assert.ok(parentFocus.density === 'compact' || parentFocus.inspector === 'card-padding', `parent focus ${JSON.stringify(parentFocus)}`)

  await inspector.locator('[data-inspector-tab="request"]').click()
  await waitLayout(page)
  assert.equal(await inspector.locator('[data-inspector-tab="request"]').getAttribute('aria-selected'), 'true')
  await inspector.locator('[data-inspector-tab="props"]').click()

  const beforeHeight = await page.frames()[1].evaluate(() => {
    const kettle = document.querySelector('[data-element-id="all-row-kettle"]') as HTMLElement
    return {
      height: kettle.getBoundingClientRect().height,
      density: kettle.getAttribute('data-density')
    }
  })
  assert.equal(beforeHeight.density, 'compact')
  await inspector.locator('[data-card-density="spacious"]').click()
  await inspector.locator('[data-inspector="card-padding"]').selectOption('xl')
  await inspector.locator('[data-inspector="card-gap"]').selectOption('lg')
  await waitLayout(page)
  const previewHeight = await page.frames()[1].evaluate(() => {
    const kettle = document.querySelector('[data-element-id="all-row-kettle"]') as HTMLElement
    return {
      height: kettle.getBoundingClientRect().height,
      density: kettle.getAttribute('data-density'),
      padding: kettle.getAttribute('data-padding'),
      gap: kettle.getAttribute('data-gap')
    }
  })
  assert.equal(previewHeight.density, 'spacious')
  assert.equal(previewHeight.padding, 'xl')
  assert.equal(previewHeight.gap, 'lg')
  assert.ok(previewHeight.height > beforeHeight.height + 8, 'density preview must change geometry')
  assert.equal((await edits(page)).length, 0)
  await inspector.locator('[data-inspector="props-cancel"]').click()
  await waitLayout(page)
  const afterCancel = await page.frames()[1].evaluate(
    () => (document.querySelector('[data-element-id="all-row-kettle"]') as HTMLElement).getAttribute('data-density')
  )
  assert.equal(afterCancel, 'compact')
  assert.equal((await edits(page)).length, 0)
  await capture(page, '04-1440-parent-card-props.png')
  console.log('4. 1440 parent kettle row shows 属性; density preview/cancel zero writes')

  // Narrow 520px via isolated host width toggle (primary narrow split check)
  await page.locator('[data-width="520"]').click()
  await waitLayout(page)
  assert.equal(await page.frames()[1].evaluate(() => window.innerWidth), 520)
  await modePreview.click()
  await modePick.click()
  await kettleCopy.click()
  await inspector.waitFor({ state: 'visible' })
  assert.equal(await inspector.locator('[data-inspector-tab="props"]').getAttribute('aria-selected'), 'true')
  await inspector.locator('[data-inspector="text-group"]').waitFor({ state: 'visible' })
  await capture(page, '05-520-pick-copy-request.png')
  await kettleMark.click()
  await assertBadgePropsPrimary('520 Done badge')
  await kettleCheck.click()
  await assertRequestPrimary('520 Completed toggle')
  await requestIntent.fill('')
  await page.keyboard.type('520 窄窗键盘可写')
  assert.equal(await requestIntent.inputValue(), '520 窄窗键盘可写')
  await requestIntent.fill('')
  await pathKettle.press('Enter')
  assert.equal(await inspector.locator('[data-inspector-tab="props"]').getAttribute('aria-selected'), 'true')
  await inspector.locator('[data-inspector="card-group"]').waitFor({ state: 'visible' })
  const narrow520Focus = await activeInfo()
  assert.notEqual(narrow520Focus.tag, 'BODY', `520 parent focus ${JSON.stringify(narrow520Focus)}`)
  assert.equal(narrow520Focus.density, 'compact')
  await inspector.locator('[data-card-density="spacious"]').click()
  await waitLayout(page)
  assert.equal((await edits(page)).length, 0)
  await inspector.locator('[data-inspector="props-cancel"]').click()
  await waitLayout(page)
  assert.equal(
    await page.frames()[1].evaluate(
      () => (document.querySelector('[data-element-id="all-row-kettle"]') as HTMLElement).getAttribute('data-density')
    ),
    'compact'
  )
  assert.equal((await edits(page)).length, 0, '520 cancel must not add writes')
  await capture(page, '06-520-parent-card-props.png')
  console.log('5. 520 copy/Done open 属性 and toggle opens 提修改 with keyboard-operable focus; keyboard parent shows 属性; cancel zero writes')

  // Narrow 680px via isolated host width toggle
  await page.locator('[data-width="680"]').click()
  await waitLayout(page)
  assert.equal(await page.frames()[1].evaluate(() => window.innerWidth), 680)
  await modePreview.click()
  await modePick.click()
  await kettleCopy.click()
  await inspector.waitFor({ state: 'visible' })
  assert.equal(await inspector.locator('[data-inspector-tab="props"]').getAttribute('aria-selected'), 'true')
  await inspector.locator('[data-inspector="text-group"]').waitFor({ state: 'visible' })
  await capture(page, '07-680-pick-copy-request.png')
  await pathKettle.press('Space')
  assert.equal(await inspector.locator('[data-inspector-tab="props"]').getAttribute('aria-selected'), 'true')
  await inspector.locator('[data-inspector="card-group"]').waitFor({ state: 'visible' })
  const narrow680Focus = await activeInfo()
  assert.notEqual(narrow680Focus.tag, 'BODY', `680 parent focus ${JSON.stringify(narrow680Focus)}`)
  await inspector.locator('[data-card-density="comfortable"]').click()
  await inspector.locator('[data-inspector="props-cancel"]').click()
  assert.equal((await edits(page)).length, 0, '680 cancel must not add writes')
  await capture(page, '08-680-parent-card-props.png')
  console.log('6. 680 copy opens 属性; keyboard parent shows 属性; cancel zero writes')

  // Request-status and full targetLabel gates at wide (1440px)
  await page.locator('[data-width="wide"]').click()
  await waitLayout(page)
  assert.equal(await page.frames()[1].evaluate(() => window.innerWidth), 1440)
  await inspector.locator('[data-inspector-tab="request"]').click()
  await requestIntent.fill(INTENT)
  assert.equal(await requestSave.isDisabled(), false)
  const beforeFirstSave = (await saveAsList(page)).length
  await requestSave.click()
  await waitSaveAs(page, beforeFirstSave)
  await requestStatus.filter({ hasText: '尚未发送' }).waitFor()
  assert.equal(await requestStatus.innerText(), SAVED_CHANGE_REQUEST_STATUS)
  const firstSave = (await saveAsList(page))[beforeFirstSave]
  const firstReq = JSON.parse(firstSave?.data ?? '') as {
    baseSha256: string
    targetElementId: string
    targetLabel: string
  }
  assert.equal(firstReq.baseSha256, TODOMVC_SHA256)
  assert.equal(firstReq.targetElementId, 'all-row-kettle')
  assert.equal(firstReq.targetLabel, '卡片 · 任务行 · Rinse the camping kettle')
  assert.equal(firstReq.targetLabel.includes('…'), false)

  await kettleCopy.click()
  await inspector.locator('[data-inspector="text-group"]').waitFor({ state: 'visible' })
  assert.equal(await inspector.locator('[data-inspector-tab="props"]').getAttribute('aria-selected'), 'true')
  await inspector.locator('[data-inspector-tab="request"]').click()
  assert.doesNotMatch(await requestStatus.innerText(), /尚未发送|已另存本地修改单/)
  await pathKettle.click()
  await inspector.locator('[data-inspector-tab="request"]').click()
  assert.doesNotMatch(await requestStatus.innerText(), /尚未发送|已另存本地修改单/)
  await requestIntent.fill(INTENT)
  const beforeSecondSave = (await saveAsList(page)).length
  await requestSave.click()
  await waitSaveAs(page, beforeSecondSave)
  await requestStatus.filter({ hasText: '尚未发送' }).waitFor()
  await inspector.locator('[data-inspector-tab="props"]').click()
  await inspector.locator('[data-card-density="spacious"]').click()
  const editsBeforeConfirm = (await edits(page)).length
  await inspector.locator('[data-inspector="props-confirm"]').click()
  await waitEdits(page, editsBeforeConfirm)
  assert.equal((await edits(page)).length, 1)
  await inspector.locator('[data-inspector-tab="request"]').click()
  await requestGuard.waitFor({ state: 'visible' })
  assert.match(await inspector.locator('[data-inspector="request-guard-text"]').innerText(), /未保存|Cmd\+S|缓冲/)
  assert.doesNotMatch(await requestStatus.innerText(), /尚未发送|已另存本地修改单/)
  await requestIntent.fill(INTENT)
  assert.equal(await requestSave.isDisabled(), true)
  console.log('7. Request-status/label gates hold: full targetLabel; selection clears old success; dirty buffer blocks Save As')

  // Exit pick restores filter navigation
  await modePreview.click()
  assert.equal(await inspector.isVisible(), false)
  await clickFilters('after pick')
  await capture(page, '09-1440-filters-after-pick.png')
  console.log('8. Exit pick restores filter navigation; zero extra applyEdit')

  // Legacy v1 heading & button copy editing + navigation
  await page.frames()[1].evaluate((text) => {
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
  await copyInput.fill('项目列表（预览）')
  await stage.getByRole('heading', { name: '项目列表（预览）' }).waitFor({ state: 'visible' })
  assert.equal((await edits(page)).length, 1)
  await inspector.locator('[data-inspector="props-cancel"]').click()
  await stage.getByRole('heading', { name: '项目列表' }).waitFor({ state: 'visible' })
  assert.equal((await edits(page)).length, 1)

  await stage.getByRole('button', { name: '打开 Alpha', exact: true }).click()
  assert.equal(await inspector.locator('[data-inspector="copy-group"]').isVisible(), true)
  assert.equal(await inspector.locator('[data-inspector-tab="props"]').getAttribute('aria-selected'), 'true')
  const v1ButtonFocus = await activeInfo()
  assert.equal(v1ButtonFocus.inspector, 'copy-input', `v1 button focus ${JSON.stringify(v1ButtonFocus)}`)
  await copyInput.fill('查看 Alpha')
  await stage.getByRole('button', { name: '查看 Alpha', exact: true }).waitFor({ state: 'visible' })
  assert.equal((await edits(page)).length, 1)
  await inspector.locator('[data-inspector="props-cancel"]').click()
  await stage.getByRole('button', { name: '打开 Alpha', exact: true }).waitFor({ state: 'visible' })
  await capture(page, '10-1440-v1-heading-button-props.png')

  await modePreview.click()
  await stage.getByRole('button', { name: '打开 Alpha', exact: true }).click()
  await stage.getByRole('heading', { name: '项目 Alpha' }).waitFor()
  assert.equal((await edits(page)).length, 1)

  const sourceStill = createHash('sha256')
    .update(Buffer.from(await Bun.file(preview.fixturePath).arrayBuffer()))
    .digest('hex')
  assert.equal(sourceStill, TODOMVC_SHA256, 'source fixture must remain unmodified')
  assert.deepEqual(pageErrors, [])
  console.log(`9. v1 heading/button keep 属性, copy focus, live preview/cancel, and nav. Chromium ${browser.version()}`)
} finally {
  await browser?.close()
  preview?.stop()
}
