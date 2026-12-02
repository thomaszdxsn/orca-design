// Isolated Chromium check for corrupt .odesign first-open error recovery (not a white screen).
// Uses a tmp copy of the repo's synthetic task-list fixture. Does not modify the source file or user drafts.
// Host persistence is simulated; real Orca desktop loading is not this check.
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { createRequire } from 'node:module'
import { copyFile, mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import type { Browser, BrowserType, Page } from 'playwright'
import { TODOMVC_SHA256 } from '../preview/isolated-host'

const TODOMVC_PATH = fileURLToPath(new URL('../examples/todomvc-harbor.odesign', import.meta.url))
const CORRUPT_TEXT = '{"broken": true'

type Evidence = { type: 'edit' }

declare global {
  interface Window {
    evidence: Evidence[]
    __simHost: {
      replaceText(text: string): void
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

const tmp = await mkdtemp(join(tmpdir(), 'odesign-invalid-open-browser-'))
let server: Bun.Server<undefined> | undefined
let browser: Browser | undefined

async function capture(page: Page, filename: string) {
  if (!screenshotDir) return
  await page.screenshot({ path: join(screenshotDir, filename) })
}

try {
  const todoBytes = Buffer.from(await Bun.file(TODOMVC_PATH).arrayBuffer())
  const todoSha = createHash('sha256').update(todoBytes).digest('hex')
  assert.equal(todoSha, TODOMVC_SHA256, 'TodoMVC Harbor fixture SHA-256 mismatch; refusing to proceed')
  const todoText = todoBytes.toString('utf8')

  const validCopy = join(tmp, 'todomvc-harbor.odesign')
  const corruptCopy = join(tmp, 'todomvc-harbor-corrupt.odesign')
  await copyFile(TODOMVC_PATH, validCopy)
  await writeFile(corruptCopy, CORRUPT_TEXT, 'utf8')
  const sourceStill = createHash('sha256').update(Buffer.from(await Bun.file(TODOMVC_PATH).arrayBuffer())).digest('hex')
  assert.equal(sourceStill, TODOMVC_SHA256, 'source fixture must remain unmodified')

  const bundle = await Bun.build({ entrypoints: ['./editor/main.ts'], target: 'browser' })
  assert.equal(bundle.success, true, bundle.logs.join('\n'))

  let hostText = CORRUPT_TEXT
  let hostVersion = 1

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
      window.__simHost = {
        replaceText(text) {
          state = { ...state, content: { kind: 'text', text } };
        }
      };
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
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2 })
  page.setDefaultTimeout(5000)
  const pageErrors: string[] = []
  page.on('pageerror', (error: Error) => pageErrors.push(error.message))
  const ui = page.frameLocator('iframe')
  const bannerBar = ui.locator('[data-role="banner-bar"]')
  const resume = ui.locator('[data-role="resume"]')
  const stage = ui.locator('[data-role="stage"]')
  const openError = stage.locator('[data-role="open-error"]')
  const edits = () => page.evaluate(() => window.evidence.filter((item) => item.type === 'edit').length)

  await page.goto(server.url.href)
  await bannerBar.waitFor({ state: 'visible' })
  await openError.waitFor({ state: 'visible' })
  const corruptState = await page.frames()[1].evaluate(() => {
    const bannerEl = document.querySelector('[data-role="banner"]')
    const resumeEl = document.querySelector('[data-role="resume"]') as HTMLButtonElement | null
    const errorEl = document.querySelector('[data-role="open-error"]')
    const artboard = document.querySelector('.artboard')
    return {
      bannerHidden: (document.querySelector('[data-role="banner-bar"]') as HTMLElement).hidden,
      bannerTag: bannerEl?.tagName,
      bannerText: bannerEl?.textContent ?? '',
      resumeHidden: resumeEl?.hidden ?? true,
      resumeText: resumeEl?.textContent ?? '',
      errorTag: errorEl?.tagName,
      errorText: errorEl?.textContent ?? '',
      hasArtboard: Boolean(artboard),
      chromeVisible: Boolean(document.querySelector('.chrome'))
    }
  })
  assert.equal(corruptState.chromeVisible, true)
  assert.equal(corruptState.bannerHidden, false)
  assert.equal(corruptState.bannerTag, 'P')
  assert.equal(corruptState.errorTag, 'P')
  assert.match(corruptState.bannerText, /无法打开此设计稿/)
  assert.match(corruptState.bannerText, /document is not JSON/)
  assert.match(corruptState.bannerText, /重新读取文件/)
  assert.match(corruptState.bannerText, /未写入该文件/)
  assert.equal(corruptState.bannerText.includes('<'), false)
  assert.equal(corruptState.resumeHidden, false)
  assert.equal(corruptState.resumeText, '重新读取文件')
  assert.equal(corruptState.errorText, corruptState.bannerText)
  assert.equal(corruptState.hasArtboard, false)
  assert.equal(await edits(), 0)
  await capture(page, '01-corrupt-first-open.png')
  console.log('1. Corrupt first open shows plain-text validation error and reread action; no artboard, no applyEdit')

  const iframe = page.frames()[1]
  const validText = await Bun.file(validCopy).text()
  await iframe.evaluate((text) => {
    window.__simHost.replaceText(text)
  }, validText)
  await resume.click()
  await stage.locator('.artboard--v2[data-screen-id="screen-all"]').waitFor({ state: 'visible' })
  await bannerBar.waitFor({ state: 'hidden' })
  assert.equal(await openError.count(), 0)
  await stage.locator('[data-element-id="all-filter-active"]').click()
  await stage.locator('.artboard--v2[data-screen-id="screen-active"]').waitFor({ state: 'visible' })
  await stage.locator('[data-element-id="active-filter-completed"]').click()
  await stage.locator('.artboard--v2[data-screen-id="screen-completed"]').waitFor({ state: 'visible' })
  assert.equal(await edits(), 0)
  await capture(page, '02-same-session-reread-recovered.png')
  console.log('2. Same-session reread clears the error and restores TodoMVC filter navigation with zero writes')

  hostText = todoText
  hostVersion = 1
  await page.goto(server.url.href)
  await stage.locator('.artboard--v2[data-screen-id="screen-all"]').waitFor({ state: 'visible' })
  assert.equal(await bannerBar.isVisible(), false)
  await stage.locator('[data-element-id="all-filter-active"]').click()
  await stage.locator('.artboard--v2[data-screen-id="screen-active"]').waitFor({ state: 'visible' })
  await stage.locator('[data-element-id="active-filter-all"]').click()
  await stage.locator('.artboard--v2[data-screen-id="screen-all"]').waitFor({ state: 'visible' })
  assert.equal(await edits(), 0)
  assert.deepEqual(pageErrors, [])
  await capture(page, '03-valid-open-filters.png')
  console.log(`3. Valid TodoMVC open and filter navigation intact. Chromium ${browser.version()}, zero page errors, zero applyEdit`)
} finally {
  await browser?.close()
  server?.stop(true)
  await rm(tmp, { recursive: true, force: true })
}
