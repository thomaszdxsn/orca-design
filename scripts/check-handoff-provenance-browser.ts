// Isolated Chromium harness for D-HANDOFF: coding handoff provenance (optional compact provenance).
// Tests CLI + real bundled editor/main.ts export UI in an opaque sandboxed iframe (NOT real Orca desktop).
// Uses a temporary copy of examples/todomvc-harbor.odesign; never modifies the source fixture.
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { createRequire } from 'node:module'
import { copyFile, mkdir, mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import type { Browser, BrowserType, Locator } from 'playwright'
import { serializeDesignDocument } from '../editor/document'
import { threeScreenDocument } from '../editor/fixture'

type Evidence =
  | { type: 'edit' }
  | { type: 'cancel'; trusted: boolean }
  | { type: 'save'; suggestedName: string; data: string }

declare global {
  interface Window {
    evidence: Evidence[]
  }
}

const TODOMVC_PATH = fileURLToPath(new URL('../examples/todomvc-harbor.odesign', import.meta.url))
const TODOMVC_SHA256 = '2e5af1b98ca21b6612416886808b11cb036e49e001364a09822faeb1c288144b'
const LEGACY_HARBOR_HANDOFF_SHA256 = 'f2bc671ab261fe4b90b59f0998ad9f54446b35394755c71732858b5db1f07fc5'
const EXPORT_SCRIPT = fileURLToPath(new URL('./export-design.ts', import.meta.url))

const sha256 = (data: Buffer | string) => createHash('sha256').update(data).digest('hex')
const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT_MODULE ?? 'playwright') as {
  chromium: BrowserType
}

const sampleOutDir = process.env.SAMPLE_OUT_DIR
if (sampleOutDir) {
  await mkdir(sampleOutDir, { recursive: true })
}

const tmp = await mkdtemp(join(tmpdir(), 'odesign-handoff-provenance-browser-'))
let server: Bun.Server<undefined> | undefined
let browser: Browser | undefined

try {
  const harborBytes = await readFile(TODOMVC_PATH)
  assert.equal(sha256(harborBytes), TODOMVC_SHA256)
  const harborCopy = join(tmp, 'todomvc-harbor.odesign')
  await copyFile(TODOMVC_PATH, harborCopy)

  const guideText = [
    'Harbor TodoMVC 视觉规范（合成验收资料）：',
    '保持暖灰底色 #F4F1EA 与深青强调色 #3F6F6A；紧凑任务行单排展示开关与 Done 徽标。',
    'RAW_GUIDE_SENTINEL_DO_NOT_EMBED'
  ].join('\n')
  const guidePath = join(tmp, 'harbor-visual-guide.txt')
  await writeFile(guidePath, guideText, 'utf8')
  const guideSha = sha256(guideText)

  const decisionWithGuideNotesText = JSON.stringify(
    {
      schemaVersion: 1,
      sha256: TODOMVC_SHA256,
      documentId: 'todomvc-harbor-list',
      designGuide: { sha256: guideSha },
      screens: [
        {
          screenId: 'screen-all',
          requirements: ['保留底部 3 items left 计数与 All / Active / Completed 筛选切换。'],
          decision: {
            status: 'approved',
            note: 'All 主列表画板已由用户显式确认，编码 agent 按本版紧凑行与底部筛选实现。'
          }
        },
        {
          screenId: 'screen-completed',
          decision: {
            status: 'not-covered',
            note: 'Completed 批量清理交互本轮未覆盖，不得按已获批处理。'
          }
        }
      ]
    },
    null,
    2
  )
  const decisionWithGuideNotesPath = join(tmp, 'harbor-decision-guide.odesign-handoff.json')
  await writeFile(decisionWithGuideNotesPath, decisionWithGuideNotesText, 'utf8')

  const decisionNoGuideNotesText = JSON.stringify(
    {
      schemaVersion: 1,
      sha256: TODOMVC_SHA256,
      documentId: 'todomvc-harbor-list',
      screens: [
        {
          screenId: 'screen-all',
          decision: {
            status: 'approved',
            note: '仅确认 All 主列表画板，未提供外部设计规范。'
          }
        }
      ]
    },
    null,
    2
  )
  const decisionNoGuideNotesPath = join(tmp, 'harbor-decision-only.odesign-handoff.json')
  await writeFile(decisionNoGuideNotesPath, decisionNoGuideNotesText, 'utf8')

  const legacyNotesText = JSON.stringify(
    {
      schemaVersion: 1,
      sha256: TODOMVC_SHA256,
      documentId: 'todomvc-harbor-list',
      screens: [
        {
          screenId: 'screen-all',
          requirements: ['老交接仅描述需求，不包含决策与设计规范声明。']
        }
      ]
    },
    null,
    2
  )
  const legacyNotesPath = join(tmp, 'harbor-legacy.odesign-handoff.json')
  await writeFile(legacyNotesPath, legacyNotesText, 'utf8')

  const staleDesignPath = join(tmp, 'stale-whitespace.odesign')
  const staleDesignBytes = Buffer.concat([harborBytes, Buffer.from('\n')])
  await writeFile(staleDesignPath, staleDesignBytes)

  const alteredGuidePath = join(tmp, 'altered-guide.txt')
  await writeFile(alteredGuidePath, `${guideText} `, 'utf8')

  const badGuideHtmlPath = join(tmp, 'bad-guide.html')
  await writeFile(badGuideHtmlPath, '<!doctype html><script>alert(1)</script>', 'utf8')

  const badTargetNotesPath = join(tmp, 'bad-target.odesign-handoff.json')
  await writeFile(
    badTargetNotesPath,
    JSON.stringify({
      schemaVersion: 1,
      sha256: TODOMVC_SHA256,
      documentId: 'todomvc-harbor-list',
      screens: [{ screenId: 'all-row-kettle', decision: { status: 'approved' } }]
    }),
    'utf8'
  )

  // 1. CLI executions: legacy plain, legacy notes, decision+guide, decision-no-guide, guide-only (bytes-recorded)
  const cliPlainOut = join(tmp, 'cli-plain')
  const cliLegacyOut = join(tmp, 'cli-legacy')
  const cliDecisionGuideOut = join(tmp, 'cli-decision-guide')
  const cliDecisionNoGuideOut = join(tmp, 'cli-decision-no-guide')
  const cliGuideOnlyOut = join(tmp, 'cli-guide-only')

  for (const args of [
    [harborCopy, cliPlainOut],
    [harborCopy, cliLegacyOut, '--handoff-notes', legacyNotesPath],
    [harborCopy, cliDecisionGuideOut, '--handoff-notes', decisionWithGuideNotesPath, '--design-guide', guidePath],
    [harborCopy, cliDecisionNoGuideOut, '--handoff-notes', decisionNoGuideNotesPath],
    [harborCopy, cliGuideOnlyOut, '--design-guide', guidePath]
  ]) {
    const res = Bun.spawnSync([process.execPath, EXPORT_SCRIPT, ...args])
    assert.equal(res.exitCode, 0, res.stderr.toString())
  }

  const plainHtml = await readFile(join(cliPlainOut, 'review.html'), 'utf8')
  const plainHandoffText = await readFile(join(cliPlainOut, 'handoff.json'), 'utf8')
  const legacyHandoffText = await readFile(join(cliLegacyOut, 'handoff.json'), 'utf8')
  const legacyHtml = await readFile(join(cliLegacyOut, 'review.html'), 'utf8')
  const decisionGuideHandoffText = await readFile(join(cliDecisionGuideOut, 'handoff.json'), 'utf8')
  const decisionGuideHtml = await readFile(join(cliDecisionGuideOut, 'review.html'), 'utf8')
  const decisionNoGuideHandoffText = await readFile(join(cliDecisionNoGuideOut, 'handoff.json'), 'utf8')
  const decisionNoGuideHtml = await readFile(join(cliDecisionNoGuideOut, 'review.html'), 'utf8')
  const guideOnlyHandoffText = await readFile(join(cliGuideOnlyOut, 'handoff.json'), 'utf8')
  const guideOnlyHtml = await readFile(join(cliGuideOnlyOut, 'review.html'), 'utf8')

  // Legacy byte-compatibility
  assert.equal(sha256(plainHandoffText), LEGACY_HARBOR_HANDOFF_SHA256)
  assert.equal('provenance' in JSON.parse(plainHandoffText), false)
  assert.equal('provenance' in JSON.parse(legacyHandoffText), false)
  assert.equal(legacyHtml, plainHtml)
  assert.equal(decisionGuideHtml, plainHtml)
  assert.equal(decisionNoGuideHtml, plainHtml)
  assert.equal(guideOnlyHtml, plainHtml)

  // Compact provenance checks
  const decisionGuideObj = JSON.parse(decisionGuideHandoffText)
  assert.deepEqual(decisionGuideObj.provenance.designGuide, { status: 'declaration-matched', sha256: guideSha })
  assert.equal(decisionGuideHandoffText.includes('RAW_GUIDE_SENTINEL_DO_NOT_EMBED'), false)
  assert.equal(decisionGuideHandoffText.includes(tmp), false)
  assert.equal(decisionGuideHandoffText.includes('harbor-visual-guide.txt'), false)
  assert.equal(decisionGuideHandoffText.includes('--exec'), false)

  const decisionNoGuideObj = JSON.parse(decisionNoGuideHandoffText)
  assert.deepEqual(decisionNoGuideObj.provenance.designGuide, { status: 'not-provided' })
  assert.equal(decisionNoGuideObj.provenance.decisions.source, 'user-declared')

  const guideOnlyObj = JSON.parse(guideOnlyHandoffText)
  assert.deepEqual(guideOnlyObj.provenance.designGuide, { status: 'bytes-recorded', sha256: guideSha })
  assert.equal(guideOnlyObj.provenance.decisions.source, 'not-provided')

  for (const [label, args, pattern] of [
    ['whitespace-stale', [staleDesignPath, join(tmp, 'refused-stale'), '--handoff-notes', decisionWithGuideNotesPath, '--design-guide', guidePath], /原始字节摘要不同/],
    ['wrong-screen', [harborCopy, join(tmp, 'refused-target'), '--handoff-notes', badTargetNotesPath], /画板不存在：all-row-kettle/],
    ['guide-mismatch', [harborCopy, join(tmp, 'refused-guide-mismatch'), '--handoff-notes', decisionWithGuideNotesPath, '--design-guide', alteredGuidePath], /原始字节摘要不符/],
    ['html-guide', [harborCopy, join(tmp, 'refused-html-guide'), '--design-guide', badGuideHtmlPath], /不能是 HTML\/CSS/]
  ] as const) {
    const outDir = args[1]
    const proc = Bun.spawnSync([process.execPath, EXPORT_SCRIPT, ...args])
    assert.equal(proc.exitCode, 1, `${label} must fail`)
    assert.match(proc.stderr.toString(), pattern, `${label} error mismatch`)
    await assert.rejects(() => stat(outDir), { code: 'ENOENT' }, `${label} must not create destination`)
  }
  console.log('1. CLI TodoMVC Harbor legacy golden + decision with/without guide + bytes-recorded + 4 counterexamples verified')

  if (sampleOutDir) {
    await writeFile(join(sampleOutDir, 'harbor-legacy-plain.handoff.json'), plainHandoffText, 'utf8')
    await writeFile(join(sampleOutDir, 'harbor-legacy-notes.handoff.json'), legacyHandoffText, 'utf8')
    await writeFile(join(sampleOutDir, 'harbor-decision-with-guide.handoff.json'), decisionGuideHandoffText, 'utf8')
    await writeFile(join(sampleOutDir, 'harbor-decision-no-guide.handoff.json'), decisionNoGuideHandoffText, 'utf8')
    await writeFile(join(sampleOutDir, 'harbor-guide-bytes-recorded.handoff.json'), guideOnlyHandoffText, 'utf8')
  }

  // 2. Legacy v1 + synthetic consumer fixture export (no provenance emitted)
  const legacyV1Path = join(tmp, 'three-screen.odesign')
  await writeFile(legacyV1Path, serializeDesignDocument(threeScreenDocument()), 'utf8')
  const legacyV1Out = join(tmp, 'cli-v1-consumer')
  const v1Res = Bun.spawnSync([
    process.execPath,
    EXPORT_SCRIPT,
    legacyV1Path,
    legacyV1Out,
    '--design-system',
    fileURLToPath(new URL('../examples/project-colors.odesign-system.json', import.meta.url)),
    '--component-mapping',
    fileURLToPath(new URL('../examples/project-buttons.odesign-components.json', import.meta.url)),
    '--handoff-notes',
    fileURLToPath(new URL('../examples/project-detail.odesign-handoff.json', import.meta.url))
  ])
  assert.equal(v1Res.exitCode, 0, v1Res.stderr.toString())
  const consumerHandoff = await readFile(join(legacyV1Out, 'handoff.json'), 'utf8')
  assert.equal('provenance' in JSON.parse(consumerHandoff), false)

  // 3. Isolated Chromium harness for real editor/main.ts export UI (More Tools -> Export)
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
    const initial = { content: { kind: 'text', text: ${JSON.stringify(harborBytes.toString('utf8'))} }, version: 1, readOnly: false };
    window.orca = {
      document: {
        session: async ({ decode }) => { decode(initial.content); return { dispose() {} }; },
        get: async () => initial,
        onDidChange: (listener) => { listener(initial); return () => {}; },
        applyEdit: async (edit) => { send({ type: 'edit', edit }); throw Error('Unexpected write'); }
      },
      files: {
        saveAs: async (file) => {
          if (!navigator.userActivation.isActive) throw Error('Missing save gesture');
          send({ type: 'save', ...file });
          return { status: 'saved' };
        }
      }
    };
    document.addEventListener('cancel', (e) => send({ type: 'cancel', trusted: e.isTrusted }), true);
  </script><script type="module" src="/editor.js"></script>`

  const consumerHtml = `<!doctype html><meta charset="utf-8"><main></main><script type="module">
    import { mountSyntheticConsumer } from '/examples/synthetic-consumer.js';
    mountSyntheticConsumer(document.querySelector('main'), await (await fetch('/handoff.json')).json());
  </script>`

  server = Bun.serve({
    hostname: '127.0.0.1',
    port: 0,
    fetch(request) {
      const { pathname } = new URL(request.url)
      switch (pathname) {
        case '/':
          return new Response(parent, { headers: { 'Content-Type': 'text/html' } })
        case '/frame':
          return new Response(frame, { headers: { 'Content-Type': 'text/html' } })
        case '/editor.js':
          return new Response(bundle.outputs[0], {
            headers: { 'Content-Type': 'text/javascript', 'Access-Control-Allow-Origin': '*' }
          })
        case '/consumer':
          return new Response(consumerHtml, { headers: { 'Content-Type': 'text/html' } })
        case '/handoff.json':
          return new Response(consumerHandoff, { headers: { 'Content-Type': 'application/json' } })
        case '/examples/synthetic-consumer.js':
        case '/examples/synthetic-project/src/ProjectButton.js':
          return new Response(Bun.file(`.${pathname}`), { headers: { 'Content-Type': 'text/javascript' } })
        default:
          return new Response(null, { status: 404 })
      }
    }
  })

  browser = await chromium.launch({ executablePath: process.env.CHROMIUM_EXECUTABLE })
  const page = await browser.newPage({ viewport: { width: 1280, height: 900 } })
  page.setDefaultTimeout(5000)
  const pageErrors: string[] = []
  page.on('pageerror', (err: Error) => pageErrors.push(err.message))

  await page.goto(server.url.href)
  const ui = page.frameLocator('iframe')
  await ui.locator('[data-role="open-tools"]').waitFor({ state: 'visible' })
  assert.equal(await page.frames()[1].evaluate(() => self.origin), 'null')

  await ui.locator('[data-role="open-tools"]').click()
  const exportStatus = ui.locator('[data-export="selection"]')
  const diskInput = ui.getByLabel('选择已保存的 .odesign')
  const notesInput = ui.getByLabel('选择交接说明（可选）')
  const guideInput = ui.getByLabel('选择项目设计规范（可选）')
  const clearNotesButton = ui.getByRole('button', { name: '清除交接说明', exact: true })
  const clearGuideButton = ui.getByRole('button', { name: '清除设计规范', exact: true })
  const saveJsonButton = ui.getByRole('button', { name: '另存交接 JSON', exact: true })
  const saveHtmlButton = ui.getByRole('button', { name: '另存评审 HTML', exact: true })

  const visibleText = async (locator: Locator, text: string) => {
    await locator.filter({ hasText: text }).waitFor({ state: 'visible' })
  }
  const pick = async (input: Locator, file: string) => {
    const [chooser] = await Promise.all([page.waitForEvent('filechooser'), input.click({ position: { x: 12, y: 12 } })])
    await chooser.setFiles(file)
  }
  const save = async (kind: '交接 JSON' | '评审 HTML', nth: number): Promise<string> => {
    await ui.getByRole('button', { name: `另存${kind}`, exact: true }).click()
    await page.waitForFunction(
      (count: number) => window.evidence.filter((event) => event.type === 'save').length === count,
      nth
    )
    const last = await page.evaluate(() => window.evidence.filter((event) => event.type === 'save').at(-1))
    assert.ok(last?.type === 'save')
    assert.equal(last.suggestedName, kind === '交接 JSON' ? 'handoff.json' : 'review.html')
    return last.data
  }

  // Pick Harbor .odesign + guide ONLY (no notes) -> bytes-recorded, matches CLI byte-for-byte
  await pick(diskInput, harborCopy)
  await visibleText(exportStatus, '已就绪：todomvc-harbor.odesign')
  await pick(guideInput, guidePath)
  await visibleText(exportStatus, '已记录规范文件提供字节摘要')
  assert.equal(await save('交接 JSON', 1), guideOnlyHandoffText)

  // Now pick decision+guide notes -> declaration-matched, matches CLI byte-for-byte
  await pick(notesInput, decisionWithGuideNotesPath)
  await visibleText(exportStatus, '已核对规范字节与交接说明声明一致')
  assert.equal(await save('交接 JSON', 2), decisionGuideHandoffText)
  assert.equal(await save('评审 HTML', 3), decisionGuideHtml)

  // Cancel guide filechooser via real CDP cancel -> previous guide selection preserved
  const cdp = await page.context().newCDPSession(page.frames()[1]).catch(() => page.context().newCDPSession(page))
  await cdp.send('Page.setInterceptFileChooserDialog', { enabled: true, cancel: true })
  await guideInput.click({ position: { x: 12, y: 12 } })
  await page.waitForFunction(() => window.evidence.some((event) => event.type === 'cancel' && event.trusted))
  await cdp.send('Page.setInterceptFileChooserDialog', { enabled: false })
  await cdp.detach()
  assert.equal(await saveJsonButton.isDisabled(), false)
  assert.equal(await ui.locator('[data-export="guide-selection"]').textContent(), '已选设计规范：harbor-visual-guide.txt')

  // Contradictory guide blocks both saves
  await pick(guideInput, alteredGuidePath)
  await visibleText(exportStatus, '原始字节摘要不符')
  assert.equal(await saveJsonButton.isDisabled(), true)
  assert.equal(await saveHtmlButton.isDisabled(), true)

  // HTML guide blocks both saves
  await pick(guideInput, badGuideHtmlPath)
  await visibleText(exportStatus, '不能是 HTML/CSS')
  assert.equal(await saveJsonButton.isDisabled(), true)
  assert.equal(await saveHtmlButton.isDisabled(), true)

  // Clear design guide -> returns cleanly to declared-only
  await clearGuideButton.click()
  await visibleText(exportStatus, '交接 JSON 包含交接说明')
  const declaredOnlyJson = await save('交接 JSON', 4)
  assert.deepEqual(JSON.parse(declaredOnlyJson).provenance.designGuide, {
    status: 'declared-only',
    declaredSha256: guideSha
  })

  // Decision without guide -> provenance.designGuide is not-provided, matches CLI byte-for-byte
  await pick(notesInput, decisionNoGuideNotesPath)
  await visibleText(exportStatus, '交接 JSON 包含交接说明')
  assert.equal(await save('交接 JSON', 5), decisionNoGuideHandoffText)

  // Whitespace-only stale .odesign blocks both saves
  await pick(diskInput, staleDesignPath)
  await visibleText(exportStatus, '原始字节摘要不同')
  assert.equal(await saveJsonButton.isDisabled(), true)
  assert.equal(await saveHtmlButton.isDisabled(), true)

  // Re-pick clean Harbor + legacy notes -> omits provenance, matches CLI byte-for-byte
  await pick(diskInput, harborCopy)
  await pick(notesInput, legacyNotesPath)
  await visibleText(exportStatus, '交接 JSON 包含交接说明')
  assert.equal(await save('交接 JSON', 6), legacyHandoffText)
  assert.equal(await save('评审 HTML', 7), legacyHtml)

  // Clear notes -> plain baseline matches original golden SHA-256 byte-for-byte
  await clearNotesButton.click()
  await visibleText(exportStatus, '两份产物都来自此快照')
  const uiPlainJson = await save('交接 JSON', 8)
  assert.equal(uiPlainJson, plainHandoffText)
  assert.equal(sha256(uiPlainJson), LEGACY_HARBOR_HANDOFF_SHA256)

  assert.equal(await page.evaluate(() => window.evidence.some((event) => event.type === 'edit')), false)
  assert.deepEqual(pageErrors, [])
  console.log('2. Opaque iframe export UI: bytes-recorded, declaration-matched, declared-only, decision-no-guide, legacy notes & plain golden all match CLI byte-for-byte; cancel/error/stale behave cleanly')

  // 4. Offline review.html check (zero external requests, pure viewing/nav)
  const offlineContext = await browser.newContext({ offline: true })
  const external: string[] = []
  offlineContext.on('request', (req) => {
    const url = req.url()
    if (url.startsWith('http://') || url.startsWith('https://')) external.push(url)
  })
  const offlinePage = await offlineContext.newPage()
  await offlinePage.goto(pathToFileURL(join(cliDecisionGuideOut, 'review.html')).href, { waitUntil: 'domcontentloaded' })
  assert.equal(await offlinePage.locator('script').count(), 0)
  await offlinePage.locator('.review-nav a[href="#screen-completed"]').click()
  await offlinePage.locator('#screen-completed').waitFor({ state: 'visible' })
  assert.deepEqual(external, [])
  await offlineContext.close()

  // 5. Existing synthetic consumer regression on v1 handoff.json
  const consumerPage = await browser.newPage()
  await consumerPage.goto(new URL('/consumer', server.url).href)
  await consumerPage.getByRole('button', { name: '打开 Alpha' }).click()
  await consumerPage.getByRole('button', { name: '编辑项目' }).click()
  await consumerPage.getByRole('heading', { name: '编辑 Alpha' }).waitFor()
  await consumerPage.getByRole('button', { name: '返回详情' }).click()
  await consumerPage.getByRole('button', { name: '返回列表' }).click()
  await consumerPage.getByRole('heading', { name: '项目列表' }).waitFor()
  await consumerPage.close()
  console.log('3. Offline review.html pure nav + legacy synthetic-consumer.js regression passed')

  assert.equal(sha256(await readFile(TODOMVC_PATH)), TODOMVC_SHA256)
  console.log(`4. TodoMVC Harbor SHA-256 intact (${TODOMVC_SHA256}). Chromium ${browser.version()} (isolated harness, NOT real Orca desktop)`)
} finally {
  await browser?.close()
  server?.stop(true)
  await rm(tmp, { recursive: true, force: true })
}
