// Isolated Chromium regression for v2 canvas picking.
// Synthetic fixtures only. Not a real Orca desktop / Bot session.
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { createRequire } from 'node:module'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Browser, BrowserType, Locator } from 'playwright'
import { CANDIDATE_SCHEMA_VERSION } from '../editor/candidate'
import {
  SCHEMA_VERSION_V2,
  serializeDesignDocument,
  type DesignDocumentV2
} from '../editor/document'
import { threeScreenDocument } from '../editor/fixture'

type Evidence = { type: 'edit' }
declare global {
  interface Window {
    evidence: Evidence[]
    __simHost: { pushExternal(text: string): void }
  }
}

const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT_MODULE ?? 'playwright') as {
  chromium: BrowserType
}

const tokens: DesignDocumentV2['tokens'] = {
  colors: {
    canvas: '#F6F7F9',
    surface: '#FFFFFF',
    surfaceMuted: '#F1F3F6',
    text: '#0F172A',
    textMuted: '#475569',
    border: '#E2E8F0',
    accent: '#2563EB',
    onAccent: '#FFFFFF'
  }
}

function pickCanvasV2(): DesignDocumentV2 {
  return {
    schemaVersion: SCHEMA_VERSION_V2,
    documentId: 'pick-canvas-v2',
    name: '点选合成稿',
    entryScreenId: 'screen-list',
    tokens,
    screens: [
      {
        id: 'screen-list',
        name: '项目列表',
        root: {
          id: 'list-root',
          kind: 'stack',
          padding: 'lg',
          gap: 'md',
          children: [
            { id: 'list-title', kind: 'heading', text: '项目列表', level: 1 },
            {
              id: 'list-card',
              kind: 'card',
              label: '状态卡片',
              density: 'spacious',
              padding: 'xl',
              gap: 'md',
              children: [
                {
                  id: 'list-card-inner',
                  kind: 'stack',
                  label: '卡片内层',
                  gap: 'xs',
                  children: [{ id: 'list-card-copy', kind: 'text', text: '卡片内说明文案', size: 'md' }]
                }
              ]
            },
            {
              id: 'list-card-b',
              kind: 'card',
              label: '状态卡片',
              density: 'comfortable',
              padding: 'md',
              gap: 'sm',
              children: [{ id: 'list-card-b-copy', kind: 'text', text: '另一张卡片内说明', size: 'md' }]
            },
            {
              id: 'list-open',
              kind: 'button',
              text: '打开详情',
              variant: 'primary',
              icon: 'arrow-right',
              targetScreenId: 'screen-detail'
            },
            {
              id: 'list-nav-detail',
              kind: 'nav-item',
              text: '去详情',
              icon: 'flag',
              targetScreenId: 'screen-detail'
            }
          ]
        }
      },
      {
        id: 'screen-detail',
        name: '项目详情',
        root: {
          id: 'detail-root',
          kind: 'stack',
          padding: 'lg',
          gap: 'md',
          children: [
            { id: 'detail-title', kind: 'heading', text: '项目详情', level: 1 },
            {
              id: 'detail-nav-list',
              kind: 'nav-item',
              text: '回列表',
              icon: 'layers',
              targetScreenId: 'screen-list'
            },
            {
              id: 'detail-back',
              kind: 'button',
              text: '返回列表',
              icon: 'arrow-left',
              targetScreenId: 'screen-list'
            }
          ]
        }
      }
    ]
  }
}

const tmp = await mkdtemp(join(tmpdir(), 'odesign-v2-pick-browser-'))
let server: Bun.Server<undefined> | undefined
let browser: Browser | undefined

try {
  const v2 = pickCanvasV2()
  const v2Bytes = serializeDesignDocument(v2)
  const v1Bytes = serializeDesignDocument(threeScreenDocument())
  const sha256 = createHash('sha256').update(v2Bytes).digest('hex')
  const candidatePath = join(tmp, 'list-copy.odesign-candidate.json')
  await Bun.write(candidatePath, `${JSON.stringify({
    schemaVersion: CANDIDATE_SCHEMA_VERSION,
    documentId: v2.documentId,
    baseSha256: sha256,
    targetScreenId: 'screen-list',
    summary: '把卡片内说明改得更短（点选独立性合成）',
    operations: [{ op: 'update', targetId: 'list-card-copy', props: { text: '更短说明' } }]
  }, null, 2)}\n`)

  const bundle = await Bun.build({ entrypoints: ['./editor/main.ts'], target: 'browser' })
  assert.equal(bundle.success, true, bundle.logs.join('\n'))

  const parent = `<!doctype html><script>
    window.evidence = [];
    addEventListener('message', (e) => {
      if (e.source === document.querySelector('iframe').contentWindow && e.origin === 'null') evidence.push(e.data);
    });
  </script><iframe sandbox="allow-scripts" src="/frame" style="width:100%;height:96vh;border:0"></iframe>`

  const frame = `<!doctype html><meta charset="utf-8"><script>
    const send = (message) => parent.postMessage(message, '*');
    let state = { content: { kind: 'text', text: ${JSON.stringify(v2Bytes)} }, version: 3, readOnly: false };
    const listeners = new Set();
    window.__simHost = {
      pushExternal(text) {
        state = { content: { kind: 'text', text }, version: state.version + 1, readOnly: state.readOnly };
        for (const listener of listeners) listener(state);
      }
    };
    window.orca = {
      document: {
        session: async ({ decode }) => { decode(state.content); return { dispose() {} }; },
        get: async () => state,
        onDidChange: (listener) => { listeners.add(listener); listener(state); return () => listeners.delete(listener); },
        applyEdit: async () => { send({ type: 'edit' }); throw Error('Unexpected write'); }
      },
      files: { saveAs: async () => ({ status: 'cancelled' }) }
    };
  </script><script type="module" src="/editor.js"></script>`

  server = Bun.serve({
    hostname: '127.0.0.1',
    port: 0,
    fetch(request) {
      const { pathname } = new URL(request.url)
      switch (pathname) {
        case '/': return new Response(parent, { headers: { 'Content-Type': 'text/html' } })
        case '/frame': return new Response(frame, { headers: { 'Content-Type': 'text/html' } })
        case '/editor.js': return new Response(bundle.outputs[0], {
          headers: { 'Content-Type': 'text/javascript', 'Access-Control-Allow-Origin': '*' }
        })
        default: return new Response(null, { status: 404 })
      }
    }
  })

  browser = await chromium.launch({ executablePath: process.env.CHROMIUM_EXECUTABLE })
  const page = await browser.newPage({ viewport: { width: 1280, height: 900 } })
  page.setDefaultTimeout(5000)
  const pageErrors: string[] = []
  page.on('pageerror', (error: Error) => pageErrors.push(error.message))
  await page.goto(server.url.href)
  const ui = page.frameLocator('iframe')
  const stage = ui.locator('[data-role="stage"]')
  const inspector = ui.locator('[data-role="inspector"]')
  const selectionName = inspector.locator('[data-inspector="selection-name"]')
  const modePick = ui.locator('[data-role="mode-pick"]')
  const modePreview = ui.locator('[data-role="mode-preview"]')
  const openCandidate = ui.locator('[data-role="open-candidate"]')
  const closeCandidate = ui.locator('[data-role="close-candidate"]')
  const screenTab = (name: string) => ui.getByRole('tab', { name, exact: true })
  const node = (id: string) => stage.locator(`[data-element-id="${id}"]`).first()
  const edits = () => page.evaluate(() => window.evidence.filter((item) => item.type === 'edit').length)

  const visibleText = async (locator: Locator, text: string) => {
    await locator.filter({ hasText: text }).waitFor({ state: 'visible' })
  }

  const assertHighlight = async (id: string) => {
    const info = await node(id).evaluate((el) => {
      const marked = el.classList.contains('is-selected') || el.classList.contains('pick-heading')
        ? el
        : (el.querySelector('.pick-heading.is-selected, .is-selected') ?? el)
      const cs = getComputedStyle(marked)
      return { outlineWidth: cs.outlineWidth, outlineStyle: cs.outlineStyle, className: marked.className }
    })
    assert.notEqual(info.outlineWidth, '0px', `expected visible outline on ${id}, got ${JSON.stringify(info)}`)
    assert.notEqual(info.outlineStyle, 'none', `expected outline style on ${id}, got ${JSON.stringify(info)}`)
  }

  const pickFile = async (input: Locator, file: string) => {
    const [chooser] = await Promise.all([
      page.waitForEvent('filechooser'),
      input.click({ position: { x: 12, y: 12 } })
    ])
    await chooser.setFiles(file)
  }

  await stage.locator('.artboard--v2').waitFor({ state: 'visible' })
  await modePick.click()
  assert.equal(await modePick.getAttribute('aria-pressed'), 'true')

  await node('list-card').click({ position: { x: 10, y: 10 } })
  await visibleText(selectionName, '卡片 · 状态卡片')
  await assertHighlight('list-card')
  await visibleText(ui.locator('[data-role="screen-tabs"] [aria-current="page"]'), '项目列表')

  await node('list-card-copy').click()
  await visibleText(selectionName, '文案 · 卡片内说明文案')
  await assertHighlight('list-card-copy')
  assert.equal(await inspector.locator('[data-inspector-tab="props"]').getAttribute('aria-selected'), 'true')
  await inspector.locator('[data-inspector="copy-group"]').waitFor({ state: 'visible' })
  await inspector.locator('[data-inspector="text-group"]').waitFor({ state: 'visible' })

  const path = inspector.locator('[data-inspector="selection-path"]')
  await path.waitFor({ state: 'visible' })
  const pathText = await path.innerText()
  assert.match(pathText, /容器/)
  assert.match(pathText, /卡片 · 状态卡片/)
  assert.match(pathText, /容器 · 卡片内层/)
  assert.match(pathText, /文案 · 卡片内说明文案/)
  assert.doesNotMatch(pathText, /list-card|list-root|pick-canvas-v2|schemaVersion|[a-f0-9]{32}/)
  const ancestorButtons = path.locator('button[data-inspector-ancestor]')
  assert.equal(await ancestorButtons.count(), 3)
  await path.locator('[data-inspector-ancestor="list-card"]').click()
  await visibleText(selectionName, '卡片 · 状态卡片')
  await assertHighlight('list-card')
  assert.equal(await inspector.locator('[data-inspector-tab="props"]').getAttribute('aria-selected'), 'true')
  assert.equal(await inspector.locator('[data-inspector="card-group"]').isVisible(), true)
  assert.equal(await edits(), 0)

  await node('list-card-copy').click()
  await visibleText(selectionName, '文案 · 卡片内说明文案')
  await path.locator('[data-inspector-ancestor="list-card"]').press('Enter')
  await visibleText(selectionName, '卡片 · 状态卡片')
  await assertHighlight('list-card')
  assert.equal(await edits(), 0)

  await node('list-card-copy').click()
  await path.locator('[data-inspector-ancestor="list-card"]').press('Space')
  await visibleText(selectionName, '卡片 · 状态卡片')
  await assertHighlight('list-card')

  await node('list-card-b-copy').click()
  await visibleText(selectionName, '文案 · 另一张卡片内说明')
  await path.locator('[data-inspector-ancestor="list-card-b"]').click()
  await visibleText(selectionName, '卡片 · 状态卡片')
  await assertHighlight('list-card-b')
  const cardASelected = await node('list-card').evaluate((el) => el.classList.contains('is-selected'))
  assert.equal(cardASelected, false, 'duplicate card label must not select the other card')
  assert.equal(await edits(), 0)

  await node('list-card-copy').click()
  await path.locator('[data-inspector-ancestor="list-root"]').click()
  await visibleText(selectionName, '容器')
  await assertHighlight('list-root')
  assert.equal(await path.isVisible(), false, 'root container has no selectable parent')
  assert.equal(await inspector.locator('[data-inspector-tab="request"]').getAttribute('aria-selected'), 'true')
  await inspector.locator('[data-inspector="request-intent"]').waitFor({ state: 'visible' })
  assert.equal(await edits(), 0)

  await node('list-title').click()
  await visibleText(selectionName, '标题 · 项目列表')
  await assertHighlight('list-title')
  assert.equal(await inspector.locator('[data-inspector-tab="props"]').getAttribute('aria-selected'), 'true')
  assert.equal(await inspector.locator('[data-inspector="copy-group"]').isVisible(), true)

  await node('list-open').locator('svg').click()
  await visibleText(selectionName, '按钮 · 打开详情')
  await assertHighlight('list-open')
  assert.equal(await inspector.locator('[data-inspector-tab="props"]').getAttribute('aria-selected'), 'true')
  assert.equal(await inspector.locator('[data-inspector="copy-group"]').isVisible(), true)
  await visibleText(ui.locator('[data-role="screen-tabs"] [aria-current="page"]'), '项目列表')

  await node('list-open').locator('.od-btn-label').click()
  await visibleText(selectionName, '按钮 · 打开详情')
  await visibleText(ui.locator('[data-role="screen-tabs"] [aria-current="page"]'), '项目列表')

  await node('list-nav-detail').locator('svg').click()
  await visibleText(selectionName, '导航项 · 去详情')
  await assertHighlight('list-nav-detail')
  await visibleText(ui.locator('[data-role="screen-tabs"] [aria-current="page"]'), '项目列表')
  assert.equal(await edits(), 0)

  await openCandidate.click()
  await pickFile(ui.locator('[data-candidate="file"]'), candidatePath)
  const candStage = ui.locator('[data-candidate="stage"]')
  await candStage.getByText('更短说明').waitFor()
  await candStage.locator('[data-element-id="list-nav-detail"]').click()
  await candStage.getByRole('heading', { name: '项目详情' }).waitFor()
  await ui.locator('[data-candidate="cancel"]').click()
  await closeCandidate.click()
  await visibleText(ui.locator('[data-role="screen-tabs"] [aria-current="page"]'), '项目列表')
  await visibleText(selectionName, '导航项 · 去详情')
  assert.equal(await edits(), 0)

  await modePreview.click()
  assert.equal(await modePreview.getAttribute('aria-pressed'), 'true')
  await node('list-open').locator('svg').click()
  await visibleText(ui.locator('[data-role="screen-tabs"] [aria-current="page"]'), '项目详情')
  await stage.getByRole('heading', { name: '项目详情' }).waitFor()
  await node('detail-nav-list').locator('svg').click()
  await visibleText(ui.locator('[data-role="screen-tabs"] [aria-current="page"]'), '项目列表')
  assert.equal(await edits(), 0)

  await modePick.click()
  await node('list-card').click({ position: { x: 10, y: 10 } })
  await visibleText(selectionName, '卡片 · 状态卡片')
  await screenTab('项目详情').click()
  await visibleText(ui.locator('[data-role="screen-tabs"] [aria-current="page"]'), '项目详情')
  assert.equal(await inspector.isVisible(), false)
  await screenTab('项目列表').click()

  await node('list-card').click({ position: { x: 10, y: 10 } })
  await visibleText(selectionName, '卡片 · 状态卡片')
  await page.frames()[1].evaluate((text) => window.__simHost.pushExternal(text), v2Bytes)
  await visibleText(selectionName, '卡片 · 状态卡片')
  await assertHighlight('list-card')

  await page.frames()[1].evaluate((text) => window.__simHost.pushExternal(text), v1Bytes)
  await stage.locator('.artboard:not(.artboard--v2)').waitFor({ state: 'visible' })
  assert.equal(await inspector.isVisible(), false)
  await modePreview.click()
  await modePick.click()
  await stage.getByRole('heading', { name: '项目列表' }).click()
  await visibleText(selectionName, '标题 · 项目列表')
  await assertHighlight('list-title')
  assert.equal(await inspector.locator('[data-inspector="selection-path"]').isVisible(), false)
  assert.equal(await inspector.locator('[data-inspector-tab="props"]').getAttribute('aria-selected'), 'true')
  assert.equal(await inspector.locator('[data-inspector="copy-group"]').isVisible(), true)
  await stage.getByRole('button', { name: '打开 Alpha', exact: true }).click()
  await visibleText(selectionName, '按钮 · 打开 Alpha')
  assert.equal(await inspector.locator('[data-inspector="copy-group"]').isVisible(), true)
  await visibleText(ui.locator('[data-role="screen-tabs"] [aria-current="page"]'), '项目列表')
  await modePreview.click()
  await stage.getByRole('button', { name: '打开 Alpha', exact: true }).click()
  await stage.getByRole('heading', { name: '项目 Alpha' }).waitFor()
  await visibleText(ui.locator('[data-role="screen-tabs"] [aria-current="page"]'), '项目详情')
  assert.equal(await edits(), 0)
  assert.deepEqual(pageErrors, [])
  console.log('v2 pick: card/text/heading/button/nav SVG, layer path parent pick, duplicate labels, no fake v1 parents, no jump while picking, zero applyEdit, exit restores nav, v1 heading/button intact')
} finally {
  await browser?.close()
  server?.stop()
  await rm(tmp, { recursive: true, force: true })
}
