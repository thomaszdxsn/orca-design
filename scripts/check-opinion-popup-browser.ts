// Isolated Chromium check for canvas-anchored 「提修改」 popup.
// Reuses existing .odesign-request.json save path on the isolated host with the Harbor fixture.
// Not a real Orca desktop / native dialog / Bot session.
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Browser, BrowserType, Page } from 'playwright'
import { CHANGE_REQUEST_SUFFIX } from '../editor/change-request'
import { SAVED_CHANGE_REQUEST_STATUS } from '../editor/inspector-ui'
import {
  startIsolatedPreview,
  TODOMVC_SHA256,
  sha256Text,
  type IsolatedPreviewServer
} from '../preview/isolated-host'

const INTENT = '把 kettle 这一行任务卡片调得更紧凑'
const KETTLE_DONE_INTENT = '把 kettle 行的 Done 徽标改成强调样式'
const ATLAS_DONE_INTENT = '把 atlas 行的 Done 徽标改成成功色调'

type Evidence = {
  type: string
  suggestedName?: string
  data?: string
}

type SimHostWindow = Window & {
  __simHost: {
    pushExternal(text: string): void
    getState(): { version: number; content: { kind: string; text: string } }
    deferSaveAs(count?: number): void
    pendingSaveAsCount(): number
    resolveNextSaveAs(result?: { status: string; error?: string } | { reject: string }): boolean
  }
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
const harborPath = join(repoRoot, 'examples/todomvc-harbor.odesign')
let preview: IsolatedPreviewServer | undefined
let browser: Browser | undefined
let requestDirectory: string | undefined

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
  return page.evaluate(() => window.evidence.filter((item) => item.type === 'edit'))
}

function saveAsList(page: Page) {
  return page.evaluate(() => window.evidence.filter((item) => item.type === 'save-as'))
}

function pendingSaveAsList(page: Page) {
  return page.evaluate(() => window.evidence.filter((item) => item.type === 'save-as-pending'))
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

async function waitPendingSaveAs(page: Page, previousCount: number) {
  await page.waitForFunction(
    (count) => window.evidence.filter((item) => item.type === 'save-as-pending').length > count,
    previousCount
  )
}

function validateRequestCli(requestPath: string, expectedElementId: string, expectedScreenId = 'screen-all') {
  const valOk = Bun.spawnSync([process.execPath, odesignCli, 'validate', requestPath, '--against', harborPath, '--json'], {
    cwd: repoRoot
  })
  assert.equal(valOk.exitCode, 0, valOk.stderr.toString() || valOk.stdout.toString())
  const valJson = JSON.parse(valOk.stdout.toString()) as {
    verifiedAgainstSource?: boolean
    targetElementId?: string
    targetScreenId?: string
  }
  assert.equal(valJson.verifiedAgainstSource, true)
  assert.equal(valJson.targetElementId, expectedElementId)
  assert.equal(valJson.targetScreenId, expectedScreenId)
}

try {
  preview = await startIsolatedPreview({ repoRoot, hostname: '127.0.0.1', port: 0 })
  assert.equal(preview.fixtureSha256, TODOMVC_SHA256, 'TodoMVC Harbor fixture SHA-256 mismatch; refusing to proceed')
  assert.equal(sha256Text(preview.originalText), TODOMVC_SHA256)
  requestDirectory = await mkdtemp(join(tmpdir(), 'odesign-opinion-'))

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
  const trigger = ui.locator('[data-role="opinion-trigger"]')
  const popup = ui.locator('[data-role="opinion-popup"]')
  const opinionCancel = ui.locator('[data-role="opinion-cancel"]')
  const opinionTarget = ui.locator('[data-role="opinion-target"]')
  const requestIntent = ui.locator('[data-inspector="request-intent"]')
  const requestSave = ui.locator('[data-inspector="request-save"]')
  const requestStatus = ui.locator('[data-inspector="request-status"]')
  const requestGuard = ui.locator('[data-inspector="request-guard"]')

  const activeInfo = () =>
    page.frames()[1].evaluate(() => {
      const el = document.activeElement as HTMLElement | null
      return {
        tag: el?.tagName ?? '',
        role: el?.getAttribute('data-role') ?? '',
        inspector: el?.getAttribute('data-inspector') ?? ''
      }
    })

  const measureGeometry = (elementId: string) =>
    page.frames()[1].evaluate((id: string) => {
      const selected = document.querySelector(`[data-element-id="${id}"]`) as HTMLElement | null
      const box = document.querySelector('[data-role="opinion-popup"]') as HTMLElement | null
      const triggerEl = document.querySelector('[data-role="opinion-trigger"]') as HTMLElement | null
      const layer = document.querySelector('[data-role="opinion-layer"]') as HTMLElement | null
      const stageEl = document.querySelector('[data-role="stage"]') as HTMLElement | null
      if (!selected || !box || !triggerEl || !layer || !stageEl) return { ok: false as const, reason: 'missing' }
      const st = stageEl.getBoundingClientRect()
      const view = { left: st.left, top: st.top, right: st.left + stageEl.clientWidth, bottom: st.top + stageEl.clientHeight }
      const s = selected.getBoundingClientRect()
      const vis = {
        left: Math.max(s.left, view.left),
        top: Math.max(s.top, view.top),
        right: Math.min(s.right, view.right),
        bottom: Math.min(s.bottom, view.bottom)
      }
      const p = box.getBoundingClientRect()
      const t = triggerEl.getBoundingClientRect()
      const popupVisible = !box.hidden && p.width > 0 && p.height > 0
      const triggerVisible = !triggerEl.hidden && t.width > 0 && t.height > 0
      const overlap =
        popupVisible &&
        p.left < vis.right - 0.5 &&
        p.right > vis.left + 0.5 &&
        p.top < vis.bottom - 0.5 &&
        p.bottom > vis.top + 0.5
      const fitsStage =
        popupVisible &&
        p.left >= view.left - 1 &&
        p.top >= view.top - 1 &&
        p.right <= view.right + 1 &&
        p.bottom <= view.bottom + 1
      const intentCount = document.querySelectorAll('[data-inspector="request-intent"]').length
      const saveCount = document.querySelectorAll('[data-inspector="request-save"]').length
      return {
        ok: true as const,
        placement: layer.getAttribute('data-opinion-placement') ?? '',
        compact: box.getAttribute('data-compact') ?? '',
        overlap,
        fitsStage,
        triggerVisible,
        popupVisible,
        intentCount,
        saveCount,
        popup: { left: p.left, top: p.top, right: p.right, bottom: p.bottom, width: p.width, height: p.height },
        selected: { left: s.left, top: s.top, right: s.right, bottom: s.bottom, width: s.width, height: s.height },
        vis,
        view
      }
    }, elementId)

  // Strict un-scrolled visibility + hit-test check for Cancel, Intent, and Save controls simultaneously.
  async function assertPopupControlsFullyVisible(label: string) {
    const check = await page.frames()[1].evaluate(() => {
      const box = document.querySelector('[data-role="opinion-popup"]') as HTMLElement | null
      const head = document.querySelector('.opinion-popup-head') as HTMLElement | null
      const form = document.querySelector('[data-role="opinion-form"]') as HTMLElement | null
      const cancel = document.querySelector('[data-role="opinion-cancel"]') as HTMLElement | null
      const intent = document.querySelector('[data-inspector="request-intent"]') as HTMLElement | null
      const save = document.querySelector('[data-inspector="request-save"]') as HTMLElement | null
      const stageEl = document.querySelector('[data-role="stage"]') as HTMLElement | null
      if (!box || !head || !form || !cancel || !intent || !save || !stageEl || box.hidden) {
        return { ok: false as const, reason: 'missing-or-hidden' }
      }
      const st = stageEl.getBoundingClientRect()
      const view = { left: st.left, top: st.top, right: st.left + stageEl.clientWidth, bottom: st.top + stageEl.clientHeight }
      const p = box.getBoundingClientRect()
      const h = head.getBoundingClientRect()
      const f = form.getBoundingClientRect()

      const visibleFormTop = Math.max(f.top, h.bottom, view.top)
      const visibleFormBottom = Math.min(f.bottom, p.bottom, view.bottom)
      const visibleFormLeft = Math.max(f.left, p.left, view.left)
      const visibleFormRight = Math.min(f.right, p.right, view.right)

      const inspectControl = (el: HTMLElement, bounds: { left: number; top: number; right: number; bottom: number }) => {
        const r = el.getBoundingClientRect()
        const fullyInside =
          r.width > 0 &&
          r.height > 0 &&
          r.left >= bounds.left - 0.5 &&
          r.right <= bounds.right + 0.5 &&
          r.top >= bounds.top - 0.5 &&
          r.bottom <= bounds.bottom + 0.5
        const cx = r.left + r.width / 2
        const cy = r.top + r.height / 2
        const topSampleY = Math.min(cy, r.top + 2)
        const bottomSampleY = Math.max(cy, r.bottom - 2)
        const hitCenter = document.elementFromPoint(cx, cy)
        const hitTop = document.elementFromPoint(cx, topSampleY)
        const hitBottom = document.elementFromPoint(cx, bottomSampleY)
        const hitMatches = (hit: Element | null) => hit !== null && (hit === el || el.contains(hit))
        return {
          fullyInside,
          hitOk: hitMatches(hitCenter) && hitMatches(hitTop) && hitMatches(hitBottom),
          rect: { left: r.left, top: r.top, right: r.right, bottom: r.bottom, width: r.width, height: r.height },
          bounds,
          hitTags: [hitCenter?.tagName ?? null, hitTop?.tagName ?? null, hitBottom?.tagName ?? null]
        }
      }

      const popupBounds = {
        left: Math.max(p.left, view.left),
        top: Math.max(p.top, view.top),
        right: Math.min(p.right, view.right),
        bottom: Math.min(p.bottom, view.bottom)
      }
      const formBounds = {
        left: visibleFormLeft,
        top: visibleFormTop,
        right: visibleFormRight,
        bottom: visibleFormBottom
      }

      return {
        ok: true as const,
        formScrollTop: form.scrollTop,
        formScrollHeight: form.scrollHeight,
        formClientHeight: form.clientHeight,
        cancel: inspectControl(cancel, popupBounds),
        intent: inspectControl(intent, formBounds),
        save: inspectControl(save, formBounds)
      }
    })
    assert.equal(check.ok, true, `${label}: controls missing (${JSON.stringify(check)})`)
    if (!check.ok) throw new Error('controls missing')
    assert.equal(check.cancel.fullyInside, true, `${label}: Cancel clipped (${JSON.stringify(check.cancel)})`)
    assert.equal(check.cancel.hitOk, true, `${label}: Cancel blocked in hit-test (${JSON.stringify(check.cancel)})`)
    assert.equal(check.intent.fullyInside, true, `${label}: Intent clipped (${JSON.stringify(check.intent)})`)
    assert.equal(check.intent.hitOk, true, `${label}: Intent blocked in hit-test (${JSON.stringify(check.intent)})`)
    assert.equal(check.save.fullyInside, true, `${label}: Save button clipped/half-cut (${JSON.stringify(check.save)})`)
    assert.equal(check.save.hitOk, true, `${label}: Save button blocked in hit-test (${JSON.stringify(check.save)})`)
    return check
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

  async function assertAnchor(id: string, targetNeedle: string) {
    await trigger.waitFor({ state: 'visible' })
    const layerId = await page.frames()[1].evaluate(
      () => document.querySelector('[data-role="opinion-layer"]')?.getAttribute('data-opinion-element-id') ?? ''
    )
    assert.equal(layerId, id, `anchor must bind ${id}`)
    await trigger.click()
    await popup.waitFor({ state: 'visible' })
    await waitLayout(page)
    assert.match(await opinionTarget.innerText(), new RegExp(targetNeedle))
    const focus = await activeInfo()
    assert.equal(focus.inspector, 'request-intent', `popup intent focus ${JSON.stringify(focus)}`)
    const geometry = await measureGeometry(id)
    assert.equal(geometry.ok, true)
    if (!geometry.ok) throw new Error('missing geometry')
    assert.equal(geometry.overlap, false, `${id} popup must not cover selection: ${JSON.stringify(geometry)}`)
    assert.equal(geometry.fitsStage, true, `${id} popup must stay inside stage viewport: ${JSON.stringify(geometry)}`)
    assert.equal(geometry.triggerVisible, true)
    assert.equal(geometry.popupVisible, true)
    assert.equal(geometry.intentCount, 1, 'must reuse single requestPane')
    assert.equal(geometry.saveCount, 1, 'must reuse single submit button')
    await assertPopupControlsFullyVisible(`1440 ${id}`)
    return geometry
  }

  async function resetHost() {
    const prevReady = await readyCount(page)
    await page.locator('[data-host="reset"]').click()
    await waitFrameReady(page, prevReady)
    await stage.locator('.artboard--v2[data-screen-id="screen-all"]').waitFor({ state: 'visible' })
  }

  await stage.locator('.artboard--v2[data-screen-id="screen-all"]').waitFor({ state: 'visible' })
  await clickFilters('start preview')
  console.log('1. 1440 preview filters All→Active→Completed→All; zero applyEdit')

  // 2. Kettle copy pick: property focus intact, Esc & Cancel button restore focus, rapid rAF race safe,
  //    plus default-request-tab all-row-kettle-check fast Esc & Tab/Enter trigger open & stage blank (6,6) no fake screen-all anchor
  await modePick.click()
  await stage.locator('[data-element-id="all-row-kettle-copy"]').click()
  await inspector.waitFor({ state: 'visible' })
  await trigger.waitFor({ state: 'visible' })
  assert.equal(await inspector.locator('[data-inspector-tab="props"]').getAttribute('aria-selected'), 'true')
  assert.equal((await activeInfo()).inspector, 'copy-input')
  assert.equal(await popup.isVisible(), false)
  await capture(page, '01-1440-pick-copy-trigger.png')

  await assertAnchor('all-row-kettle-copy', 'Rinse the camping kettle')
  await capture(page, '02-1440-copy-popup.png')
  await page.keyboard.press('Escape')
  await popup.waitFor({ state: 'hidden' })
  assert.equal((await activeInfo()).role, 'opinion-trigger', 'Esc cancel must restore focus to opinion-trigger')

  await trigger.click()
  await popup.waitFor({ state: 'visible' })
  await opinionCancel.click()
  await popup.waitFor({ state: 'hidden' })
  assert.equal((await activeInfo()).role, 'opinion-trigger', 'Cancel button must restore focus to opinion-trigger')

  // Rapid Esc before rAF settles must not steal focus back to request-intent
  await trigger.click()
  await page.keyboard.press('Escape')
  await waitLayout(page)
  assert.equal(await popup.isVisible(), false)
  assert.equal((await activeInfo()).role, 'opinion-trigger', 'stale open rAF must not steal focus after fast Esc')

  // Rapid target switch before rAF settles must keep new selection property focus
  await trigger.click()
  await stage.getByText('Buy oat milk', { exact: true }).click()
  await waitLayout(page)
  assert.equal(await popup.isVisible(), false)
  assert.equal(
    (await activeInfo()).inspector,
    'copy-input',
    'stale open rAF must not steal property focus after fast target switch'
  )

  // Default request-tab element (all-row-kettle-check): fast Esc must not let stale rAF steal focus into docked visible request-intent
  await stage.locator('[data-element-id="all-row-kettle-check"]').click()
  await inspector.locator('[data-inspector="request-intent"]').waitFor({ state: 'visible' })
  assert.equal(await inspector.locator('[data-inspector-tab="request"]').getAttribute('aria-selected'), 'true')
  await trigger.waitFor({ state: 'visible' })
  await trigger.click()
  await page.keyboard.press('Escape')
  await waitLayout(page)
  assert.equal(await popup.isVisible(), false)
  assert.equal(
    (await activeInfo()).role,
    'opinion-trigger',
    'default request-tab selection fast Esc must restore and keep focus on opinion-trigger without stale rAF steal'
  )

  // Keyboard Tab/Enter from opinion-trigger opens popup cleanly
  await page.keyboard.press('Shift+Tab')
  await page.keyboard.press('Tab')
  if ((await activeInfo()).role !== 'opinion-trigger') {
    await trigger.focus()
  }
  assert.equal((await activeInfo()).role, 'opinion-trigger')
  await page.keyboard.press('Enter')
  await popup.waitFor({ state: 'visible' })
  await waitLayout(page)
  assert.equal((await activeInfo()).inspector, 'request-intent', 'Enter on opinion-trigger must open popup and focus intent')
  await assertPopupControlsFullyVisible('1440 keyboard-opened kettle-check popup')
  await page.keyboard.press('Escape')
  await popup.waitFor({ state: 'hidden' })
  assert.equal((await activeInfo()).role, 'opinion-trigger')

  // Stage blank (6,6) click must not fake-anchor screen-all
  const beforeBlankClick = await page.frames()[1].evaluate(
    () => document.querySelector('[data-role="opinion-layer"]')?.getAttribute('data-opinion-element-id') ?? ''
  )
  await stage.click({ position: { x: 6, y: 6 } })
  await waitLayout(page)
  const afterBlankClick = await page.frames()[1].evaluate(
    () => document.querySelector('[data-role="opinion-layer"]')?.getAttribute('data-opinion-element-id') ?? ''
  )
  assert.equal(afterBlankClick, beforeBlankClick, 'stage blank (6,6) must keep valid anchor')
  assert.notEqual(afterBlankClick, 'screen-all', 'stage blank (6,6) must not fake-anchor screen-all')
  assert.equal((await edits(page)).length, 0)
  console.log('2. 1440 Esc/Cancel + fast rAF race (copy & default-request kettle-check) + Tab/Enter trigger + blank (6,6) passed; zero writes')

  // 3. Two duplicate "Done" badges: distinct targetElementId, no leaked draft, CLI validate both
  await stage.locator('[data-element-id="all-row-kettle-mark"]').click()
  await assertAnchor('all-row-kettle-mark', 'Done')
  await requestIntent.fill(KETTLE_DONE_INTENT)
  assert.equal(await requestSave.isDisabled(), false)
  const beforeKettleDoneSave = (await saveAsList(page)).length
  await requestSave.click()
  await waitSaveAs(page, beforeKettleDoneSave)
  await requestStatus.filter({ hasText: '尚未发送' }).waitFor()
  const kettleDoneSaved = (await saveAsList(page))[beforeKettleDoneSave]
  const kettleDoneJson = JSON.parse(kettleDoneSaved?.data ?? '') as {
    baseSha256: string
    targetElementId: string
    targetScreenId: string
    intent: string
  }
  assert.equal(kettleDoneJson.baseSha256, TODOMVC_SHA256)
  assert.equal(kettleDoneJson.targetElementId, 'all-row-kettle-mark')
  assert.equal(kettleDoneJson.targetScreenId, 'screen-all')
  assert.equal(kettleDoneJson.intent, KETTLE_DONE_INTENT)
  const kettleDonePath = join(requestDirectory, `kettle-done${CHANGE_REQUEST_SUFFIX}`)
  await writeFile(kettleDonePath, kettleDoneSaved?.data ?? '')
  validateRequestCli(kettleDonePath, 'all-row-kettle-mark')

  await stage.locator('[data-element-id="all-row-atlas-mark"]').click()
  await assertAnchor('all-row-atlas-mark', 'Done')
  assert.equal(await requestIntent.inputValue(), '', 'switching between same-name Done badges must not bind old draft')
  assert.equal(await requestSave.isDisabled(), true)
  await requestIntent.fill(ATLAS_DONE_INTENT)
  assert.equal(await requestSave.isDisabled(), false)
  const beforeAtlasDoneSave = (await saveAsList(page)).length
  await requestSave.click()
  await waitSaveAs(page, beforeAtlasDoneSave)
  await requestStatus.filter({ hasText: '尚未发送' }).waitFor()
  const atlasDoneSaved = (await saveAsList(page))[beforeAtlasDoneSave]
  const atlasDoneJson = JSON.parse(atlasDoneSaved?.data ?? '') as {
    baseSha256: string
    targetElementId: string
    targetScreenId: string
    intent: string
  }
  assert.equal(atlasDoneJson.baseSha256, TODOMVC_SHA256)
  assert.equal(atlasDoneJson.targetElementId, 'all-row-atlas-mark')
  assert.equal(atlasDoneJson.targetScreenId, 'screen-all')
  assert.equal(atlasDoneJson.intent, ATLAS_DONE_INTENT)
  const atlasDonePath = join(requestDirectory, `atlas-done${CHANGE_REQUEST_SUFFIX}`)
  await writeFile(atlasDonePath, atlasDoneSaved?.data ?? '')
  validateRequestCli(atlasDonePath, 'all-row-atlas-mark')
  await page.keyboard.press('Escape')
  assert.equal((await edits(page)).length, 0)
  console.log('3. Duplicate Done badges save distinct targetElementId without leaking draft; CLI validate passed')

  // 4. 1440 above-anchored popup grows after Save As success -> repositions cleanly without covering target or clipping
  await stage.locator('[data-element-id="all-filter-active"]').click()
  const filterBeforeSave = await assertAnchor('all-filter-active', 'Active')
  assert.equal(filterBeforeSave.placement, 'above', `expected above placement for bottom filter, got ${filterBeforeSave.placement}`)
  assert.equal(await stage.locator('.artboard--v2[data-screen-id="screen-all"]').isVisible(), true)
  await requestIntent.fill('把底部筛选按钮间距稍微拉开一点')
  const beforeFilterSave = (await saveAsList(page)).length
  await requestSave.click()
  await waitSaveAs(page, beforeFilterSave)
  await requestStatus.filter({ hasText: '尚未发送' }).waitFor()
  await waitLayout(page)
  const filterAfterSave = await measureGeometry('all-filter-active')
  assert.equal(filterAfterSave.ok, true)
  if (!filterAfterSave.ok) throw new Error('missing after-save geometry')
  assert.equal(filterAfterSave.placement, 'above')
  assert.equal(filterAfterSave.overlap, false, `grown above popup must not cover selection: ${JSON.stringify(filterAfterSave)}`)
  assert.equal(filterAfterSave.fitsStage, true, `grown above popup must stay inside stage: ${JSON.stringify(filterAfterSave)}`)
  assert.ok(
    filterAfterSave.popup.height > filterBeforeSave.popup.height || filterAfterSave.popup.top < filterBeforeSave.popup.top,
    `expected above popup to expand upward on save status: before=${JSON.stringify(filterBeforeSave.popup)} after=${JSON.stringify(filterAfterSave.popup)}`
  )
  await assertPopupControlsFullyVisible('1440 grown above popup after Save As')
  await capture(page, '03-1440-above-popup-grown-after-save.png')
  await page.keyboard.press('Escape')
  console.log('4. 1440 above-anchored popup grows on Save As status and repositions without overlap or clipping')

  // 5. Open popup + switch screen tab invalidates selection cleanly
  await stage.locator('[data-element-id="all-row-kettle-copy"]').click()
  await assertAnchor('all-row-kettle-copy', 'Rinse the camping kettle')
  await ui.locator('button[data-screen-tab="screen-active"]').click()
  await stage.locator('.artboard--v2[data-screen-id="screen-active"]').waitFor({ state: 'visible' })
  await waitLayout(page)
  assert.equal(await popup.isVisible(), false, 'screen switch must close open popup')
  assert.equal(await trigger.isVisible(), false, 'screen switch must hide trigger')
  assert.equal(await inspector.isVisible(), false)
  await ui.locator('button[data-screen-tab="screen-all"]').click()
  await stage.locator('.artboard--v2[data-screen-id="screen-all"]').waitFor({ state: 'visible' })
  console.log('5. Switching screen while popup is open invalidates target and closes popup cleanly')

  // 6. Unconfirmed local edit blocks Save As in popup, cancel unlocks it with zero applyEdit
  await stage.locator('[data-element-id="all-row-kettle-copy"]').click()
  await inspector.locator('[data-inspector-ancestor="all-row-kettle"]').click()
  await inspector.locator('[data-card-density="spacious"]').click()
  assert.equal((await edits(page)).length, 0, 'unconfirmed preview must not applyEdit')
  await trigger.click()
  await popup.waitFor({ state: 'visible' })
  await requestGuard.waitFor({ state: 'visible' })
  assert.match(await ui.locator('[data-inspector="request-guard-text"]').innerText(), /未确认/)
  await requestIntent.fill(INTENT)
  assert.equal(await requestSave.isDisabled(), true, 'unconfirmed local draft must block popup Save As')
  await inspector.locator('[data-inspector="props-cancel"]').click()
  await waitLayout(page)
  assert.equal(await requestGuard.isVisible(), false)
  assert.equal(await requestSave.isDisabled(), false)
  assert.equal((await edits(page)).length, 0)
  await page.keyboard.press('Escape')
  console.log('6. Unconfirmed local preview blocks popup Save As; cancel unlocks with zero applyEdit')

  // 7. Delayed saveAs: disabled-input Cancel focus, switch-selection isolation, external-sync recovery, cancel recovery
  await stage.locator('[data-element-id="all-row-kettle-mark"]').click()
  await assertAnchor('all-row-kettle-mark', 'Done')
  await requestIntent.fill('延迟另存测试：切选不污染新目标')
  await page.frames()[1].evaluate(() => {
    ;(window as unknown as SimHostWindow).__simHost.deferSaveAs(1)
  })
  const pendingBeforeSwitch = (await pendingSaveAsList(page)).length
  await requestSave.click()
  await waitPendingSaveAs(page, pendingBeforeSwitch)
  assert.equal(await requestIntent.isDisabled(), true, 'requestIntent should be disabled while saveAs is pending')

  await opinionCancel.click()
  await popup.waitFor({ state: 'hidden' })
  await trigger.click()
  await popup.waitFor({ state: 'visible' })
  await waitLayout(page)
  assert.equal(await requestIntent.isDisabled(), true)
  assert.equal((await activeInfo()).role, 'opinion-cancel', 'disabled intent must focus usable Cancel control')
  assert.equal(await opinionCancel.isDisabled(), false)

  await stage.locator('[data-element-id="all-row-atlas-mark"]').click()
  await assertAnchor('all-row-atlas-mark', 'Done')
  assert.equal(await requestIntent.isDisabled(), false, 'new selection must not stay disabled by old target saveAs')
  assert.equal(await requestIntent.inputValue(), '', 'new selection must not inherit old draft')
  await page.frames()[1].evaluate(() => {
    ;(window as unknown as SimHostWindow).__simHost.resolveNextSaveAs({ status: 'saved' })
  })
  await waitLayout(page)
  assert.equal(await requestIntent.isDisabled(), false)
  assert.equal(await requestStatus.innerText(), '', 'stale saveAs result must not land on switched selection')
  await requestIntent.click()
  await page.keyboard.type('切选后可正常输入')
  assert.equal(await requestIntent.inputValue(), '切选后可正常输入')
  await page.keyboard.press('Escape')

  await stage.locator('[data-element-id="all-row-kettle-copy"]').click()
  await assertAnchor('all-row-kettle-copy', 'Rinse the camping kettle')
  await requestIntent.fill('延迟另存测试：外部更新同步后输入必须恢复')
  await page.frames()[1].evaluate(() => {
    ;(window as unknown as SimHostWindow).__simHost.deferSaveAs(1)
  })
  const pendingBeforeExt = (await pendingSaveAsList(page)).length
  await requestSave.click()
  await waitPendingSaveAs(page, pendingBeforeExt)
  assert.equal(await requestIntent.isDisabled(), true)
  const versionBeforeExt = await page.evaluate(() => window.__previewHost.version)
  await page.locator('[data-host="external"]').click()
  await page.waitForFunction((v) => window.__previewHost.version > v, versionBeforeExt)
  await waitLayout(page)
  assert.equal(await requestIntent.isDisabled(), true, 'input stays disabled while old saveAs is still pending')
  await page.frames()[1].evaluate(() => {
    ;(window as unknown as SimHostWindow).__simHost.resolveNextSaveAs({ status: 'saved' })
  })
  await waitLayout(page)
  assert.equal(await requestIntent.isDisabled(), false, 'input must recover after delayed saveAs settles past external sync')
  assert.doesNotMatch(
    await requestStatus.innerText(),
    /尚未发送|已另存本地修改单|正在打开保存对话框/,
    'stale saveAs success must not stamp onto externally updated version'
  )
  await requestIntent.click()
  await requestIntent.press('End')
  await page.keyboard.type('（外部同步后可继续输入）')
  assert.match(await requestIntent.inputValue(), /外部同步后可继续输入/)

  await page.frames()[1].evaluate(() => {
    ;(window as unknown as SimHostWindow).__simHost.deferSaveAs(1)
  })
  const pendingBeforeCancel = (await pendingSaveAsList(page)).length
  await requestSave.click()
  await waitPendingSaveAs(page, pendingBeforeCancel)
  assert.equal(await requestIntent.isDisabled(), true)
  await page.frames()[1].evaluate(() => {
    ;(window as unknown as SimHostWindow).__simHost.resolveNextSaveAs({ status: 'cancelled' })
  })
  await waitLayout(page)
  assert.equal(await requestIntent.isDisabled(), false, 'input must recover after cancelled saveAs')
  assert.match(await requestStatus.innerText(), /已取消/)
  assert.equal((await edits(page)).length, 0)
  console.log('7. Delayed saveAs (disabled-input Cancel focus, switch-selection isolation, external-sync recovery, cancel recovery) passed')

  // 8. Open popup + external update removes target node -> closes popup without forcing focus to stale node
  const docWithoutAtlas = JSON.parse(preview.originalText) as {
    screens: Array<{ id: string; root: { children?: Array<{ id: string; children?: Array<{ id: string; children?: Array<{ id: string }> }> }> } }>
  }
  const allScreen = docWithoutAtlas.screens.find((s) => s.id === 'screen-all')
  const appCard = allScreen?.root.children?.find((n) => n.id === 'all-app')
  const listStack = appCard?.children?.find((n) => n.id === 'all-list')
  if (listStack?.children) {
    listStack.children = listStack.children.filter((row) => row.id !== 'all-row-atlas')
  }
  await stage.locator('[data-element-id="all-row-atlas-mark"]').click()
  await assertAnchor('all-row-atlas-mark', 'Done')
  await page.frames()[1].evaluate((nextText) => {
    ;(window as unknown as SimHostWindow).__simHost.pushExternal(nextText)
  }, JSON.stringify(docWithoutAtlas, null, 2))
  await waitLayout(page)
  assert.equal(await popup.isVisible(), false, 'external removal of target must close popup')
  assert.equal(await trigger.isVisible(), false, 'external removal of target must hide trigger')
  assert.equal(await inspector.isVisible(), false)
  console.log('8. External update removing selected target closes popup and hides trigger cleanly')

  // 9. Reset host, verify kettle parent row Save As + CLI validate + dirty buffer block + exit pick restores filters
  await resetHost()
  await modePick.click()
  await stage.locator('[data-element-id="all-row-kettle-copy"]').click()
  await inspector.locator('[data-inspector-ancestor="all-row-kettle"]').click()
  await assertAnchor('all-row-kettle', '任务行')
  await requestIntent.fill(INTENT)
  assert.equal(await requestSave.isDisabled(), false)
  const beforeKettleSave = (await saveAsList(page)).length
  await requestSave.click()
  await waitSaveAs(page, beforeKettleSave)
  await requestStatus.filter({ hasText: '尚未发送' }).waitFor()
  assert.equal(await requestStatus.innerText(), SAVED_CHANGE_REQUEST_STATUS)
  const kettleSaved = (await saveAsList(page))[beforeKettleSave]
  assert.ok((kettleSaved?.suggestedName ?? '').endsWith(CHANGE_REQUEST_SUFFIX))
  const kettlePath = join(requestDirectory, `harbor-kettle${CHANGE_REQUEST_SUFFIX}`)
  await writeFile(kettlePath, kettleSaved?.data ?? '')
  validateRequestCli(kettlePath, 'all-row-kettle')
  assert.equal((await edits(page)).length, 0, 'saving requests must not applyEdit')

  await inspector.locator('[data-inspector-tab="props"]').click()
  await inspector.locator('[data-inspector="card-group"]').waitFor({ state: 'visible' })
  await inspector.locator('[data-card-density="spacious"]').click()
  const editsBeforeConfirm = (await edits(page)).length
  await inspector.locator('[data-inspector="props-confirm"]').click()
  await page.waitForFunction(
    (count) => window.evidence.filter((item) => item.type === 'edit').length > count,
    editsBeforeConfirm
  )
  await trigger.click()
  await popup.waitFor({ state: 'visible' })
  await requestGuard.waitFor({ state: 'visible' })
  assert.match(await ui.locator('[data-inspector="request-guard-text"]').innerText(), /未保存|Cmd\+S|缓冲/)
  await requestIntent.fill(INTENT)
  assert.equal(await requestSave.isDisabled(), true)

  await modePreview.click()
  assert.equal(await inspector.isVisible(), false)
  await clickFilters('after pick')
  await capture(page, '04-1440-filters-after-pick.png')
  console.log('9. Dirty buffer gate + CLI validate + exit pick filter nav passed')

  // 10. Clean reset -> Live 1440 -> 520 & 680 strict un-scrolled geometry + hit-test + real submit/cancel +
  //     inner-scroll Shift+Tab reverse focus check + stage scroll tracking + offscreen hide + short-viewport all-list/all-app docked fallback
  await resetHost()
  await modePick.click()
  await stage.locator('[data-element-id="all-row-kettle-copy"]').click()
  const wideLive = await assertAnchor('all-row-kettle-copy', 'Rinse the camping kettle')
  await requestIntent.fill('520 窄窗实时提交与取消验证')

  // Live 1440 -> 520: capture BEFORE any scroll/action, then strict geometry & hit-test, then real submit + Shift+Tab + cancel
  await page.locator('button[data-width="520"]').click()
  await waitLayout(page)
  assert.equal(await page.frames()[1].evaluate(() => window.innerWidth), 520)
  await capture(page, '05-520-live-popup-before-action.png')
  const narrow520Live = await measureGeometry('all-row-kettle-copy')
  assert.equal(narrow520Live.ok, true)
  if (!narrow520Live.ok) throw new Error('missing 520 live geometry')
  assert.equal(narrow520Live.popupVisible, true, `expected 520 live popup to stay floating: ${JSON.stringify(narrow520Live)}`)
  assert.equal(narrow520Live.overlap, false, `520 live popup must not cover target: ${JSON.stringify(narrow520Live)}`)
  assert.equal(narrow520Live.fitsStage, true, `520 live popup must stay in stage: ${JSON.stringify(narrow520Live)}`)
  assert.ok(
    Math.abs(narrow520Live.popup.left - wideLive.popup.left) > 1 ||
      Math.abs(narrow520Live.popup.top - wideLive.popup.top) > 1 ||
      Math.abs(narrow520Live.popup.width - wideLive.popup.width) > 1,
    'live popup must recompute position on 1440 -> 520 resize'
  )
  await assertPopupControlsFullyVisible('520 live popup before submit')

  // Real submit in 520 popup (Save As + CLI validate)
  const before520Save = (await saveAsList(page)).length
  await requestSave.click()
  await waitSaveAs(page, before520Save)
  await requestStatus.filter({ hasText: '尚未发送' }).waitFor()
  await waitLayout(page)
  const saved520 = (await saveAsList(page))[before520Save]
  const req520Path = join(requestDirectory, `narrow-520-kettle-copy${CHANGE_REQUEST_SUFFIX}`)
  await writeFile(req520Path, saved520?.data ?? '')
  validateRequestCli(req520Path, 'all-row-kettle-copy')

  // If inner scroll exists after long status appears, scroll down then Shift+Tab reverse-focus back to request-intent:
  // verify header does not cover focused element!
  const reverseFocusCheck = await (async () => {
    await page.frames()[1].evaluate(() => {
      const form = document.querySelector('[data-role="opinion-form"]') as HTMLElement | null
      if (form && form.scrollHeight > form.clientHeight) {
        form.scrollTop = form.scrollHeight
      }
    })
    await requestSave.focus()
    await page.keyboard.press('Shift+Tab')
    await waitLayout(page)
    return page.frames()[1].evaluate(() => {
      const head = document.querySelector('.opinion-popup-head') as HTMLElement | null
      const form = document.querySelector('[data-role="opinion-form"]') as HTMLElement | null
      const active = document.activeElement as HTMLElement | null
      if (!head || !form || !active) return { ok: false as const }
      const h = head.getBoundingClientRect()
      const f = form.getBoundingClientRect()
      const a = active.getBoundingClientRect()
      const cx = a.left + a.width / 2
      const cy = a.top + a.height / 2
      const hit = document.elementFromPoint(cx, cy)
      return {
        ok: true as const,
        inspector: active.getAttribute('data-inspector') ?? '',
        clearOfHeader: a.top >= h.bottom - 0.5 && a.top >= f.top - 0.5 && a.bottom <= f.bottom + 0.5,
        hitSelf: hit === active || active.contains(hit)
      }
    })
  })()
  assert.equal(reverseFocusCheck.ok, true)
  if (!reverseFocusCheck.ok) throw new Error('reverse focus check failed')
  assert.equal(reverseFocusCheck.inspector, 'request-intent')
  assert.equal(reverseFocusCheck.clearOfHeader, true, `Shift+Tab focused intent must not be covered by popup header: ${JSON.stringify(reverseFocusCheck)}`)
  assert.equal(reverseFocusCheck.hitSelf, true, `Shift+Tab focused intent must pass hit-test: ${JSON.stringify(reverseFocusCheck)}`)

  // Real cancel in 520 popup (button click + focus restore)
  await opinionCancel.click()
  await popup.waitFor({ state: 'hidden' })
  assert.equal((await activeInfo()).role, 'opinion-trigger', '520 cancel button must restore focus to opinion-trigger')

  // 680: keyboard open via trigger Enter, capture BEFORE action, strict geometry + hit-test, keyboard submit & Esc cancel
  await resetHost()
  await page.locator('button[data-width="680"]').click()
  await waitLayout(page)
  assert.equal(await page.frames()[1].evaluate(() => window.innerWidth), 680)
  await modePick.click()
  await stage.locator('[data-element-id="all-row-kettle-copy"]').click()
  await waitLayout(page)
  await trigger.waitFor({ state: 'visible' })
  await trigger.focus()
  await page.keyboard.press('Enter')
  await popup.waitFor({ state: 'visible' })
  await waitLayout(page)
  await capture(page, '06-680-popup-before-action.png')

  const narrow680Live = await measureGeometry('all-row-kettle-copy')
  assert.equal(narrow680Live.ok, true)
  if (!narrow680Live.ok) throw new Error('missing 680 geometry')
  assert.equal(narrow680Live.popupVisible, true)
  assert.equal(narrow680Live.overlap, false)
  assert.equal(narrow680Live.fitsStage, true)
  assert.equal((await activeInfo()).inspector, 'request-intent')
  await assertPopupControlsFullyVisible('680 keyboard popup before submit')

  await page.keyboard.type('680 键盘提交与取消验证')
  await assertPopupControlsFullyVisible('680 keyboard popup with filled intent')
  const before680Save = (await saveAsList(page)).length
  await page.keyboard.press('Tab')
  assert.equal((await activeInfo()).inspector, 'request-save', 'Tab from intent must move to Save button')
  await page.keyboard.press('Enter')
  await waitSaveAs(page, before680Save)
  await requestStatus.filter({ hasText: '尚未发送' }).waitFor()
  const saved680 = (await saveAsList(page))[before680Save]
  const req680Path = join(requestDirectory, `narrow-680-kettle-copy${CHANGE_REQUEST_SUFFIX}`)
  await writeFile(req680Path, saved680?.data ?? '')
  validateRequestCli(req680Path, 'all-row-kettle-copy')

  // Scroll tracking while 680 popup is open, then Esc cancel restores focus
  const scrolled680 = await page.frames()[1].evaluate(() => {
    const stageEl = document.querySelector('[data-role="stage"]') as HTMLElement
    const before = stageEl.scrollTop
    stageEl.scrollTop = before + 24
    return stageEl.scrollTop - before
  })
  await waitLayout(page)
  const afterScroll680 = await measureGeometry('all-row-kettle-copy')
  assert.equal(afterScroll680.ok, true)
  if (!afterScroll680.ok) throw new Error('missing after-scroll geometry')
  if (Math.abs(scrolled680) > 2 && afterScroll680.popupVisible) {
    assert.equal(afterScroll680.overlap, false, 'scrolled live popup must not cover target')
    assert.equal(afterScroll680.fitsStage, true, 'scrolled live popup must stay in stage')
    assert.ok(
      Math.abs(afterScroll680.popup.top - narrow680Live.popup.top) > 1,
      'live popup must reposition when stage scrolls'
    )
  }
  await page.keyboard.press('Escape')
  await popup.waitFor({ state: 'hidden' })
  assert.equal((await activeInfo()).role, 'opinion-trigger', '680 Esc cancel must restore focus to opinion-trigger')

  // Scroll a top selection fully offscreen -> trigger must hide instead of floating onto unrelated nodes
  await page.setViewportSize({ width: 1440, height: 600 })
  await waitLayout(page)
  await stage.locator('[data-element-id="all-title"]').first().click()
  await waitLayout(page)
  await trigger.waitFor({ state: 'visible' })
  await page.frames()[1].evaluate(() => {
    const stageEl = document.querySelector('[data-role="stage"]') as HTMLElement
    stageEl.scrollTop = stageEl.scrollHeight
  })
  await waitLayout(page)
  const offscreenState = await measureGeometry('all-title')
  assert.equal(offscreenState.ok, true)
  if (!offscreenState.ok) throw new Error('missing offscreen geometry')
  assert.equal(offscreenState.triggerVisible, false, 'offscreen selection must hide trigger instead of floating onto unrelated nodes')
  assert.equal(offscreenState.popupVisible, false, 'offscreen selection must not float popup onto unrelated nodes')
  await page.frames()[1].evaluate(() => {
    const stageEl = document.querySelector('[data-role="stage"]') as HTMLElement
    stageEl.scrollTop = 0
  })
  await waitLayout(page)
  await trigger.waitFor({ state: 'visible' })

  // Short viewport (520x560) + tall containers all-list and all-app -> no cramped overlap/clipping, clean docked inspector fallback
  await page.setViewportSize({ width: 1440, height: 560 })
  await page.locator('button[data-width="520"]').click()
  await waitLayout(page)
  await stage.locator('[data-element-id="all-row-kettle-copy"]').click()
  await inspector.locator('[data-inspector-ancestor="all-list"]').click()
  await waitLayout(page)
  await trigger.click()
  await waitLayout(page)
  const listTall = await measureGeometry('all-list')
  assert.equal(listTall.ok, true)
  if (!listTall.ok) throw new Error('missing all-list geometry')
  assert.equal(listTall.intentCount, 1)
  assert.equal(listTall.saveCount, 1)
  if (listTall.popupVisible) {
    assert.equal(listTall.overlap, false, 'all-list popup must not cover selection')
    assert.equal(listTall.fitsStage, true, 'all-list popup must not overflow stage')
    await assertPopupControlsFullyVisible('520x560 all-list popup')
  } else {
    assert.equal(listTall.placement, 'docked', 'all-list without space must dock into inspector')
    assert.equal(await inspector.locator('[data-inspector-tab="request"]').getAttribute('aria-selected'), 'true')
    assert.equal(await requestIntent.isVisible(), true)
    assert.equal(await requestIntent.isDisabled(), false)
  }

  await inspector.locator('[data-inspector-ancestor="all-app"]').click()
  await waitLayout(page)
  await trigger.click()
  await waitLayout(page)
  const appTall = await measureGeometry('all-app')
  assert.equal(appTall.ok, true)
  if (!appTall.ok) throw new Error('missing all-app geometry')
  assert.equal(appTall.intentCount, 1)
  assert.equal(appTall.saveCount, 1)
  assert.equal(appTall.popupVisible, false, '520x560 tall all-app has no space and must fall back to docked inspector instead of covering target')
  assert.equal(appTall.placement, 'docked')
  assert.equal(await inspector.locator('[data-inspector-tab="request"]').getAttribute('aria-selected'), 'true')
  assert.equal(await requestIntent.isVisible(), true)
  assert.equal(await requestIntent.isDisabled(), false)
  await requestIntent.fill('高容器在窄矮视口通过停靠检查器可读可操作')
  assert.equal(await requestSave.isDisabled(), false)
  await capture(page, '07-520-560-tall-app-docked.png')

  // 11. P6/P7: Unified 「提修改」 naming, single non-repeating saved handoff status, 1280x800 + 520/680
  //     Completed/kettle real mock-Save visibility with #handoff open, Esc/Cancel focus restore, and More Tools feedback note
  await page.setViewportSize({ width: 1280, height: 800 })
  await resetHost()
  await page.locator('button[data-width="wide"]').click()
  await waitLayout(page)
  const completedKettleIntent = '这一行左侧已有 Completed 开关，右侧 Done 徽章语义重复，建议去掉 Done 徽章'

  async function pickCompletedKettle(widthPreset: 'wide' | '520' | '680') {
    await resetHost()
    await page.locator(`button[data-width="${widthPreset}"]`).click()
    await waitLayout(page)
    await ui.locator('button[data-screen-tab="screen-completed"]').click()
    await stage.locator('.artboard--v2[data-screen-id="screen-completed"]').waitFor({ state: 'visible' })
    await modePick.click()
    await stage.locator('[data-element-id="completed-row-kettle-copy"]').click()
    await inspector.waitFor({ state: 'visible' })
    await inspector.locator('[data-inspector-ancestor="completed-row-kettle"]').click()
    await waitLayout(page)
  }

  // 11a. 1280x800 Completed/kettle mouse open + mock Save with #handoff shown -> single form name, no duplicate guide, no narrow clipping
  await pickCompletedKettle('wide')
  const requestHint = ui.locator('[data-inspector="request-hint"]')
  assert.equal((await trigger.innerText()).trim(), '提修改')
  assert.equal((await inspector.locator('[data-inspector-tab="request"]').innerText()).trim(), '提修改')
  assert.equal(await ui.locator('.inspector-guide').count(), 0, 'duplicate .inspector-guide must be removed')
  await trigger.click()
  await popup.waitFor({ state: 'visible' })
  await waitLayout(page)
  assert.equal(await requestHint.isVisible(), true, 'idle hint must be visible before saving')
  assert.equal((await ui.locator('#opinion-popup-title').innerText()).trim(), '提修改')
  assert.match(await trigger.getAttribute('aria-label') ?? '', /^提修改：Completed · 卡片 · 任务行 · Rinse the camping kettle/)
  assert.match(await opinionTarget.innerText(), /Completed.*Rinse the camping kettle/)
  const editsBeforeCompleted = (await edits(page)).length
  await requestIntent.fill(completedKettleIntent)
  const beforeCompleted1280Save = (await saveAsList(page)).length
  await requestSave.click()
  await waitSaveAs(page, beforeCompleted1280Save)
  await requestStatus.filter({ hasText: '尚未发送' }).waitFor()
  await page.locator('[data-host="handoff"]').waitFor({ state: 'visible' })
  await waitLayout(page)
  assert.equal(await requestStatus.innerText(), SAVED_CHANGE_REQUEST_STATUS)
  assert.equal(await requestHint.isVisible(), false, 'idle hint must hide on saved success to avoid repeating local/unsent copy')
  const completed1280After = await measureGeometry('completed-row-kettle')
  assert.equal(completed1280After.ok, true)
  if (!completed1280After.ok) throw new Error('missing 1280 completed kettle geometry')
  assert.equal(completed1280After.popupVisible, true)
  assert.equal(completed1280After.placement, 'below', `1280x800 saved popup must stay below instead of squeezing right: ${JSON.stringify(completed1280After)}`)
  assert.ok(completed1280After.popup.width >= 260, `1280x800 saved popup must not squeeze narrow: width=${completed1280After.popup.width}`)
  assert.equal(completed1280After.overlap, false)
  assert.equal(completed1280After.fitsStage, true)
  const completed1280StatusVis = await page.frames()[1].evaluate(() => {
    const form = document.querySelector('[data-role="opinion-form"]') as HTMLElement | null
    const status = document.querySelector('[data-inspector="request-status"]') as HTMLElement | null
    if (!form || !status) return { ok: false as const }
    const f = form.getBoundingClientRect()
    const s = status.getBoundingClientRect()
    return {
      ok: true as const,
      overflow: form.scrollHeight > form.clientHeight + 1,
      inView: s.height > 0 && s.top >= f.top - 1 && s.bottom <= f.bottom + 1
    }
  })
  assert.equal(completed1280StatusVis.ok, true)
  if (!completed1280StatusVis.ok) throw new Error('missing 1280 status visibility')
  assert.equal(completed1280StatusVis.overflow, false, '1280x800 saved popup must not clip or overflow')
  assert.equal(completed1280StatusVis.inView, true, '1280x800 saved status must stay fully visible')
  await assertPopupControlsFullyVisible('1280x800 Completed kettle saved popup')
  const savedCompleted1280 = (await saveAsList(page))[beforeCompleted1280Save]
  const completed1280Path = join(requestDirectory, `completed-1280-kettle${CHANGE_REQUEST_SUFFIX}`)
  await writeFile(completed1280Path, savedCompleted1280?.data ?? '')
  validateRequestCli(completed1280Path, 'completed-row-kettle', 'screen-completed')
  await capture(page, '08-1280x800-completed-kettle-saved.png')
  await page.keyboard.press('Escape')
  await popup.waitFor({ state: 'hidden' })
  assert.equal((await activeInfo()).role, 'opinion-trigger', '1280x800 Esc must restore focus to opinion-trigger')

  // 11b. 520 & 680 in 1280x800 Completed/kettle: keyboard/mouse open + mock Save with #handoff -> readable board/node/status, zero writes, CLI validate, Esc focus restore
  for (const widthPreset of ['520', '680'] as const) {
    await pickCompletedKettle(widthPreset)
    if (widthPreset === '520') {
      await trigger.focus()
      await page.keyboard.press('Enter')
    } else {
      await trigger.click()
    }
    await waitLayout(page)
    await requestIntent.fill(completedKettleIntent)
    const beforeNarrowSave = (await saveAsList(page)).length
    await requestSave.click()
    await waitSaveAs(page, beforeNarrowSave)
    await requestStatus.filter({ hasText: '尚未发送' }).waitFor()
    await page.locator('[data-host="handoff"]').waitFor({ state: 'visible' })
    await waitLayout(page)
    assert.equal(await requestStatus.innerText(), SAVED_CHANGE_REQUEST_STATUS)
    assert.equal(await requestHint.isVisible(), false, `${widthPreset} idle hint must hide on saved success`)
    assert.equal(await ui.locator('.inspector-guide').count(), 0)
    assert.match(await inspector.locator('[data-inspector="selection-sub"]').innerText(), /Completed/)
    assert.match(await inspector.locator('[data-inspector="selection-name"]').innerText(), /Rinse the camping kettle/)
    const statusInViewport = await page.frames()[1].evaluate(() => {
      const status = document.querySelector('[data-inspector="request-status"]') as HTMLElement | null
      const body = document.querySelector('.inspector-body') as HTMLElement | null
      const head = document.querySelector('.inspector-head') as HTMLElement | null
      if (!status || !body || !head) return { ok: false as const }
      const s = status.getBoundingClientRect()
      const b = body.getBoundingClientRect()
      const h = head.getBoundingClientRect()
      return {
        ok: true as const,
        bodyScrollTop: body.scrollTop,
        headVisible: h.height > 0 && h.top >= 0 && h.bottom <= window.innerHeight,
        statusVisible: s.height > 0 && s.top >= b.top - 1 && s.bottom <= Math.min(b.bottom, window.innerHeight) + 1
      }
    })
    assert.equal(statusInViewport.ok, true)
    if (!statusInViewport.ok) throw new Error(`missing ${widthPreset} status viewport check`)
    assert.equal(statusInViewport.bodyScrollTop, 0, `${widthPreset} top-placed status must be visible without auto-scrolling`)
    assert.equal(statusInViewport.headVisible, true, `${widthPreset} inspector header with board/node must stay visible`)
    assert.equal(statusInViewport.statusVisible, true, `${widthPreset} saved status must stay visible without clipping`)
    const savedNarrow = (await saveAsList(page))[beforeNarrowSave]
    const narrowReqPath = join(requestDirectory, `completed-${widthPreset}-kettle${CHANGE_REQUEST_SUFFIX}`)
    await writeFile(narrowReqPath, savedNarrow?.data ?? '')
    validateRequestCli(narrowReqPath, 'completed-row-kettle', 'screen-completed')
    await capture(page, `09-${widthPreset}-completed-kettle-saved.png`)
    await page.keyboard.press('Escape')
    await waitLayout(page)
    const afterEsc = await activeInfo()
    assert.ok(
      afterEsc.role === 'opinion-trigger' || afterEsc.role === 'mode-pick',
      `${widthPreset} Esc must restore focus to an active entry, got ${JSON.stringify(afterEsc)}`
    )
  }

  // 11c. More Tools -> Review Feedback clarifies disk-saved file and separate format without merging protocols
  await page.locator('button[data-width="wide"]').click()
  await ui.locator('[data-role="open-tools"]').click()
  await ui.locator('[data-tools-tab="feedback"]').click()
  await waitLayout(page)
  const feedbackHints = await page.frames()[1].evaluate(() =>
    Array.from(document.querySelectorAll('#review-feedback-heading ~ .hint')).map((el) => el.textContent?.trim() ?? '')
  )
  assert.ok(
    feedbackHints.some((line) => line.includes('磁盘已保存稿') && line.includes('.odesign-feedback.json') && line.includes('.odesign-request.json')),
    `review feedback hints must explain saved-disk target and distinct format: ${JSON.stringify(feedbackHints)}`
  )
  await page.keyboard.press('Escape')
  await waitLayout(page)
  assert.equal((await activeInfo()).role, 'open-tools', 'Esc from More Tools must restore focus to open-tools')
  assert.equal((await edits(page)).length, editsBeforeCompleted, 'Completed/kettle save checks must not applyEdit')

  const sourceStill = createHash('sha256')
    .update(Buffer.from(await Bun.file(preview.fixturePath).arrayBuffer()))
    .digest('hex')
  assert.equal(sourceStill, TODOMVC_SHA256, 'source fixture must remain unmodified')
  assert.deepEqual(pageErrors, [])
  console.log(
    `10-11. 520/680 un-scrolled full-control visibility + hit-test + real submit/cancel + Shift+Tab clear-of-header + scroll offscreen + tall-container dock + P6/P7 1280x800/520/680 Completed/kettle unified 「提修改」 & single saved status passed; Harbor unchanged. Chromium ${browser.version()}`
  )
} finally {
  await browser?.close()
  preview?.stop()
  if (requestDirectory) await rm(requestDirectory, { recursive: true, force: true })
}
