// Isolated Chromium check for offline review.html title + :target board nav.
// Uses a tmp copy of the frozen TodoMVC Harbor fixture. Does not modify the source file.
// Optional: SCREENSHOT_DIR=/path/to/dir saves PNG visual evidence outside the run package.
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { createRequire } from 'node:module'
import { execFile } from 'node:child_process'
import { copyFile, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { promisify } from 'node:util'
import type { Browser, BrowserType, Page } from 'playwright'
import { serializeDesignDocument, validateDesignDocument } from '../editor/document'
import { buildDesignExport } from '../editor/export'
import { encodePngBase64 } from '../editor/png'
import { buildSyntheticPng } from './synthetic-png'

const execFileAsync = promisify(execFile)
const TODOMVC_PATH = fileURLToPath(new URL('../examples/todomvc-harbor.odesign', import.meta.url))
const TODOMVC_SHA256 = '2e5af1b98ca21b6612416886808b11cb036e49e001364a09822faeb1c288144b'
const BASELINE_HANDOFF_SHA256 = 'f2bc671ab261fe4b90b59f0998ad9f54446b35394755c71732858b5db1f07fc5'
const EXPORT_SCRIPT = fileURLToPath(new URL('./export-design.ts', import.meta.url))

const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT_MODULE ?? 'playwright') as {
  chromium: BrowserType
}

const screenshotDir = process.env.SCREENSHOT_DIR
if (screenshotDir) {
  await mkdir(screenshotDir, { recursive: true })
}

const tmp = await mkdtemp(join(tmpdir(), 'odesign-offline-review-nav-'))
let browser: Browser | undefined

async function capture(page: Page, filename: string) {
  if (!screenshotDir) return
  await page.screenshot({ path: join(screenshotDir, filename), fullPage: true })
}

async function visibleScreen(page: Page): Promise<string> {
  const id = await page.locator('.artboard:visible').getAttribute('data-screen-id')
  assert.ok(id, 'expected one visible artboard')
  return id
}

async function navFontWeight(page: Page, href: string): Promise<number> {
  const weight = await page.locator(`.review-nav a[href="${href}"]`).evaluate((el) => getComputedStyle(el).fontWeight)
  return Number(weight)
}

async function assertNavNotOverlaying(page: Page) {
  const chrome = await page.locator('.review-chrome').boundingBox()
  const board = await page.locator('.artboard:visible').boundingBox()
  assert.ok(chrome && board, 'chrome and artboard must have boxes')
  assert.ok(chrome.y + chrome.height <= board.y + 0.5, 'review chrome must not overlay the artboard')
}

try {
  const original = await readFile(TODOMVC_PATH)
  assert.equal(createHash('sha256').update(original).digest('hex'), TODOMVC_SHA256)
  const copyPath = join(tmp, 'todomvc-harbor.odesign')
  await copyFile(TODOMVC_PATH, copyPath)
  const cliOut = join(tmp, 'cli-out')
  await execFileAsync('bun', [EXPORT_SCRIPT, copyPath, cliOut])
  const shared = await buildDesignExport(original)
  const cliHtml = await readFile(join(cliOut, 'review.html'), 'utf8')
  const cliHandoff = await readFile(join(cliOut, 'handoff.json'), 'utf8')
  assert.equal(cliHtml, shared.html)
  assert.equal(cliHandoff, shared.handoff)
  assert.equal(JSON.parse(cliHandoff).source.sha256, TODOMVC_SHA256)
  assert.equal(createHash('sha256').update(cliHandoff).digest('hex'), BASELINE_HANDOFF_SHA256)
  assert.equal(/<script[\s>/]/i.test(cliHtml), false)
  assert.equal(cliHtml.includes('http://'), false)
  assert.equal(cliHtml.includes('https://'), false)
  assert.equal(createHash('sha256').update(await readFile(TODOMVC_PATH)).digest('hex'), TODOMVC_SHA256)

  const htmlUrl = pathToFileURL(join(cliOut, 'review.html')).href
  const external: string[] = []
  browser = await chromium.launch({ executablePath: process.env.CHROMIUM_EXECUTABLE })
  const context = await browser.newContext({ offline: true })
  context.on('request', (request) => {
    const url = request.url()
    if (url.startsWith('http://') || url.startsWith('https://') || url.startsWith('ws:') || url.startsWith('wss:')) {
      external.push(url)
    }
  })

  async function openReview(url: string, viewport: { width: number; height: number }): Promise<Page> {
    const page = await context.newPage()
    await page.setViewportSize(viewport)
    await page.goto(url, { waitUntil: 'domcontentloaded' })
    return page
  }

  const desktop = await openReview(htmlUrl, { width: 1440, height: 900 })
  assert.equal(await desktop.locator('script').count(), 0)
  assert.equal(await visibleScreen(desktop), 'screen-all')
  assert.equal(await desktop.locator('#screen-all').isVisible(), true)
  assert.equal(await desktop.locator('#screen-completed').isVisible(), false)
  assert.ok((await navFontWeight(desktop, '#screen-all')) >= 600)
  await assertNavNotOverlaying(desktop)
  const allBox = await desktop.locator('#screen-all').boundingBox()
  assert.ok(allBox && Math.abs(allBox.width - 720) < 1, `entry artboard width should stay 720, got ${allBox?.width}`)
  await capture(desktop, '01-desktop-1440-entry-all.png')

  await desktop.locator('.review-nav a[href="#screen-completed"]').click()
  await desktop.locator('#screen-completed').waitFor({ state: 'visible' })
  assert.equal(await visibleScreen(desktop), 'screen-completed')
  assert.equal(await desktop.locator('#screen-all').isVisible(), false)
  assert.ok((await navFontWeight(desktop, '#screen-completed')) >= 600)
  await capture(desktop, '02-desktop-1440-nav-completed.png')

  await desktop.locator('.review-nav a[href="#screen-active"]').press('Enter')
  await desktop.locator('#screen-active').waitFor({ state: 'visible' })
  assert.equal(await visibleScreen(desktop), 'screen-active')
  await capture(desktop, '03-desktop-1440-keyboard-active.png')

  await desktop.locator('.review-nav a[href="#screen-all"]').click()
  await desktop.locator('#screen-all').waitFor({ state: 'visible' })
  assert.equal(await visibleScreen(desktop), 'screen-all')
  await capture(desktop, '04-desktop-1440-nav-back-all.png')

  await desktop.locator('[data-element-id="all-filter-completed"]').click()
  await desktop.locator('#screen-completed').waitFor({ state: 'visible' })
  assert.equal(await visibleScreen(desktop), 'screen-completed')
  await desktop.goBack()
  await desktop.locator('#screen-all').waitFor({ state: 'visible' })
  assert.equal(await visibleScreen(desktop), 'screen-all')
  await desktop.close()

  const deep = await openReview(`${htmlUrl}#screen-completed`, { width: 1440, height: 900 })
  await deep.locator('#screen-completed').waitFor({ state: 'visible' })
  assert.equal(await visibleScreen(deep), 'screen-completed')
  assert.equal(await deep.locator('#screen-all').isVisible(), false)
  await capture(deep, '05-desktop-1440-deeplink-completed.png')
  await deep.close()

  const invalid = await openReview(`${htmlUrl}#not-a-screen`, { width: 1440, height: 900 })
  await invalid.locator('#screen-all').waitFor({ state: 'visible' })
  assert.equal(await visibleScreen(invalid), 'screen-all')
  assert.equal(await invalid.locator('#screen-completed').isVisible(), false)
  assert.ok((await navFontWeight(invalid, '#screen-all')) >= 600)
  await capture(invalid, '06-desktop-1440-invalid-fragment-entry.png')
  await invalid.close()

  const narrow = await openReview(htmlUrl, { width: 520, height: 820 })
  assert.equal(await visibleScreen(narrow), 'screen-all')
  await assertNavNotOverlaying(narrow)
  const navBox = await narrow.locator('.review-chrome').boundingBox()
  assert.ok(navBox && navBox.width >= 480 && navBox.width <= 520)
  await narrow.locator('.review-nav a[href="#screen-completed"]').click()
  await narrow.locator('#screen-completed').waitFor({ state: 'visible' })
  await assertNavNotOverlaying(narrow)
  await capture(narrow, '07-narrow-520-nav-completed.png')
  await narrow.locator('.review-nav a[href="#screen-active"]').press('Enter')
  await narrow.locator('#screen-active').waitFor({ state: 'visible' })
  await capture(narrow, '08-narrow-520-keyboard-active.png')
  await narrow.close()

  const pngBytes = buildSyntheticPng(44, 28, [63, 111, 106, 255])
  const { pngBase64, info } = encodePngBase64(pngBytes)
  const pngDoc = validateDesignDocument({
    schemaVersion: 2,
    documentId: 'export-img-nav-reg',
    name: '导出截图测试',
    entryScreenId: 'screen-main',
    tokens: {
      colors: {
        canvas: '#F4F1EA',
        surface: '#FFFEFB',
        surfaceMuted: '#EFEBE3',
        text: '#2C2925',
        textMuted: '#6F6A63',
        border: '#DDD6C8',
        accent: '#3F6F6A',
        onAccent: '#FFFFFF'
      }
    },
    screens: [
      {
        id: 'screen-main',
        name: '主画板',
        root: {
          id: 'main-root',
          kind: 'stack',
          children: [
            {
              id: 'shot-main',
              kind: 'image',
              alt: 'TodoMVC 实景截图',
              width: info.width,
              height: info.height,
              pngBase64
            }
          ]
        }
      }
    ]
  })
  const pngExport = await buildDesignExport(new TextEncoder().encode(serializeDesignDocument(pngDoc)))
  assert.equal(pngExport.html.includes(`src="data:image/png;base64,${pngBase64}"`), true)
  assert.equal(pngExport.handoff.includes(pngBase64), false)
  const pngHtmlPath = join(tmp, 'png-review.html')
  await writeFile(pngHtmlPath, pngExport.html)
  const pngPage = await openReview(pathToFileURL(pngHtmlPath).href, { width: 1440, height: 900 })
  await pngPage.waitForFunction(() => {
    const img = document.querySelector<HTMLImageElement>('#screen-main img')
    return Boolean(img && img.complete && img.naturalWidth > 0)
  })
  const pngCheck = await pngPage.evaluate(() => {
    const img = document.querySelector<HTMLImageElement>('#screen-main img')
    return {
      w: img?.naturalWidth,
      h: img?.naturalHeight,
      alt: img?.alt,
      srcPrefix: img?.src.slice(0, 22)
    }
  })
  assert.deepEqual(pngCheck, {
    w: 44,
    h: 28,
    alt: 'TodoMVC 实景截图',
    srcPrefix: 'data:image/png;base64,'
  })
  assert.equal(await pngPage.locator('script').count(), 0)
  assert.equal(await visibleScreen(pngPage), 'screen-main')
  await assertNavNotOverlaying(pngPage)
  await capture(pngPage, '09-png-nav-keeps-data-image.png')
  await pngPage.close()

  assert.deepEqual(external, [])
  assert.equal(createHash('sha256').update(await readFile(TODOMVC_PATH)).digest('hex'), TODOMVC_SHA256)
  console.log(`Offline review nav checks passed in Chromium ${browser.version()}; zero external requests`)
} finally {
  await browser?.close()
  await rm(tmp, { recursive: true, force: true })
}
