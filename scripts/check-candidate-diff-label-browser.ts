// Isolated Chromium check for kind-aware candidate summaries: labels
// badge variant as 徽标外观, not 按钮样式. Uses the default isolated host
// (real editor/main.ts, 127.0.0.1, sandbox="allow-scripts") with the repo's
// examples/todomvc-harbor.odesign fixture and a synthetic kettle/Done patch
// candidate generated in a unique temp directory. Cancel must be zero-write.
import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { createHash } from 'node:crypto'
import { createRequire } from 'node:module'
import { copyFile, mkdir, mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'
import type { Browser, BrowserType, Locator, Page } from 'playwright'
import {
  startIsolatedPreview,
  TODOMVC_SHA256,
  sha256Text,
  type IsolatedPreviewServer
} from '../preview/isolated-host'
import { createCandidateFromScreenJson } from './odesign'

const execFileAsync = promisify(execFile)
const ODESIGN_SCRIPT = fileURLToPath(new URL('./odesign.ts', import.meta.url))
const SYNTHETIC_KETTLE_PATCH = {
  targetScreenId: 'screen-all',
  summary: '强化 All 画板中 Rinse the camping kettle 任务行完成态区分：卡片用主题浅底与默认边框，Done 徽标改成功实心并加状态点。',
  operations: [
    { op: 'update', targetId: 'all-row-kettle', props: { surface: 'accent-soft', border: 'default' } },
    { op: 'update', targetId: 'all-row-kettle-mark', props: { tone: 'success', variant: 'solid', dot: true } }
  ]
}
const EXPECTED_DIFF_DESCRIPTIONS = [
  '调整「任务行 · Rinse the camping kett」：表面层级 浅底表面 → 主题浅底，边框 细线 → 默认',
  '调整「Done」：色调 中性 → 成功，徽标外观 描边 → 实心，状态圆点 默认 → 开启'
]

type Evidence = { type: string; baseVersion?: number; text?: string }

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
const tmp = await mkdtemp(join(tmpdir(), 'odesign-candidate-diff-label-'))
let preview: IsolatedPreviewServer | undefined
let browser: Browser | undefined

function sha256(bytes: Uint8Array): string {
  return createHash('sha256').update(bytes).digest('hex')
}

async function capture(page: Page, filename: string) {
  if (!screenshotDir) return
  await page.screenshot({ path: join(screenshotDir, filename) })
}

try {
  preview = await startIsolatedPreview({ repoRoot, hostname: '127.0.0.1', port: 0 })
  assert.equal(preview.fixtureSha256, TODOMVC_SHA256, 'TodoMVC Harbor fixture SHA-256 mismatch; refusing to proceed')
  assert.equal(sha256Text(preview.originalText), TODOMVC_SHA256)

  const sourceCopy = join(tmp, 'todomvc-harbor.odesign')
  const candidateCopy = join(tmp, 'todomvc-harbor-all-row-kettle.odesign-candidate.json')
  await copyFile(preview.fixturePath, sourceCopy)
  await createCandidateFromScreenJson(sourceCopy, candidateCopy, JSON.stringify(SYNTHETIC_KETTLE_PATCH))
  assert.equal(sha256(new Uint8Array(await readFile(sourceCopy))), TODOMVC_SHA256)

  const cli = await execFileAsync(
    process.env.BUN ?? 'bun',
    [ODESIGN_SCRIPT, 'validate', candidateCopy, '--against', sourceCopy, '--json'],
    { encoding: 'utf8' }
  )
  const cliPayload = JSON.parse(cli.stdout) as { changeDescriptions?: string[] }
  const cliDescriptions = cliPayload.changeDescriptions ?? []
  assert.deepEqual(cliDescriptions, EXPECTED_DIFF_DESCRIPTIONS)
  assert.equal(cliDescriptions.some((line) => /按钮样式/.test(line)), false)
  console.log('1. CLI validate --against: Done badge summary matches literal 徽标外观 描边 → 实心, not 按钮样式')

  browser = await chromium.launch({
    executablePath: process.env.CHROMIUM_EXECUTABLE,
    headless: true
  })
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2 })
  page.setDefaultTimeout(8000)
  const pageErrors: string[] = []
  page.on('pageerror', (error: Error) => pageErrors.push(error.message))

  const pickFile = async (input: Locator, file: string) => {
    const [chooser] = await Promise.all([
      page.waitForEvent('filechooser'),
      input.click({ position: { x: 12, y: 12 } })
    ])
    await chooser.setFiles(file)
  }
  const editsCount = () => page.evaluate(() => window.evidence.filter((item) => item.type === 'edit').length)

  await page.goto(preview.url)
  assert.equal(page.url().startsWith('http://127.0.0.1:'), true)
  const ui = page.frameLocator('[data-role="preview-frame"]')
  await ui.locator('[data-role="stage"] .artboard--v2').waitFor({ state: 'visible' })
  assert.equal(await page.frames()[1].evaluate(() => self.origin), 'null')

  await ui.locator('[data-role="open-candidate"]').click()
  await ui.locator('[data-role="candidate-sheet"]').waitFor({ state: 'visible' })
  await pickFile(ui.locator('[data-candidate="file"]'), candidateCopy)
  await ui.locator('[data-candidate="status"]').filter({ hasText: '候选已就绪' }).waitFor()

  const uiDescriptions = await ui.locator('[data-candidate="diff-list"] li').allInnerTexts()
  assert.deepEqual(uiDescriptions, EXPECTED_DIFF_DESCRIPTIONS)
  assert.deepEqual(uiDescriptions, cliDescriptions)
  assert.equal(uiDescriptions.some((line) => /按钮样式/.test(line)), false)
  await capture(page, '01-1440-candidate-badge-summary.png')
  assert.equal(await editsCount(), 0)
  console.log('2. 1440 candidate preview matches literal expected summary & CLI; no 按钮样式')

  await page.setViewportSize({ width: 520, height: 820 })
  const narrowDescriptions = await ui.locator('[data-candidate="diff-list"] li').allInnerTexts()
  assert.deepEqual(narrowDescriptions, EXPECTED_DIFF_DESCRIPTIONS)
  assert.equal(narrowDescriptions.some((line) => /按钮样式/.test(line)), false)
  await capture(page, '02-520-candidate-badge-summary.png')
  assert.equal(await editsCount(), 0)
  console.log('3. 520 narrow candidate review keeps 徽标外观 summary and split-safe layout; applyEdit=0')

  await page.setViewportSize({ width: 1440, height: 900 })
  await ui.locator('[data-candidate="cancel"]').click()
  await ui.locator('[data-candidate="status"]').filter({ hasText: '已取消候选预览，未修改当前内容。' }).waitFor()
  assert.equal(await editsCount(), 0)
  await capture(page, '03-1440-candidate-cancel.png')
  console.log('4. cancel candidate: applyEdit count stays 0')

  assert.deepEqual(pageErrors, [])
  assert.equal(sha256(new Uint8Array(await readFile(preview.fixturePath))), TODOMVC_SHA256)
  console.log(`Candidate diff-label checks passed in Chromium ${browser.version()}; repo fixture SHA unchanged`)
} finally {
  await browser?.close()
  preview?.stop()
  await rm(tmp, { recursive: true, force: true })
}
