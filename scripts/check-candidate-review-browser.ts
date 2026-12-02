// Isolated Chromium check for candidate review panel in a real split-sized viewport.
// Uses a tmp copy of the repo's synthetic task-list fixture and synthesizes the kettle-row candidate locally.
// Host persistence is simulated; real Orca desktop loading is not this check.
// Chromium accessibility snapshots here are not macOS AXPress on a real Orca desktop.
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { createRequire } from 'node:module'
import { copyFile, mkdir, mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import type { Browser, BrowserType, Locator, Page } from 'playwright'
import { TODOMVC_SHA256 } from '../preview/isolated-host'
import { createCandidateFromScreenJson } from './odesign'

const TODOMVC_PATH = fileURLToPath(new URL('../examples/todomvc-harbor.odesign', import.meta.url))
const CANDIDATE_FILE_NAME = 'todomvc-harbor-all-row-kettle.odesign-candidate.json'
const SYNTHETIC_KETTLE_PATCH = {
  targetScreenId: 'screen-all',
  summary: '强化 All 画板中 Rinse the camping kettle 任务行完成态区分：卡片用主题浅底与默认边框，Done 徽标改成功实心并加状态点。',
  operations: [
    { op: 'update', targetId: 'all-row-kettle', props: { surface: 'accent-soft', border: 'default' } },
    { op: 'update', targetId: 'all-row-kettle-mark', props: { tone: 'success', variant: 'solid', dot: true } }
  ]
}

type Evidence = { type: 'edit'; baseVersion: number; text: string }

declare global {
  interface Window {
    evidence: Evidence[]
  }
}

type CandidateGeometry = {
  viewport: { w: number; h: number }
  fileValue: string
  loadedText: string
  statusText: string
  apply: { top: number; bottom: number; height: number }
  cancel: { top: number; bottom: number; height: number }
  kettle: { top: number; bottom: number; height: number; highlighted: boolean } | null
  atlasHighlighted: boolean
  beforeCol: { hidden: boolean; x: number; y: number; w: number; h: number }
  afterCol: { hidden: boolean; x: number; y: number; w: number; h: number }
  splitVisible: boolean
  narrowAttr: string | null
  view: string | null
  screenBadge: string
  previewPressed: string | null
  pickPressed: string | null
  tabsInert: boolean
  modeInert: boolean
}

const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT_MODULE ?? 'playwright') as {
  chromium: BrowserType
}

const screenshotDir = process.env.SCREENSHOT_DIR
if (screenshotDir) {
  await mkdir(screenshotDir, { recursive: true })
}

const tmp = await mkdtemp(join(tmpdir(), 'odesign-candidate-review-browser-'))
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

async function candidateGeometry(page: Page): Promise<CandidateGeometry> {
  return page.frames()[1].evaluate(() => {
    const box = (el: Element | null) => {
      if (!el) return { hidden: true, x: 0, y: 0, w: 0, h: 0 }
      const node = el as HTMLElement
      const r = node.getBoundingClientRect()
      return { hidden: Boolean(node.hidden), x: r.x, y: r.y, w: r.width, h: r.height }
    }
    const file = document.querySelector('[data-candidate="file"]') as HTMLInputElement | null
    const loaded = document.querySelector('[data-candidate="loaded-file"]') as HTMLElement | null
    const status = document.querySelector('[data-candidate="status"]') as HTMLElement | null
    const apply = document.querySelector('[data-candidate="apply"]') as HTMLElement | null
    const cancel = document.querySelector('[data-candidate="cancel"]') as HTMLElement | null
    const afterKettle = document.querySelector('[data-candidate="stage"] [data-element-id="all-row-kettle"]') as HTMLElement | null
    const beforeKettle = document.querySelector('[data-candidate="before-stage"] [data-element-id="all-row-kettle"]') as HTMLElement | null
    const kettle = afterKettle ?? beforeKettle
    const atlas = document.querySelector('[data-candidate="stage"] [data-element-id="all-row-atlas"]')
      ?? document.querySelector('[data-candidate="before-stage"] [data-element-id="all-row-atlas"]')
    const applyRect = apply?.getBoundingClientRect()
    const cancelRect = cancel?.getBoundingClientRect()
    const kettleRect = kettle?.getBoundingClientRect()
    const splitBtn = document.querySelector('[data-candidate="view-split"]') as HTMLElement | null
    const grid = document.querySelector('[data-candidate="compare-grid"]') as HTMLElement | null
    const tabs = document.querySelector('[data-role="screen-tabs"]') as HTMLElement | null
    const mode = document.querySelector('.mode-switch') as HTMLElement | null
    return {
      viewport: { w: window.innerWidth, h: window.innerHeight },
      fileValue: file?.value ?? 'missing',
      loadedText: loaded?.hidden ? '' : (loaded?.textContent ?? ''),
      statusText: status?.textContent ?? '',
      apply: {
        top: applyRect?.top ?? -1,
        bottom: applyRect?.bottom ?? -1,
        height: applyRect?.height ?? 0
      },
      cancel: {
        top: cancelRect?.top ?? -1,
        bottom: cancelRect?.bottom ?? -1,
        height: cancelRect?.height ?? 0
      },
      kettle: kettleRect
        ? {
            top: kettleRect.top,
            bottom: kettleRect.bottom,
            height: kettleRect.height,
            highlighted: Boolean(kettle?.classList.contains('is-candidate-changed'))
          }
        : null,
      atlasHighlighted: Boolean(atlas?.classList.contains('is-candidate-changed')),
      beforeCol: box(document.querySelector('[data-candidate="before-col"]')),
      afterCol: box(document.querySelector('[data-candidate="after-col"]')),
      splitVisible: Boolean(splitBtn && !splitBtn.hidden),
      narrowAttr: grid?.getAttribute('data-narrow') ?? null,
      view: grid?.getAttribute('data-view') ?? null,
      screenBadge: document.querySelector('[data-role="screen-tabs"] [aria-current="page"]')?.textContent ?? '',
      previewPressed: document.querySelector('[data-role="mode-preview"]')?.getAttribute('aria-pressed') ?? null,
      pickPressed: document.querySelector('[data-role="mode-pick"]')?.getAttribute('aria-pressed') ?? null,
      tabsInert: Boolean(tabs?.inert),
      modeInert: Boolean(mode?.inert)
    }
  })
}

function assertActionsInViewport(geo: CandidateGeometry, label: string) {
  assert.ok(geo.apply.height > 8, `${label}: apply missing ${JSON.stringify(geo.apply)}`)
  assert.ok(geo.cancel.height > 8, `${label}: cancel missing ${JSON.stringify(geo.cancel)}`)
  assert.ok(geo.apply.top >= 0 && geo.apply.bottom <= geo.viewport.h + 0.5, `${label}: apply off viewport ${JSON.stringify(geo.apply)}`)
  assert.ok(geo.cancel.top >= 0 && geo.cancel.bottom <= geo.viewport.h + 0.5, `${label}: cancel off viewport ${JSON.stringify(geo.cancel)}`)
}

function assertKettleInView(geo: CandidateGeometry, label: string) {
  assert.ok(geo.kettle, `${label}: kettle missing`)
  const kettle = geo.kettle!
  const visible = Math.min(kettle.bottom, geo.viewport.h) - Math.max(kettle.top, 0)
  assert.ok(
    visible + 0.5 >= Math.min(36, kettle.height),
    `${label}: kettle not in editor viewport ${JSON.stringify(geo.kettle)}`
  )
}

function assertLoaded(geo: CandidateGeometry, label: string) {
  assert.equal(geo.fileValue, '', `${label}: native file value must stay empty after capture`)
  assert.match(geo.loadedText, new RegExp(CANDIDATE_FILE_NAME), `${label}: loaded name ${geo.loadedText}`)
  assert.match(geo.statusText, /候选已就绪/)
  assert.equal(geo.atlasHighlighted, false, `${label}: atlas must not be highlighted`)
}

try {
  const todoBytes = Buffer.from(await Bun.file(TODOMVC_PATH).arrayBuffer())
  const todoSha = createHash('sha256').update(todoBytes).digest('hex')
  assert.equal(todoSha, TODOMVC_SHA256, 'TodoMVC Harbor fixture SHA-256 mismatch; refusing to proceed')

  const todoCopy = join(tmp, 'todomvc-harbor.odesign')
  const candidateCopy = join(tmp, CANDIDATE_FILE_NAME)
  await copyFile(TODOMVC_PATH, todoCopy)
  await createCandidateFromScreenJson(todoCopy, candidateCopy, JSON.stringify(SYNTHETIC_KETTLE_PATCH))
  const candSha = createHash('sha256').update(Buffer.from(await Bun.file(candidateCopy).arrayBuffer())).digest('hex')

  const candObj = (await Bun.file(candidateCopy).json()) as Record<string, unknown>
  const stalePath = join(tmp, 'stale.odesign-candidate.json')
  const wrongDocPath = join(tmp, 'wrong-doc.odesign-candidate.json')
  await Bun.write(stalePath, `${JSON.stringify({ ...candObj, baseSha256: '0'.repeat(64) }, null, 2)}\n`)
  await Bun.write(wrongDocPath, `${JSON.stringify({ ...candObj, documentId: 'not-this-document' }, null, 2)}\n`)

  const bundle = await Bun.build({ entrypoints: ['./editor/main.ts'], target: 'browser' })
  assert.equal(bundle.success, true, bundle.logs.join('\n'))

  const hostText = todoBytes.toString('utf8')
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
          applyEdit: async (edit) => {
            if (edit.baseVersion !== state.version) {
              const err = new Error('conflict'); err.code = 'conflict'; throw err;
            }
            state = { ...state, content: edit.content };
            send({ type: 'edit', baseVersion: edit.baseVersion, text: edit.content.text });
            return null;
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

  const pickFile = async (input: Locator, file: string) => {
    const [chooser] = await Promise.all([
      page.waitForEvent('filechooser'),
      input.click({ position: { x: 12, y: 12 } })
    ])
    await chooser.setFiles(file)
  }
  const edits = () => page.evaluate(() => window.evidence.filter((item) => item.type === 'edit').length)

  await page.goto(server.url.href)
  const ui = page.frameLocator('iframe')
  const stage = ui.locator('[data-role="stage"]')
  const fileInput = ui.locator('[data-candidate="file"]')
  const openCandidate = ui.locator('[data-role="open-candidate"]')
  const closeCandidate = ui.locator('[data-role="close-candidate"]')
  const screenBadge = ui.locator('[data-role="screen-tabs"] [aria-current="page"]')
  await stage.locator('.artboard--v2[data-screen-id="screen-all"]').waitFor({ state: 'visible' })
  assert.equal(await screenBadge.innerText(), 'All')

  await openCandidate.click()
  await ui.locator('[data-role="candidate-sheet"]').waitFor({ state: 'visible' })
  await pickFile(fileInput, candidateCopy)
  await ui.locator('[data-candidate="status"]').filter({ hasText: '候选已就绪' }).waitFor()
  await waitLayout(page)
  await waitLayout(page)

  const loaded680 = await candidateGeometry(page)
  assertLoaded(loaded680, '680 load')
  assertActionsInViewport(loaded680, '680 load')
  assertKettleInView(loaded680, '680 after')
  assert.equal(loaded680.kettle?.highlighted, true, '680: kettle must be highlighted in after view')
  assert.equal(loaded680.splitVisible, false, '680: split control must hide in favor of before/after toggle')
  assert.equal(loaded680.beforeCol.hidden, true)
  assert.equal(loaded680.afterCol.hidden, false)
  assert.equal(loaded680.tabsInert, true)
  assert.equal(loaded680.modeInert, true)
  assert.equal(loaded680.screenBadge, 'All')
  assert.equal(loaded680.previewPressed, 'true')
  assert.equal(await edits(), 0)
  await capture(page, '01-680-after.png')

  await ui.locator('[data-candidate="view-before"]').click()
  await waitLayout(page)
  const before680 = await candidateGeometry(page)
  assertActionsInViewport(before680, '680 before')
  assertKettleInView(before680, '680 before')
  assert.equal(before680.view, 'before')
  assert.equal(before680.afterCol.hidden, true)
  assert.equal(before680.beforeCol.hidden, false)
  assert.equal(before680.splitVisible, false)
  assert.ok(
    Math.abs((before680.kettle?.top ?? 0) - (loaded680.kettle?.top ?? 0)) < 48,
    `680 toggle must keep kettle in the same slot, after=${loaded680.kettle?.top} before=${before680.kettle?.top}`
  )
  assert.equal(await edits(), 0)
  await capture(page, '02-680-before.png')

  await ui.locator('[data-candidate="view-after"]').click()
  await waitLayout(page)
  const afterAgain = await candidateGeometry(page)
  assertKettleInView(afterAgain, '680 after toggle back')
  assert.equal(afterAgain.kettle?.highlighted, true)
  assert.equal(afterAgain.atlasHighlighted, false)

  await page.frames()[1].evaluate(() => {
    document.querySelector<HTMLButtonElement>('[data-screen-tab="screen-active"]')?.click()
    document.querySelector<HTMLButtonElement>('[data-role="mode-pick"]')?.click()
  })
  await waitLayout(page)
  const locked = await candidateGeometry(page)
  assert.equal(locked.screenBadge, 'All', 'candidate open must not switch background artboard to Active')
  assert.equal(locked.previewPressed, 'true')
  assert.equal(locked.pickPressed, 'false')
  const activeFocused = await page.frames()[1].evaluate(() => {
    const tab = document.querySelector<HTMLButtonElement>('[data-screen-tab="screen-active"]')
    tab?.focus()
    return document.activeElement === tab
  })
  assert.equal(activeFocused, false, 'Active tab must not take focus while candidate sheet is open')
  assert.equal(await edits(), 0)

  const canvasFilterFocus = await page.frames()[1].evaluate(() => {
    const btn = document.querySelector('[data-role="stage-wrap"] [data-element-id="all-filter-active"]') as HTMLElement | null
    if (!btn) return 'missing'
    btn.focus()
    return document.activeElement === btn ? 'focused' : 'blocked'
  })
  assert.equal(canvasFilterFocus, 'blocked', 'background Active 3 must not take focus while candidate is open')
  const cancelRole = await page.frameLocator('iframe').locator('[data-role="candidate-sheet"]').getByRole('button', { name: '取消候选' }).count()
  const applyRole = await page.frameLocator('iframe').locator('[data-role="candidate-sheet"]').getByRole('button', { name: '确认应用' }).count()
  assert.ok(cancelRole >= 1 && applyRole >= 1, 'candidate apply/cancel must stay in the accessibility tree')

  await ui.locator('[data-candidate="file"]').focus()
  let tabbedIntoBackground = false
  let tabbedIntoCandidate = false
  for (let i = 0; i < 40; i++) {
    await page.keyboard.press('Tab')
    const focus = await page.frames()[1].evaluate(() => {
      const el = document.activeElement
      if (!(el instanceof HTMLElement)) return { background: false, candidate: false }
      const inSheet = Boolean(el.closest('[data-role="candidate-sheet"]'))
      const inWrap = Boolean(el.closest('[data-role="stage-wrap"]'))
      return { background: inWrap && !inSheet, candidate: inSheet }
    })
    if (focus.background) tabbedIntoBackground = true
    if (focus.candidate) tabbedIntoCandidate = true
  }
  assert.equal(tabbedIntoBackground, false, 'Tab must not land on the covered canvas')
  assert.equal(tabbedIntoCandidate, true, 'Tab must still reach candidate controls')
  assert.equal(await screenBadge.innerText(), 'All')
  assert.equal(await edits(), 0)

  await ui.locator('[data-candidate="cancel"]').click()
  await ui.locator('[data-candidate="status"]').filter({ hasText: '已取消候选预览' }).waitFor()
  assert.equal(await edits(), 0)
  assert.equal(await ui.locator('[data-candidate="loaded-file"]').isVisible(), false)

  await pickFile(fileInput, stalePath)
  await ui.locator('[data-candidate="status"]').filter({ hasText: '不是生成此候选时的版本' }).waitFor()
  assert.equal(await ui.locator('[data-candidate="apply"]').isDisabled(), true)
  assert.equal(await ui.locator('[data-candidate="loaded-file"]').isVisible(), false)
  assert.equal(await edits(), 0)

  await pickFile(fileInput, wrongDocPath)
  await ui.locator('[data-candidate="status"]').filter({ hasText: '不属于当前打开的设计稿' }).waitFor()
  assert.equal(await ui.locator('[data-candidate="apply"]').isDisabled(), true)
  assert.equal(await edits(), 0)

  await pickFile(fileInput, candidateCopy)
  await ui.locator('[data-candidate="status"]').filter({ hasText: '候选已就绪' }).waitFor()
  await page.keyboard.press('Escape')
  await ui.locator('[data-role="candidate-sheet"]').waitFor({ state: 'hidden' })
  assert.equal(await screenBadge.innerText(), 'All')
  assert.equal(await edits(), 0)

  await openCandidate.click()
  await ui.locator('[data-role="candidate-sheet"]').waitFor({ state: 'visible' })
  await pickFile(fileInput, candidateCopy)
  await ui.locator('[data-candidate="status"]').filter({ hasText: '候选已就绪' }).waitFor()
  await pickFile(fileInput, candidateCopy)
  await ui.locator('[data-candidate="status"]').filter({ hasText: '候选已就绪' }).waitFor()
  assert.match(await ui.locator('[data-candidate="loaded-file"]').innerText(), /todomvc-harbor-all-row-kettle/)
  await closeCandidate.click()
  await ui.locator('[data-role="candidate-sheet"]').waitFor({ state: 'hidden' })
  assert.equal(await screenBadge.innerText(), 'All')
  await ui.locator('[data-screen-tab="screen-active"]').click()
  assert.equal(await screenBadge.innerText(), 'Active')
  await ui.locator('[data-screen-tab="screen-all"]').click()
  assert.equal(await screenBadge.innerText(), 'All')
  assert.equal(await edits(), 0)
  console.log('1. 680×860: same-slot before/after, actions in viewport, loaded filename, chrome+canvas lock, cancel/stale/wrong zero writes')

  await page.setViewportSize({ width: 520, height: 820 })
  await openCandidate.click()
  await ui.locator('[data-role="candidate-sheet"]').waitFor({ state: 'visible' })
  await pickFile(fileInput, candidateCopy)
  await ui.locator('[data-candidate="status"]').filter({ hasText: '候选已就绪' }).waitFor()
  await waitLayout(page)
  await waitLayout(page)
  const loaded520 = await candidateGeometry(page)
  assertLoaded(loaded520, '520 load')
  assertActionsInViewport(loaded520, '520 load')
  assertKettleInView(loaded520, '520 after')
  assert.equal(loaded520.splitVisible, false)
  assert.equal(loaded520.beforeCol.hidden, true)
  await capture(page, '03-520-after.png')
  await ui.locator('[data-candidate="view-before"]').click()
  await waitLayout(page)
  const before520 = await candidateGeometry(page)
  assertKettleInView(before520, '520 before')
  assert.ok(
    Math.abs((before520.kettle?.top ?? 0) - (loaded520.kettle?.top ?? 0)) < 48,
    `520 toggle must keep kettle in the same slot`
  )
  await capture(page, '04-520-before.png')
  await ui.locator('[data-candidate="cancel"]').click()
  await closeCandidate.click()
  assert.equal(await edits(), 0)
  console.log('2. 520×820: same-slot toggle, actions reachable, kettle locatable, zero writes')

  await page.setViewportSize({ width: 1440, height: 900 })
  await waitLayout(page)
  await openCandidate.click()
  await pickFile(fileInput, candidateCopy)
  await ui.locator('[data-candidate="status"]').filter({ hasText: '候选已就绪' }).waitFor()
  await ui.locator('[data-candidate="view-split"]').click()
  await ui.locator('[data-candidate="before-stage"] .artboard--v2').waitFor({ state: 'visible' })
  await waitLayout(page)
  const split1440 = await candidateGeometry(page)
  assertLoaded(split1440, '1440 split')
  assertActionsInViewport(split1440, '1440 split')
  assert.equal(split1440.splitVisible, true)
  assert.equal(split1440.beforeCol.hidden, false)
  assert.equal(split1440.afterCol.hidden, false)
  assert.ok(
    split1440.afterCol.x > split1440.beforeCol.x + split1440.beforeCol.w * 0.4,
    `1440 split must sit side by side, before=${JSON.stringify(split1440.beforeCol)} after=${JSON.stringify(split1440.afterCol)}`
  )
  assert.equal(split1440.kettle?.highlighted, true)
  assert.equal(split1440.atlasHighlighted, false)
  await capture(page, '05-1440-split.png')
  assert.equal(await edits(), 0)

  await ui.locator('[data-candidate="apply"]').click()
  await ui.locator('[data-role="candidate-sheet"]').waitFor({ state: 'hidden' })
  assert.equal(await edits(), 1)
  const appliedKettle = stage.locator('[data-element-id="all-row-kettle"]')
  await appliedKettle.waitFor({ state: 'visible' })
  assert.equal(await appliedKettle.getAttribute('data-surface'), 'accent-soft')
  assert.equal(await stage.locator('[data-element-id="all-row-kettle-mark"]').getAttribute('data-variant'), 'solid')
  assert.equal(await stage.locator('[data-element-id="all-row-atlas-mark"]').getAttribute('data-variant'), 'outline')
  await capture(page, '06-1440-applied.png')
  console.log('3. 1440×900 real side-by-side split; apply uses version write gate once')

  const sourceStill = createHash('sha256').update(Buffer.from(await Bun.file(TODOMVC_PATH).arrayBuffer())).digest('hex')
  const candStill = createHash('sha256').update(Buffer.from(await Bun.file(candidateCopy).arrayBuffer())).digest('hex')
  assert.equal(sourceStill, TODOMVC_SHA256, 'source fixture must remain unmodified')
  assert.equal(candStill, candSha, 'synthesized candidate file must remain unmodified')
  assert.deepEqual(pageErrors, [])
  console.log(`4. Fixtures unchanged. Chromium ${browser.version()}, page errors 0, applyEdit only on confirm`)
} finally {
  await browser?.close()
  server?.stop(true)
  await rm(tmp, { recursive: true, force: true })
}
