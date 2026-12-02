// Isolated Chromium E2E check for local static PNG screenshot embedding.
// Uses ONLY a read-only copy of the repo's synthetic task-list fixture and real PNGs captured
// from rendering that synthetic fixture in headless Chromium. Never touches user drafts/images/desktop.
// Host persistence (applyEdit / Save / reopen) and SaveAs dialogs are simulated in this harness;
// real Orca desktop loading, native Save, and native file pickers require separate authorized verification.
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { createRequire } from 'node:module'
import { copyFile, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import type { Browser, BrowserType, Locator, Page } from 'playwright'
import { isV2Document, parseDesignDocument, serializeDesignDocument } from '../editor/document'
import { encodeBytesToBase64, MAX_CANDIDATE_BYTES, MAX_IMAGE_PNG_BYTES, verifyPngBytesAsync } from '../editor/png'
import { TODOMVC_SHA256 } from '../preview/isolated-host'
import { buildCorruptIdatPng, buildTruncatedIdatPng } from './synthetic-png'

const TODOMVC_PATH = fileURLToPath(new URL('../examples/todomvc-harbor.odesign', import.meta.url))

type Evidence =
  | { type: 'edit'; baseVersion: number; text: string }
  | { type: 'save'; suggestedName: string; data: string }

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

const tmp = await mkdtemp(join(tmpdir(), 'odesign-local-png-e2e-'))
let server: Bun.Server<undefined> | undefined
let browser: Browser | undefined

async function capture(target: Locator | Page, filename: string) {
  if (!screenshotDir) return
  await target.screenshot({ path: join(screenshotDir, filename) })
}

function sha256(buf: Uint8Array | string): string {
  return createHash('sha256').update(buf).digest('hex')
}

async function waitLayout(page: Page, frameIndex = 1) {
  await page.frames()[frameIndex].evaluate(() => {
    const { promise, resolve } = Promise.withResolvers<void>()
    requestAnimationFrame(() => requestAnimationFrame(() => resolve()))
    return promise
  })
}

async function waitImagesReady(page: Page, frameIndex: number, selector: string) {
  await page.frames()[frameIndex].waitForFunction(
    (sel: string) => {
      const imgs = Array.from(document.querySelectorAll<HTMLImageElement>(sel))
      return imgs.length > 0 && imgs.every((img) => img.complete && img.naturalWidth > 0 && img.naturalHeight > 0)
    },
    selector
  )
  await waitLayout(page, frameIndex)
}

try {
  // 0. Verify frozen TodoMVC Harbor fixture SHA-256 (read-only)
  const harborBytes = new Uint8Array(await Bun.file(TODOMVC_PATH).arrayBuffer())
  assert.equal(sha256(harborBytes), TODOMVC_SHA256, 'TodoMVC Harbor SHA-256 mismatch; refusing to proceed')
  const harborText = new TextDecoder('utf-8', { fatal: true }).decode(harborBytes)
  const harborDoc = parseDesignDocument(harborText)
  assert.equal(isV2Document(harborDoc), true)
  if (!isV2Document(harborDoc)) throw new Error('expected v2 harbor')

  // Bundle real editor entry for isolated iframe
  const bundle = await Bun.build({ entrypoints: ['./editor/main.ts'], target: 'browser' })
  assert.equal(bundle.success, true, bundle.logs.join('\n'))

  let hostText = harborText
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
      window.orca = {
        document: {
          session: async ({ decode }) => { decode(state.content); return { dispose() {} }; },
          get: async () => state,
          onDidChange: (listener) => {
            listeners.add(listener);
            listener(state);
            return () => listeners.delete(listener);
          },
          applyEdit: async (edit) => {
            if (edit.baseVersion !== state.version) {
              const err = new Error('conflict'); err.code = 'conflict'; throw err;
            }
            state = { ...state, content: edit.content };
            send({ type: 'edit', baseVersion: edit.baseVersion, text: edit.content.text });
            return null;
          }
        },
        files: {
          saveAs: async (file) => {
            if (!navigator.userActivation.isActive) throw new Error('Missing save gesture');
            send({ type: 'save', suggestedName: file.suggestedName, data: file.data });
            return { status: 'saved' };
          }
        }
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

  // 1. Capture real recognizable PNG screenshots directly from synthetic TodoMVC Harbor
  const capPage = await browser.newPage({ viewport: { width: 960, height: 820 }, deviceScaleFactor: 1 })
  capPage.setDefaultTimeout(5000)
  await capPage.goto(server.url.href)
  const capStage = capPage.frameLocator('iframe').locator('[data-role="stage"]')
  await capStage.locator('.artboard--v2[data-screen-id="screen-all"]').waitFor({ state: 'visible' })

  const allShotPath = join(tmp, 'harbor-all-real.png')
  const kettleCardPath = join(tmp, 'harbor-kettle-card.png')
  const completedShotPath = join(tmp, 'harbor-completed-real.png')
  await capStage.locator('[data-element-id="all-app"]').screenshot({ path: allShotPath })
  await capStage.locator('[data-element-id="all-row-kettle"]').screenshot({ path: kettleCardPath })
  await capPage.frameLocator('iframe').locator('[data-screen-tab="screen-completed"]').click()
  await capStage.locator('.artboard--v2[data-screen-id="screen-completed"]').waitFor({ state: 'visible' })
  await capStage.locator('[data-element-id="completed-app"]').screenshot({ path: completedShotPath })
  await capPage.close()

  const allPngBytes = new Uint8Array(await readFile(allShotPath))
  const kettlePngBytes = new Uint8Array(await readFile(kettleCardPath))
  const completedPngBytes = new Uint8Array(await readFile(completedShotPath))
  const allInfo = await verifyPngBytesAsync(allPngBytes)
  const kettleInfo = await verifyPngBytesAsync(kettlePngBytes)
  const completedInfo = await verifyPngBytesAsync(completedPngBytes)
  assert.ok(allInfo.width >= 300 && allInfo.height >= 200, `unexpected all PNG dimensions: ${JSON.stringify(allInfo)}`)
  assert.ok(kettleInfo.width >= 200 && kettleInfo.height >= 30, `unexpected kettle PNG dimensions: ${JSON.stringify(kettleInfo)}`)
  assert.ok(completedInfo.width >= 300 && completedInfo.height >= 150, `unexpected completed PNG dimensions: ${JSON.stringify(completedInfo)}`)
  assert.notEqual(sha256(allPngBytes), sha256(completedPngBytes))
  console.log(
    `1. Captured real synthetic TodoMVC Harbor PNGs: all=${allInfo.width}x${allInfo.height} (${allInfo.byteLength}B), kettle=${kettleInfo.width}x${kettleInfo.height} (${kettleInfo.byteLength}B), completed=${completedInfo.width}x${completedInfo.height} (${completedInfo.byteLength}B)`
  )

  // 2. Real CLI create --png + validate + negative CLI checks
  const withPngRaw = JSON.parse(harborText) as Record<string, unknown>
  const allAppNode = ((withPngRaw.screens as { root: { children: { children: unknown[] }[] } }[])[0].root.children[0])
  allAppNode.children.splice(1, 0, {
    id: 'all-hero-shot',
    kind: 'image',
    pngRef: 'allShot',
    alt: 'TodoMVC Harbor All 列表真实截图',
    fit: 'contain',
    maxHeight: 'md',
    radius: 'sm',
    border: 'subtle',
    caption: '合成 TodoMVC Harbor All 截图'
  })
  const createInputPath = join(tmp, 'create-with-png.json')
  const designWithPngPath = join(tmp, 'harbor-with-png.odesign')
  await writeFile(createInputPath, JSON.stringify(withPngRaw, null, 2), 'utf8')

  const createProc = Bun.spawnSync([
    process.execPath,
    'scripts/odesign.ts',
    'create',
    designWithPngPath,
    '--input',
    createInputPath,
    '--png',
    `allShot=${allShotPath}`,
    '--json'
  ])
  assert.equal(createProc.exitCode, 0, createProc.stderr.toString())
  const createdJson = JSON.parse(createProc.stdout.toString()) as { imageCount: number; sha256: string }
  assert.equal(createdJson.imageCount, 1)

  const designDiskText = await readFile(designWithPngPath, 'utf8')
  assert.equal(designDiskText.includes(allShotPath), false, 'local PNG path must not leak into .odesign')
  assert.equal(designDiskText.includes('harbor-all-real.png'), false, 'local PNG filename must not leak into .odesign')
  assert.equal(designDiskText.includes('pngRef'), false, 'pngRef must not remain in .odesign')

  const valProc = Bun.spawnSync([process.execPath, 'scripts/odesign.ts', 'validate', designWithPngPath, '--json'])
  assert.equal(valProc.exitCode, 0, valProc.stderr.toString())
  assert.equal((JSON.parse(valProc.stdout.toString()) as { imageCount: number }).imageCount, 1)

  // Negative CLI checks: disguised SVG and oversized PNG must fail without writing
  const fakeSvgPng = join(tmp, 'fake-svg.png')
  await writeFile(fakeSvgPng, '<svg xmlns="http://www.w3.org/2000/svg" width="100" height="100"></svg>')
  const badSvgProc = Bun.spawnSync([
    process.execPath,
    'scripts/odesign.ts',
    'create',
    join(tmp, 'should-not-exist-svg.odesign'),
    '--input',
    createInputPath,
    '--png',
    `allShot=${fakeSvgPng}`
  ])
  assert.notEqual(badSvgProc.exitCode, 0)
  assert.equal(await Bun.file(join(tmp, 'should-not-exist-svg.odesign')).exists(), false)

  const hugePng = join(tmp, 'huge.png')
  await writeFile(hugePng, Buffer.alloc(MAX_IMAGE_PNG_BYTES + 16, 0x41))
  const badHugeProc = Bun.spawnSync([
    process.execPath,
    'scripts/odesign.ts',
    'create',
    join(tmp, 'should-not-exist-huge.odesign'),
    '--input',
    createInputPath,
    '--png',
    `allShot=${hugePng}`
  ])
  assert.notEqual(badHugeProc.exitCode, 0)
  assert.equal(await Bun.file(join(tmp, 'should-not-exist-huge.odesign')).exists(), false)
  console.log('2. Real CLI create --png, validate, and bad-format/oversized rejections passed with zero path leakage')

  // 3. Open in isolated Chromium at wide (1440x900) and narrow (520x820) viewports
  hostText = designDiskText
  hostVersion = 1

  const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1 })
  page.setDefaultTimeout(5000)
  const pageErrors: string[] = []
  const externalRequests: string[] = []
  page.on('pageerror', (error: Error) => pageErrors.push(error.message))
  page.on('request', (req) => {
    const url = req.url()
    if (!url.startsWith(server!.url.href) && !url.startsWith('data:image/png;base64,')) {
      externalRequests.push(url)
    }
  })

  await page.goto(server.url.href)
  const ui = page.frameLocator('iframe')
  const stage = ui.locator('[data-role="stage"]')
  await stage.locator('[data-element-id="all-hero-shot"] img').waitFor({ state: 'visible' })
  await waitImagesReady(page, 1, '[data-element-id="all-hero-shot"] img')
  assert.equal(await page.frames()[1].evaluate(() => self.origin), 'null')

  async function measureImage(elementId: string) {
    return page.frames()[1].evaluate((id: string) => {
      const fig = document.querySelector(`[data-element-id="${id}"]`) as HTMLElement
      const img = fig.querySelector('img') as HTMLImageElement
      const parent = fig.parentElement as HTMLElement
      const imgRect = img.getBoundingClientRect()
      const parentRect = parent.getBoundingClientRect()
      const artboard = document.querySelector('.artboard--v2') as HTMLElement
      const artboardRect = artboard.getBoundingClientRect()
      return {
        complete: img.complete,
        naturalWidth: img.naturalWidth,
        naturalHeight: img.naturalHeight,
        attrWidth: Number(img.getAttribute('width')),
        attrHeight: Number(img.getAttribute('height')),
        alt: img.alt,
        srcPrefix: img.src.slice(0, 22),
        renderedWidth: imgRect.width,
        renderedHeight: imgRect.height,
        parentRight: parentRect.right,
        imgRight: imgRect.right,
        artboardOverflowX: artboard.scrollWidth - artboardRect.width
      }
    }, elementId)
  }

  const wideGeo = await measureImage('all-hero-shot')
  assert.equal(wideGeo.complete, true)
  assert.equal(wideGeo.naturalWidth, allInfo.width)
  assert.equal(wideGeo.naturalHeight, allInfo.height)
  assert.equal(wideGeo.attrWidth, allInfo.width)
  assert.equal(wideGeo.attrHeight, allInfo.height)
  assert.equal(wideGeo.alt, 'TodoMVC Harbor All 列表真实截图')
  assert.equal(wideGeo.srcPrefix, 'data:image/png;base64,')
  assert.ok(wideGeo.renderedWidth > 120 && wideGeo.renderedHeight > 60)
  assert.ok(wideGeo.imgRight <= wideGeo.parentRight + 1, `wide image overflowed parent: ${JSON.stringify(wideGeo)}`)
  assert.ok(
    Math.abs(wideGeo.renderedWidth / wideGeo.renderedHeight - wideGeo.naturalWidth / wideGeo.naturalHeight) < 0.03,
    `wide aspect ratio distorted: ${JSON.stringify(wideGeo)}`
  )
  await capture(page, '01-editor-wide-1440.png')

  // Narrow viewport 520x820 in a clean isolated page
  const narrowPage = await browser.newPage({ viewport: { width: 520, height: 820 }, deviceScaleFactor: 1 })
  narrowPage.setDefaultTimeout(5000)
  const narrowExternalReqs: string[] = []
  const narrowPageErrors: string[] = []
  narrowPage.on('pageerror', (err: Error) => narrowPageErrors.push(err.message))
  narrowPage.on('request', (req) => {
    const url = req.url()
    if (!url.startsWith(server!.url.href) && !url.startsWith('data:image/png;base64,')) {
      narrowExternalReqs.push(url)
    }
  })
  await narrowPage.goto(server.url.href)
  await narrowPage.frameLocator('iframe').locator('[data-element-id="all-hero-shot"] img').waitFor({ state: 'visible' })
  await waitImagesReady(narrowPage, 1, '[data-element-id="all-hero-shot"] img')
  const narrowGeo = await narrowPage.frames()[1].evaluate((id: string) => {
    const fig = document.querySelector(`[data-element-id="${id}"]`) as HTMLElement
    const img = fig.querySelector('img') as HTMLImageElement
    const parent = fig.parentElement as HTMLElement
    const imgRect = img.getBoundingClientRect()
    const parentRect = parent.getBoundingClientRect()
    return {
      complete: img.complete,
      naturalWidth: img.naturalWidth,
      naturalHeight: img.naturalHeight,
      renderedWidth: imgRect.width,
      renderedHeight: imgRect.height,
      parentRight: parentRect.right,
      imgRight: imgRect.right
    }
  }, 'all-hero-shot')
  assert.equal(narrowGeo.complete, true)
  assert.equal(narrowGeo.naturalWidth, allInfo.width)
  assert.equal(narrowGeo.naturalHeight, allInfo.height)
  assert.ok(narrowGeo.imgRight <= narrowGeo.parentRight + 1, `narrow image overflowed parent: ${JSON.stringify(narrowGeo)}`)
  assert.ok(
    Math.abs(narrowGeo.renderedWidth / narrowGeo.renderedHeight - narrowGeo.naturalWidth / narrowGeo.naturalHeight) < 0.03,
    `narrow aspect ratio distorted: ${JSON.stringify(narrowGeo)}`
  )
  assert.deepEqual(narrowExternalReqs, [])
  assert.deepEqual(narrowPageErrors, [])
  await capture(narrowPage, '02-editor-narrow-520.png')
  await narrowPage.close()

  // Pick mode on image node -> check readable label & save local change request -> validate redacts pngBase64
  await ui.locator('[data-role="mode-pick"]').click()
  await stage.locator('[data-element-id="all-hero-shot"]').click()
  const inspector = ui.locator('[data-role="inspector"]')
  await inspector.waitFor({ state: 'visible' })
  assert.equal(await inspector.locator('[data-inspector="selection-name"]').innerText(), '图片 · TodoMVC Harbor All 列表真实截图')
  await inspector.locator('[data-inspector-tab="request"]').click()
  await inspector.locator('[data-inspector="request-intent"]').fill('换成 Completed 截图并追加 kettle 卡片截图')
  await inspector.locator('[data-inspector="request-save"]').click()
  await inspector.locator('[data-inspector="request-status"]').filter({ hasText: '已另存本地修改单' }).waitFor()

  const savedReqEvent = await page.evaluate(() => window.evidence.find((item) => item.type === 'save'))
  assert.ok(savedReqEvent && savedReqEvent.type === 'save')
  const reqPath = join(tmp, savedReqEvent.suggestedName)
  await writeFile(reqPath, savedReqEvent.data, 'utf8')
  const valReqProc = Bun.spawnSync([
    process.execPath,
    'scripts/odesign.ts',
    'validate',
    reqPath,
    '--against',
    designWithPngPath,
    '--json'
  ])
  assert.equal(valReqProc.exitCode, 0, valReqProc.stderr.toString())
  const valReqStdout = valReqProc.stdout.toString()
  assert.equal(valReqStdout.includes('"pngBase64Omitted": true'), true)
  assert.equal(valReqStdout.includes('iVBORw0KGgo'), false, 'validate request --json must not dump PNG base64')
  await ui.locator('[data-role="mode-preview"]').click()
  console.log('3. Isolated Chromium wide/narrow rendering, aspect ratio, pick label, and redacted request CLI passed')

  // 4. Real CLI candidate --request --png (replace + insert) -> preview, cancel, negative blocks, confirm, save, reopen
  const candPatchPath = join(tmp, 'replace-and-insert-patch.json')
  const candidatePath = join(tmp, 'replace-and-insert.odesign-candidate.json')
  await writeFile(
    candPatchPath,
    JSON.stringify(
      {
        summary: '将顶部截图替换为 Completed 真实截图，并插入 Kettle 任务卡片截图',
        operations: [
          {
            op: 'replace',
            targetId: 'all-hero-shot',
            node: {
              id: 'all-hero-shot',
              kind: 'image',
              pngRef: 'completedShot',
              alt: 'TodoMVC Harbor Completed 真实截图',
              fit: 'contain',
              maxHeight: 'md',
              radius: 'sm',
              border: 'subtle',
              caption: '替换后的 Completed 截图'
            }
          },
          {
            op: 'insert',
            parentId: 'all-app',
            index: 2,
            node: {
              id: 'all-kettle-shot',
              kind: 'image',
              pngRef: 'kettleCard',
              alt: 'Kettle 任务卡片真实截图',
              fit: 'contain',
              maxHeight: 'sm',
              radius: 'sm',
              border: 'default'
            }
          }
        ]
      },
      null,
      2
    ),
    'utf8'
  )

  const candProc = Bun.spawnSync([
    process.execPath,
    'scripts/odesign.ts',
    'candidate',
    designWithPngPath,
    candidatePath,
    '--request',
    reqPath,
    '--input',
    candPatchPath,
    '--png',
    `completedShot=${completedShotPath}`,
    '--png',
    `kettleCard=${kettleCardPath}`,
    '--json'
  ])
  assert.equal(candProc.exitCode, 0, candProc.stderr.toString())
  assert.equal(await readFile(designWithPngPath, 'utf8'), designDiskText, 'source .odesign must stay untouched')
  const candRawText = await readFile(candidatePath, 'utf8')
  assert.equal(candRawText.includes(completedShotPath), false)
  assert.equal(candRawText.includes(kettleCardPath), false)

  // Negative candidate files: wrong document, stale hash, bad PNG payload, oversized candidate
  const candObj = JSON.parse(candRawText) as Record<string, unknown>
  const wrongDocCand = join(tmp, 'wrong-doc.odesign-candidate.json')
  await writeFile(wrongDocCand, JSON.stringify({ ...candObj, documentId: 'other-design' }))
  const staleCand = join(tmp, 'stale.odesign-candidate.json')
  await writeFile(staleCand, JSON.stringify({ ...candObj, baseSha256: '0'.repeat(64) }))
  const badPngCand = join(tmp, 'bad-png.odesign-candidate.json')
  await writeFile(
    badPngCand,
    JSON.stringify({
      ...candObj,
      operations: [
        {
          op: 'replace',
          targetId: 'all-hero-shot',
          node: {
            id: 'all-hero-shot',
            kind: 'image',
            alt: '坏图片',
            width: 10,
            height: 10,
            pngBase64: Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"></svg>').toString('base64')
          }
        }
      ]
    })
  )
  const truncatedIdatCand = join(tmp, 'truncated-idat.odesign-candidate.json')
  await writeFile(
    truncatedIdatCand,
    JSON.stringify({
      ...candObj,
      operations: [
        {
          op: 'update',
          targetId: 'all-hero-shot',
          props: {
            width: 32,
            height: 24,
            pngBase64: encodeBytesToBase64(buildTruncatedIdatPng(32, 24))
          }
        }
      ]
    })
  )
  const oversizedCand = join(tmp, 'oversized.odesign-candidate.json')
  await writeFile(oversizedCand, `{"pad":"${'A'.repeat(MAX_CANDIDATE_BYTES + 64)}"}`)

  const pickFile = async (input: Locator, filePath: string) => {
    const [chooser] = await Promise.all([
      page.waitForEvent('filechooser'),
      input.click({ position: { x: 12, y: 12 } })
    ])
    await chooser.setFiles(filePath)
  }

  await ui.locator('[data-role="open-candidate"]').click()
  const candFileInput = ui.locator('[data-candidate="file"]')
  const candStatus = ui.locator('[data-candidate="status"]')
  const candCancel = ui.locator('[data-candidate="cancel"]')
  const candApply = ui.locator('[data-candidate="apply"]')

  for (const [badPath, expectedText] of [
    [wrongDocCand, '不属于当前打开的设计稿'],
    [staleCand, '已变化'],
    [badPngCand, '不受支持或格式无效'],
    [truncatedIdatCand, '像素流损坏'],
    [oversizedCand, '过大']
  ] as const) {
    await pickFile(candFileInput, badPath)
    await candStatus.filter({ hasText: expectedText }).waitFor({ state: 'visible' })
    assert.equal(await candApply.isDisabled(), true)
  }
  assert.equal(
    await page.evaluate(() => window.evidence.filter((item) => item.type === 'edit').length),
    0,
    'negative candidates must never applyEdit'
  )

  // Load valid candidate -> split preview -> verify before & after images -> cancel (0 writes)
  await pickFile(candFileInput, candidatePath)
  await candStatus.filter({ hasText: '候选已就绪' }).waitFor({ state: 'visible' })
  const diffListText = await ui.locator('[data-candidate="diff-list"]').innerText()
  assert.equal(diffListText.includes('iVBORw0KGgo'), false, 'candidate diff list must not contain PNG base64')
  assert.equal(diffListText.includes('all-hero-shot'), false, 'candidate diff list must not leak node IDs')

  await ui.locator('[data-candidate="view-split"]').click()
  await waitImagesReady(page, 1, '[data-candidate="before-stage"] img')
  await waitImagesReady(page, 1, '[data-candidate="stage"] img')
  const splitMetrics = await page.frames()[1].evaluate(() => {
    const beforeImgs = Array.from(document.querySelectorAll<HTMLImageElement>('[data-candidate="before-stage"] img'))
    const afterImgs = Array.from(document.querySelectorAll<HTMLImageElement>('[data-candidate="stage"] img'))
    return {
      before: beforeImgs.map((i) => ({ w: i.naturalWidth, h: i.naturalHeight, alt: i.alt })),
      after: afterImgs.map((i) => ({ w: i.naturalWidth, h: i.naturalHeight, alt: i.alt }))
    }
  })
  assert.deepEqual(splitMetrics.before, [
    { w: allInfo.width, h: allInfo.height, alt: 'TodoMVC Harbor All 列表真实截图' }
  ])
  assert.deepEqual(splitMetrics.after, [
    { w: completedInfo.width, h: completedInfo.height, alt: 'TodoMVC Harbor Completed 真实截图' },
    { w: kettleInfo.width, h: kettleInfo.height, alt: 'Kettle 任务卡片真实截图' }
  ])
  await waitLayout(page)
  await capture(page, '03-candidate-split-preview.png')

  await page.frames()[1].evaluate(() => {
    const body = document.querySelector('[data-role="candidate-sheet"] .sheet-body') as HTMLElement | null
    if (body) body.scrollTop = body.scrollHeight
  })
  await waitLayout(page)
  const cancelBox = await candCancel.boundingBox()
  assert.ok(cancelBox && cancelBox.height > 10 && cancelBox.y >= 0 && cancelBox.y < 900, `cancel button offscreen: ${JSON.stringify(cancelBox)}`)
  await candCancel.press('Enter')
  await candStatus.filter({ hasText: '已取消候选预览' }).waitFor({ state: 'visible' })
  assert.equal(await page.evaluate(() => window.evidence.filter((item) => item.type === 'edit').length), 0)

  // Reload valid candidate -> confirm apply -> exactly 1 versioned applyEdit -> simulate Save + reopen
  await page.frames()[1].evaluate(() => {
    const body = document.querySelector('[data-role="candidate-sheet"] .sheet-body') as HTMLElement | null
    if (body) body.scrollTop = 0
  })
  await waitLayout(page)
  await pickFile(candFileInput, candidatePath)
  await candStatus.filter({ hasText: '候选已就绪' }).waitFor({ state: 'visible' })
  await page.frames()[1].evaluate(() => {
    const body = document.querySelector('[data-role="candidate-sheet"] .sheet-body') as HTMLElement | null
    if (body) body.scrollTop = body.scrollHeight
  })
  await waitLayout(page)
  const applyBox = await candApply.boundingBox()
  assert.ok(applyBox && applyBox.height > 10 && applyBox.y >= 0 && applyBox.y < 900, `apply button offscreen: ${JSON.stringify(applyBox)}`)
  await candApply.press('Enter')
  await ui.locator('[data-role="banner"]').filter({ hasText: '候选应用到编辑缓冲' }).waitFor({ state: 'visible' })

  const edits = await page.evaluate(() => window.evidence.filter((item) => item.type === 'edit'))
  assert.equal(edits.length, 1)
  assert.equal(edits[0].type === 'edit' && edits[0].baseVersion, 1)
  const savedAfterApplyText = edits[0].type === 'edit' ? edits[0].text : ''
  const afterApplyDoc = parseDesignDocument(savedAfterApplyText)
  assert.equal(isV2Document(afterApplyDoc), true)
  if (!isV2Document(afterApplyDoc)) throw new Error('expected v2 after apply')
  // Unrelated screens remain byte-for-byte identical to original Harbor screens
  assert.deepEqual(afterApplyDoc.screens[1], harborDoc.screens[1])
  assert.deepEqual(afterApplyDoc.screens[2], harborDoc.screens[2])

  const savedHarborPath = join(tmp, 'harbor-after-confirm.odesign')
  await writeFile(savedHarborPath, savedAfterApplyText, 'utf8')

  // Simulate reopen with saved bytes
  hostText = savedAfterApplyText
  hostVersion = 2
  await page.goto(server.url.href)
  await waitImagesReady(page, 1, '[data-role="stage"] img')
  const reopenedHero = await measureImage('all-hero-shot')
  const reopenedKettle = await measureImage('all-kettle-shot')
  assert.equal(reopenedHero.naturalWidth, completedInfo.width)
  assert.equal(reopenedHero.naturalHeight, completedInfo.height)
  assert.equal(reopenedHero.alt, 'TodoMVC Harbor Completed 真实截图')
  assert.equal(reopenedKettle.naturalWidth, kettleInfo.width)
  assert.equal(reopenedKettle.naturalHeight, kettleInfo.height)
  assert.equal(reopenedKettle.alt, 'Kettle 任务卡片真实截图')
  await capture(page, '04-after-confirm-reopen.png')
  assert.deepEqual(externalRequests, [], `unexpected external requests in editor: ${JSON.stringify(externalRequests)}`)
  assert.deepEqual(pageErrors, [], `page errors in editor: ${JSON.stringify(pageErrors)}`)
  await page.close()
  console.log('4. Candidate insert+replace preview, cancel zero-write, negative blocks (incl. truncated IDAT), versioned confirm, and simulated Save/reopen passed')

  // 4b. Opening a .odesign whose PNG container/CRC is valid but IDAT pixel stream is corrupted
  // must show a plain-text error banner, render ZERO <img> elements, disable editing, and perform ZERO applyEdit.
  const corruptOpenDoc = structuredClone(afterApplyDoc)
  const firstScreenRoot = corruptOpenDoc.screens[0].root
  if ('children' in firstScreenRoot) {
    const corruptShot = {
      id: 'all-corrupt-shot',
      kind: 'image' as const,
      alt: '损坏压缩流截图',
      width: 32,
      height: 24,
      pngBase64: encodeBytesToBase64(buildCorruptIdatPng(32, 24))
    }
    firstScreenRoot.children = [corruptShot]
  }
  hostText = serializeDesignDocument(corruptOpenDoc)
  hostVersion = 3
  const badOpenPage = await browser.newPage({ viewport: { width: 1280, height: 820 }, deviceScaleFactor: 1 })
  badOpenPage.setDefaultTimeout(5000)
  const badOpenErrors: string[] = []
  badOpenPage.on('pageerror', (err: Error) => badOpenErrors.push(err.message))
  await badOpenPage.goto(server.url.href)
  const badUi = badOpenPage.frameLocator('iframe')
  await badUi.locator('[data-role="open-error"]').filter({ hasText: 'invalid_png_pixel_stream' }).waitFor({ state: 'visible' })
  assert.equal(await badUi.locator('[data-role="stage"] img').count(), 0, 'corrupt-IDAT PNG must never render an <img>')
  assert.equal(await badUi.locator('[data-role="open-candidate"]').isDisabled(), true)
  assert.equal(await badUi.locator('[data-role="mode-pick"]').isDisabled(), true)
  assert.equal(
    await badOpenPage.evaluate(() => window.evidence.filter((item) => item.type === 'edit').length),
    0,
    'corrupt-IDAT open must never applyEdit'
  )
  assert.deepEqual(badOpenErrors, [], `unexpected page errors on corrupt-IDAT open: ${JSON.stringify(badOpenErrors)}`)
  await capture(badOpenPage, '06-corrupt-idat-open-blocked.png')
  await badOpenPage.close()
  console.log('4b. Sandboxed editor rejects valid-container / corrupt-IDAT PNG on open with zero <img> and zero writes')

  // 5. Real CLI offline export (review.html + handoff.json) + zero external requests in Chromium
  const exportDir = join(tmp, 'export-harbor-png')
  const expProc = Bun.spawnSync([process.execPath, 'scripts/export-design.ts', savedHarborPath, exportDir])
  assert.equal(expProc.exitCode, 0, expProc.stderr.toString())

  const reviewHtmlPath = join(exportDir, 'review.html')
  const handoffJsonPath = join(exportDir, 'handoff.json')
  const handoffText = await readFile(handoffJsonPath, 'utf8')
  assert.equal(handoffText.includes('iVBORw0KGgo'), false, 'handoff.json must not dump PNG base64')
  assert.equal(handoffText.includes(tmp), false, 'handoff.json must not leak local paths')
  const handoffObj = JSON.parse(handoffText) as {
    source: { sha256: string }
    embeddedImages: {
      bytesIncluded: boolean
      items: { nodeId: string; width: number; height: number; pngSha256: string; alt: string; bytesIncluded: boolean }[]
    }
  }
  assert.equal(handoffObj.source.sha256, sha256(savedAfterApplyText))
  assert.equal(handoffObj.embeddedImages.bytesIncluded, false)
  assert.equal(handoffObj.embeddedImages.items.length, 2)
  assert.equal(handoffObj.embeddedImages.items[0].pngSha256, sha256(completedPngBytes))
  assert.equal(handoffObj.embeddedImages.items[1].pngSha256, sha256(kettlePngBytes))

  const reviewPage = await browser.newPage({ viewport: { width: 1200, height: 960 }, deviceScaleFactor: 1 })
  reviewPage.setDefaultTimeout(5000)
  const reviewUrl = pathToFileURL(reviewHtmlPath).href
  const reviewExternalReqs: string[] = []
  const reviewErrors: string[] = []
  reviewPage.on('pageerror', (err: Error) => reviewErrors.push(err.message))
  reviewPage.on('request', (req) => {
    const url = req.url()
    if (url !== reviewUrl && !url.startsWith('data:image/png;base64,')) {
      reviewExternalReqs.push(url)
    }
  })
  await reviewPage.goto(reviewUrl)
  await reviewPage.waitForFunction(() => {
    const imgs = Array.from(document.querySelectorAll<HTMLImageElement>('#screen-all img'))
    return imgs.length === 2 && imgs.every((img) => img.complete && img.naturalWidth > 0)
  })
  const reviewImgCheck = await reviewPage.evaluate(() =>
    Array.from(document.querySelectorAll<HTMLImageElement>('#screen-all img')).map((img) => ({
      w: img.naturalWidth,
      h: img.naturalHeight,
      alt: img.alt,
      srcPrefix: img.src.slice(0, 22)
    }))
  )
  assert.deepEqual(reviewImgCheck, [
    { w: completedInfo.width, h: completedInfo.height, alt: 'TodoMVC Harbor Completed 真实截图', srcPrefix: 'data:image/png;base64,' },
    { w: kettleInfo.width, h: kettleInfo.height, alt: 'Kettle 任务卡片真实截图', srcPrefix: 'data:image/png;base64,' }
  ])
  await capture(reviewPage, '05-offline-review-html.png')
  // Offline hash navigation still works
  await reviewPage.locator('#screen-all [data-element-id="all-filter-completed"]').click()
  await reviewPage.locator('#screen-completed').waitFor({ state: 'visible' })
  assert.deepEqual(reviewExternalReqs, [], `unexpected external requests in offline review.html: ${JSON.stringify(reviewExternalReqs)}`)
  assert.deepEqual(reviewErrors, [], `errors in offline review.html: ${JSON.stringify(reviewErrors)}`)
  await reviewPage.close()
  console.log('5. Offline review.html renders exact real PNGs with zero external requests and handoff.json has verifiable PNG SHA-256')

  // 6. Legacy image-free v1 & v2 regression + verify original Harbor fixture SHA-256 unchanged
  const legacyV2Copy = join(tmp, 'legacy-harbor.odesign')
  await copyFile(TODOMVC_PATH, legacyV2Copy)
  const legacyV2Export = join(tmp, 'export-legacy-v2')
  const legacyV2Proc = Bun.spawnSync([process.execPath, 'scripts/export-design.ts', legacyV2Copy, legacyV2Export])
  assert.equal(legacyV2Proc.exitCode, 0, legacyV2Proc.stderr.toString())
  const legacyV2Html = await readFile(join(legacyV2Export, 'review.html'), 'utf8')
  const legacyV2Handoff = JSON.parse(await readFile(join(legacyV2Export, 'handoff.json'), 'utf8')) as Record<string, unknown>
  assert.equal(legacyV2Html.includes("default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'"), true)
  assert.equal('embeddedImages' in legacyV2Handoff, false)

  const legacyV1Export = join(tmp, 'export-legacy-v1')
  const legacyV1Proc = Bun.spawnSync([process.execPath, 'scripts/export-design.ts', 'templates/two-screen.odesign', legacyV1Export])
  assert.equal(legacyV1Proc.exitCode, 0, legacyV1Proc.stderr.toString())
  const legacyV1Html = await readFile(join(legacyV1Export, 'review.html'), 'utf8')
  assert.equal(legacyV1Html.includes("default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'"), true)

  const harborBytesAfter = new Uint8Array(await Bun.file(TODOMVC_PATH).arrayBuffer())
  assert.equal(sha256(harborBytesAfter), TODOMVC_SHA256, 'TodoMVC Harbor fixture must remain untouched')
  console.log(`6. Legacy v1/v2 image-free exports unchanged and TodoMVC Harbor SHA-256 intact. Chromium ${browser.version()}`)
} finally {
  await browser?.close()
  server?.stop(true)
  await rm(tmp, { recursive: true, force: true })
}
