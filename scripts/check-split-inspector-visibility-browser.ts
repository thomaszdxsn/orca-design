// Isolated Chromium check for narrow split inspector visibility (must not cover the selected canvas node).
// Uses a tmp copy of the repo's synthetic task-list fixture. Does not modify the source file or user drafts.
// Host persistence is simulated; real Orca desktop loading is not this check.
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { createRequire } from 'node:module'
import { copyFile, mkdir, mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import type { Browser, BrowserType, Page } from 'playwright'
import { TODOMVC_SHA256 } from '../preview/isolated-host'

const TODOMVC_PATH = fileURLToPath(new URL('../examples/todomvc-harbor.odesign', import.meta.url))

type Evidence = { type: 'edit' }

declare global {
  interface Window {
    evidence: Evidence[]
  }
}

type SelectionGeometry = {
  inspectorPosition: string
  inspectorOverflowY: string
  inspectorTop: number
  inspectorHeight: number
  stageTop: number
  stageBottom: number
  stageHeight: number
  kettleTop: number
  kettleBottom: number
  kettleHeight: number
  kettleDensity: string | null
  kettlePadding: string | null
  kettleGap: string | null
  overlapInspector: boolean
  visibleHeightInStage: number
  pageScrollY: number
  stageScrollY: number
}

const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT_MODULE ?? 'playwright') as {
  chromium: BrowserType
}

const screenshotDir = process.env.SCREENSHOT_DIR
if (screenshotDir) {
  await mkdir(screenshotDir, { recursive: true })
}

const tmp = await mkdtemp(join(tmpdir(), 'odesign-split-inspector-browser-'))
let server: Bun.Server<undefined> | undefined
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

async function selectionGeometry(page: Page): Promise<SelectionGeometry> {
  return page.frames()[1].evaluate(() => {
    const stage = document.querySelector('[data-role="stage"]') as HTMLElement
    const inspector = document.querySelector('[data-role="inspector"]') as HTMLElement
    const body = inspector.querySelector('.inspector-body') as HTMLElement | null
    const kettle = document.querySelector('[data-element-id="all-row-kettle"]') as HTMLElement
    const stageRect = stage.getBoundingClientRect()
    const insRect = inspector.getBoundingClientRect()
    const kettleRect = kettle.getBoundingClientRect()
    const overlapInspector = !(
      kettleRect.bottom <= insRect.top + 0.5 ||
      kettleRect.top >= insRect.bottom - 0.5 ||
      kettleRect.right <= insRect.left + 0.5 ||
      kettleRect.left >= insRect.right - 0.5
    )
    const visibleHeightInStage = Math.max(
      0,
      Math.min(kettleRect.bottom, stageRect.bottom) - Math.max(kettleRect.top, stageRect.top)
    )
    return {
      inspectorPosition: getComputedStyle(inspector).position,
      inspectorOverflowY: body ? getComputedStyle(body).overflowY : '',
      inspectorTop: insRect.top,
      inspectorHeight: insRect.height,
      stageTop: stageRect.top,
      stageBottom: stageRect.bottom,
      stageHeight: stageRect.height,
      kettleTop: kettleRect.top,
      kettleBottom: kettleRect.bottom,
      kettleHeight: kettleRect.height,
      kettleDensity: kettle.getAttribute('data-density'),
      kettlePadding: kettle.getAttribute('data-padding'),
      kettleGap: kettle.getAttribute('data-gap'),
      overlapInspector,
      visibleHeightInStage,
      pageScrollY: document.documentElement.scrollTop + document.body.scrollTop,
      stageScrollY: stage.scrollTop
    }
  })
}

function assertKettleVisible(geo: SelectionGeometry, label: string) {
  assert.notEqual(geo.inspectorPosition, 'fixed', `${label}: inspector must not overlay as position:fixed`)
  assert.equal(geo.overlapInspector, false, `${label}: kettle must not intersect inspector ${JSON.stringify(geo)}`)
  assert.equal(geo.pageScrollY, 0, `${label}: must not jump the page`)
  const minVisible = Math.min(40, geo.kettleHeight, geo.stageHeight * 0.35)
  assert.ok(
    geo.visibleHeightInStage + 0.5 >= minVisible,
    `${label}: kettle must occupy a visible slice of the stage, got ${JSON.stringify(geo)}`
  )
  if (geo.kettleHeight <= geo.stageHeight - 4) {
    assert.ok(
      geo.kettleTop + 0.5 >= geo.stageTop && geo.kettleBottom - 0.5 <= geo.stageBottom,
      `${label}: compact kettle row must sit fully inside the stage, got ${JSON.stringify(geo)}`
    )
  } else {
    assert.ok(
      geo.kettleTop <= geo.stageTop + 16,
      `${label}: oversized target should keep its top in the stage, got ${JSON.stringify(geo)}`
    )
  }
}

try {
  const todoBytes = Buffer.from(await Bun.file(TODOMVC_PATH).arrayBuffer())
  const todoSha = createHash('sha256').update(todoBytes).digest('hex')
  assert.equal(todoSha, TODOMVC_SHA256, 'TodoMVC Harbor fixture SHA-256 mismatch; refusing to proceed')
  const todoText = todoBytes.toString('utf8')

  const validCopy = join(tmp, 'todomvc-harbor.odesign')
  await copyFile(TODOMVC_PATH, validCopy)

  const bundle = await Bun.build({ entrypoints: ['./editor/main.ts'], target: 'browser' })
  assert.equal(bundle.success, true, bundle.logs.join('\n'))

  const hostText = todoText
  const hostVersion = 1

  const parentHtml = `<!doctype html><style>html,body{margin:0;height:100%;overflow:hidden}</style><script>
    window.evidence = [];
    addEventListener('message', (e) => {
      if (e.source === document.querySelector('iframe').contentWindow && e.origin === 'null') {
        evidence.push(e.data);
      }
    });
  </script><iframe sandbox="allow-scripts" src="/frame" style="width:100%;height:100vh;border:0;display:block"></iframe>`

  function makeFrameHtml() {
    return `<!doctype html><meta charset="utf-8"><script>
      const send = (message) => parent.postMessage(message, '*');
      let state = {
        content: { kind: 'text', text: ${JSON.stringify(hostText)} },
        version: ${hostVersion},
        readOnly: false
      };
      const listeners = new Set();
      window.orca = {
        document: {
          session: async ({ decode }) => { decode(state.content); return { dispose() {} }; },
          get: async () => state,
          onDidChange: (listener) => {
            listeners.add(listener);
            listener(state);
            return () => listeners.delete(listener);
          },
          applyEdit: async () => {
            send({ type: 'edit' });
            throw new Error('Unexpected write');
          }
        },
        files: { saveAs: async () => ({ status: 'cancelled' }) }
      };
    </script><script type="module" src="/editor.js"></script>`
  }

  server = Bun.serve({
    hostname: '127.0.0.1',
    port: 0,
    fetch(request) {
      const { pathname } = new URL(request.url)
      switch (pathname) {
        case '/':
          return new Response(parentHtml, { headers: { 'Content-Type': 'text/html' } })
        case '/frame':
          return new Response(makeFrameHtml(), { headers: { 'Content-Type': 'text/html' } })
        case '/editor.js':
          return new Response(bundle.outputs[0], {
            headers: { 'Content-Type': 'text/javascript', 'Access-Control-Allow-Origin': '*' }
          })
        default:
          return new Response(null, { status: 404 })
      }
    }
  })

  browser = await chromium.launch({ executablePath: process.env.CHROMIUM_EXECUTABLE })
  const page = await browser.newPage({ viewport: { width: 680, height: 860 }, deviceScaleFactor: 2 })
  page.setDefaultTimeout(5000)
  const pageErrors: string[] = []
  page.on('pageerror', (error: Error) => pageErrors.push(error.message))

  const ui = page.frameLocator('iframe')
  const stage = ui.locator('[data-role="stage"]')
  const inspector = ui.locator('[data-role="inspector"]')
  const modePick = ui.locator('[data-role="mode-pick"]')
  const modePreview = ui.locator('[data-role="mode-preview"]')
  const kettle = stage.locator('[data-element-id="all-row-kettle"]')
  const kettleCopy = stage.locator('[data-element-id="all-row-kettle-copy"]')
  const pathKettle = inspector.locator('[data-inspector-ancestor="all-row-kettle"]')
  const edits = () => page.evaluate(() => window.evidence.filter((item) => item.type === 'edit').length)

  await page.goto(server.url.href)
  await stage.locator('.artboard--v2[data-screen-id="screen-all"]').waitFor({ state: 'visible' })

  async function pickKettleViaPath(key: 'Enter' | 'Space') {
    await modePick.click()
    await kettleCopy.click()
    await inspector.waitFor({ state: 'visible' })
    await pathKettle.waitFor({ state: 'visible' })
    await pathKettle.press(key)
    assert.match(await inspector.locator('[data-inspector="selection-name"]').innerText(), /卡片 · 任务行 · Rinse the camping k/)
    await inspector.locator('[data-inspector="card-group"]').waitFor({ state: 'visible' })
    await waitLayout(page)
  }

  async function previewDensityThenCancel(shotBefore: string, shotPreview: string, label: string) {
    const before = await selectionGeometry(page)
    assertKettleVisible(before, `${label} before`)
    assert.equal(before.kettleDensity, 'compact')
    await capture(page, shotBefore)

    await inspector.locator('[data-card-density="spacious"]').click()
    await inspector.locator('[data-inspector="card-padding"]').selectOption('xl')
    await inspector.locator('[data-inspector="card-gap"]').selectOption('lg')
    await waitLayout(page)
    const preview = await selectionGeometry(page)
    assertKettleVisible(preview, `${label} preview`)
    assert.equal(preview.kettleDensity, 'spacious')
    assert.equal(preview.kettlePadding, 'xl')
    assert.equal(preview.kettleGap, 'lg')
    assert.ok(
      preview.kettleHeight > before.kettleHeight + 8,
      `${label}: density/spacing preview must change kettle geometry (${before.kettleHeight} -> ${preview.kettleHeight})`
    )
    assert.equal(await edits(), 0, `${label}: live preview must not applyEdit`)
    assert.match(preview.inspectorOverflowY, /auto|scroll/, `${label}: inspector body stays scrollable`)
    await capture(page, shotPreview)

    const cancel = inspector.locator('[data-inspector="props-cancel"]')
    const cancelBox = await cancel.boundingBox()
    assert.ok(
      cancelBox && cancelBox.height > 8 && cancelBox.y >= 0,
      `${label}: cancel must be on screen ${JSON.stringify(cancelBox)}`
    )
    await page.frames()[1].evaluate(() => {
      const padding = document.querySelector('[data-inspector="card-padding"]') as HTMLSelectElement | null
      const gap = document.querySelector('[data-inspector="card-gap"]') as HTMLSelectElement | null
      padding?.blur()
      gap?.blur()
      const btn = document.querySelector('[data-inspector="props-cancel"]') as HTMLButtonElement | null
      if (!btn || btn.disabled) throw new Error('cancel is missing or disabled')
      btn.click()
    })
    await waitLayout(page)
    const after = await selectionGeometry(page)
    assertKettleVisible(after, `${label} cancel`)
    assert.equal(after.kettleDensity, 'compact')
    assert.equal(after.kettlePadding, 'sm')
    assert.equal(after.kettleGap, 'sm')
    assert.ok(Math.abs(after.kettleHeight - before.kettleHeight) < 3, `${label}: cancel must restore height`)
    assert.equal(await edits(), 0, `${label}: cancel must not applyEdit`)
  }

  await pickKettleViaPath('Enter')
  await previewDensityThenCancel('01-680-pick-kettle.png', '02-680-preview-spacious.png', '680×860')
  console.log('1. 680×860 pick copy → keyboard parent kettle; inspector in-flow; live density visible; cancel zero writes')

  await page.setViewportSize({ width: 520, height: 820 })
  await waitLayout(page)
  await modePreview.click()
  await pickKettleViaPath('Space')
  await previewDensityThenCancel('03-520-pick-kettle.png', '04-520-preview-spacious.png', '520×820')
  console.log('2. 520×820 pick copy → keyboard parent kettle; selection stays in canvas; cancel zero writes')

  await page.setViewportSize({ width: 1440, height: 900 })
  await waitLayout(page)
  const desktop = await selectionGeometry(page)
  assert.equal(desktop.overlapInspector, false)
  assert.ok(desktop.inspectorTop < 200, `desktop inspector should stay docked, got top=${desktop.inspectorTop}`)
  const inspectorBox = await inspector.boundingBox()
  assert.ok(
    inspectorBox && inspectorBox.x > 900 && inspectorBox.y < 200,
    `expected docked right inspector at 1440, got ${JSON.stringify(inspectorBox)}`
  )
  assert.match(await inspector.locator('[data-inspector="selection-name"]').innerText(), /卡片 · 任务行 · Rinse the camping k/)
  await capture(page, '05-1440-docked.png')

  await modePreview.click()
  assert.equal(await inspector.isVisible(), false)
  await stage.locator('[data-element-id="all-filter-active"]').click()
  await stage.locator('.artboard--v2[data-screen-id="screen-active"]').waitFor({ state: 'visible' })
  await stage.locator('[data-element-id="active-filter-completed"]').click()
  await stage.locator('.artboard--v2[data-screen-id="screen-completed"]').waitFor({ state: 'visible' })
  await stage.locator('[data-element-id="completed-filter-all"]').click()
  await stage.locator('.artboard--v2[data-screen-id="screen-all"]').waitFor({ state: 'visible' })
  assert.equal(await edits(), 0)
  assert.deepEqual(pageErrors, [])
  await capture(page, '06-1440-filters-after-pick.png')
  console.log('3. 1440 docked inspector intact; exit pick restores filter navigation; zero applyEdit')

  const sourceStill = createHash('sha256').update(Buffer.from(await Bun.file(TODOMVC_PATH).arrayBuffer())).digest('hex')
  assert.equal(sourceStill, TODOMVC_SHA256, 'source fixture must remain unmodified')
  console.log(`4. TodoMVC SHA-256 unchanged. Chromium ${browser.version()}, zero page errors, zero applyEdit`)
} finally {
  await browser?.close()
  server?.stop(true)
  await rm(tmp, { recursive: true, force: true })
}
