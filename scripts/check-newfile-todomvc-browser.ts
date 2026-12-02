// Isolated Chromium check for the new-file v2 tasks example template (not the old v1 wireframe).
// Opens the exact bytes named by orca-plugin.json newFiles[0].template in the current product editor
// inside a sandbox="allow-scripts" opaque iframe (same isolation model as isolated-host, without altering defaults).
// Also performs a narrow open+navigate check on the retained v1 templates/two-screen.odesign fixture.
// This is not a real Orca "New File" menu or native save check.
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { createRequire } from 'node:module'
import { mkdir } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import type { Browser, BrowserType, Locator, Page } from 'playwright'
import { parseDesignDocument } from '../editor/document'
import { TODOMVC_RELATIVE_PATH, TODOMVC_SHA256 } from '../preview/isolated-host'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')

type Evidence = { type: 'edit' }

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

function sha256Buffer(bytes: Uint8Array): string {
  return createHash('sha256').update(bytes).digest('hex')
}

const manifest = JSON.parse(await Bun.file(join(root, 'orca-plugin.json')).text()) as {
  id: string
  version: string
  capabilities: unknown[]
  contributes: {
    customEditors: Array<{ id: string; frame?: string }>
    newFiles: Array<{ id: string; title: string; extension: string; template: string }>
  }
}
assert.equal(manifest.id, 'design-editor')
assert.equal(manifest.version, '0.12.0')
assert.deepEqual(manifest.capabilities, [])
assert.equal(manifest.contributes.customEditors[0]?.id, 'design-editor')
assert.equal(manifest.contributes.customEditors[0]?.frame, 'isolated')
assert.equal(manifest.contributes.newFiles.length, 1)
const newFile = manifest.contributes.newFiles[0]
assert.equal(newFile?.id, 'two-screen-prototype')
assert.equal(newFile.title, 'Tasks example')
assert.equal(newFile.extension, '.odesign')
assert.equal(newFile.template, 'templates/todomvc-example.odesign')

const templatePath = join(root, newFile.template)
const templateBytes = new Uint8Array(await Bun.file(templatePath).arrayBuffer())
const templateSha = sha256Buffer(templateBytes)
const templateText = Buffer.from(templateBytes).toString('utf8')
assert.notEqual(templateSha, TODOMVC_SHA256, 'must read manifest template bytes, not default Harbor fixture')

const document = parseDesignDocument(templateText)
assert.equal(document.schemaVersion, 2)
assert.equal(document.documentId, 'todomvc-example')
assert.equal(document.name, 'Tasks example')
assert.equal(document.entryScreenId, 'screen-all')
assert.deepEqual(
  document.screens.map((screen) => screen.id),
  ['screen-all', 'screen-active', 'screen-completed']
)

const v1Path = join(root, 'templates/two-screen.odesign')
const v1Bytes = new Uint8Array(await Bun.file(v1Path).arrayBuffer())
const v1Sha = sha256Buffer(v1Bytes)
const v1Text = Buffer.from(v1Bytes).toString('utf8')
const v1Fixture = parseDesignDocument(v1Text)
assert.equal(v1Fixture.schemaVersion, 1)

const harborPath = join(root, TODOMVC_RELATIVE_PATH)
assert.equal(sha256Buffer(new Uint8Array(await Bun.file(harborPath).arrayBuffer())), TODOMVC_SHA256)

let server: Bun.Server<undefined> | undefined
let browser: Browser | undefined

async function capture(page: Page, filename: string) {
  if (!screenshotDir) return
  await page.screenshot({ path: join(screenshotDir, filename) })
}

function parentHtml(framePath: '/frame' | '/frame-v1') {
  return `<!doctype html><style>html,body{margin:0;height:100%;overflow:hidden}</style><script>
    window.evidence = [];
    addEventListener('message', (e) => {
      if (e.source === document.querySelector('iframe').contentWindow && e.origin === 'null') {
        evidence.push(e.data);
      }
    });
  </script><iframe sandbox="allow-scripts" src="${framePath}" style="width:100%;height:100vh;border:0;display:block"></iframe>`
}

function frameHtml(docText: string) {
  return `<!doctype html><meta charset="utf-8"><script>
      const send = (message) => parent.postMessage(message, '*');
      const state = {
        content: { kind: 'text', text: ${JSON.stringify(docText)} },
        version: 1,
        readOnly: false
      };
      window.orca = {
        document: {
          session: async ({ decode }) => { decode(state.content); return { dispose() {} }; },
          get: async () => state,
          onDidChange: (listener) => {
            listener(state);
            return () => {};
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

async function clickFilters(ui: ReturnType<Page['frameLocator']>, stage: Locator) {
  await stage.locator('.artboard--v2[data-screen-id="screen-all"]').waitFor({ state: 'visible' })
  assert.equal((await ui.locator('[data-role="doc-name"]').innerText()).trim(), 'Tasks example')
  await stage.getByRole('heading', { name: 'todos' }).waitFor()
  assert.equal(await stage.getByRole('heading', { name: '项目列表' }).count(), 0)
  assert.equal(await stage.locator('.artboard--v2').count(), 1)

  await stage.locator('[data-element-id="all-filter-active"]').click()
  await stage.locator('.artboard--v2[data-screen-id="screen-active"]').waitFor({ state: 'visible' })

  await stage.locator('[data-element-id="active-filter-completed"]').click()
  await stage.locator('.artboard--v2[data-screen-id="screen-completed"]').waitFor({ state: 'visible' })

  await stage.locator('[data-element-id="completed-filter-all"]').click()
  await stage.locator('.artboard--v2[data-screen-id="screen-all"]').waitFor({ state: 'visible' })
}

try {
  const bundle = await Bun.build({ entrypoints: ['./editor/main.ts'], target: 'browser' })
  assert.equal(bundle.success, true, bundle.logs.join('\n'))

  server = Bun.serve({
    hostname: '127.0.0.1',
    port: 0,
    fetch(request) {
      const { pathname } = new URL(request.url)
      switch (pathname) {
        case '/':
          return new Response(parentHtml('/frame'), { headers: { 'Content-Type': 'text/html' } })
        case '/v1':
          return new Response(parentHtml('/frame-v1'), { headers: { 'Content-Type': 'text/html' } })
        case '/frame':
          return new Response(frameHtml(templateText), { headers: { 'Content-Type': 'text/html' } })
        case '/frame-v1':
          return new Response(frameHtml(v1Text), { headers: { 'Content-Type': 'text/html' } })
        case '/editor.js':
          return new Response(bundle.outputs[0], {
            headers: { 'Content-Type': 'text/javascript', 'Access-Control-Allow-Origin': '*' }
          })
        default:
          return new Response(null, { status: 404 })
      }
    }
  })

  browser = await chromium.launch({ executablePath: process.env.CHROMIUM_EXECUTABLE, headless: true })
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2 })
  page.setDefaultTimeout(5000)
  const pageErrors: string[] = []
  page.on('pageerror', (error: Error) => pageErrors.push(error.message))
  const ui = page.frameLocator('iframe')
  const stage = ui.locator('[data-role="stage"]')
  const edits = () => page.evaluate(() => window.evidence.filter((item) => item.type === 'edit').length)

  await page.goto(server.url.href)
  assert.equal(page.url().startsWith('http://127.0.0.1:'), true)
  await clickFilters(ui, stage)
  assert.equal(await page.frames()[1].evaluate(() => self.origin), 'null')
  assert.equal(await edits(), 0)
  await capture(page, '01-desktop-1440-todomvc-example.png')
  console.log(
    `1. 1440px: manifest ${newFile.template} (SHA-256 ${templateSha}) All→Active→Completed→All, docName="Tasks example", not v1 项目列表, zero applyEdit`
  )

  await page.setViewportSize({ width: 680, height: 900 })
  await clickFilters(ui, stage)
  assert.equal(await edits(), 0)
  await capture(page, '02-narrow-680-todomvc-example.png')
  console.log('2. 680px: same filter cycle, zero applyEdit')

  // Narrow v1 fixture check: retained templates/two-screen.odesign still opens and navigates.
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.goto(new URL('/v1', server.url).href)
  await stage.locator('.artboard[data-screen-id="screen-list"]').waitFor({ state: 'visible' })
  assert.equal((await ui.locator('[data-role="doc-name"]').innerText()).trim(), 'Projects')
  await stage.getByRole('heading', { name: '项目列表' }).waitFor()
  await stage.locator('[data-element-id="list-open-alpha"]').click()
  await stage.locator('.artboard[data-screen-id="screen-detail"]').waitFor({ state: 'visible' })
  await stage.locator('[data-element-id="detail-back"]').click()
  await stage.locator('.artboard[data-screen-id="screen-list"]').waitFor({ state: 'visible' })
  assert.equal(await edits(), 0)
  assert.deepEqual(pageErrors, [])

  assert.equal(sha256Buffer(new Uint8Array(await Bun.file(templatePath).arrayBuffer())), templateSha)
  assert.equal(sha256Buffer(new Uint8Array(await Bun.file(v1Path).arrayBuffer())), v1Sha)
  assert.equal(sha256Buffer(new Uint8Array(await Bun.file(harborPath).arrayBuffer())), TODOMVC_SHA256)
  console.log(
    `3. v1 fixture templates/two-screen.odesign opens & navigates (zero applyEdit); template/v1/Harbor SHAs unchanged. Chromium ${browser.version()}, zero page errors`
  )
} finally {
  await browser?.close()
  server?.stop(true)
}
