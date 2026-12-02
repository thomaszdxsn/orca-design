// Isolated Chromium acceptance check for D-HISTORY: manual recovery of non-conflicting
// unconfirmed inline property drafts after external version updates.
// Uses preview/isolated-host.ts (real editor/main.ts, 127.0.0.1, sandbox="allow-scripts",
// self.origin === "null") and synthetic examples/todomvc-harbor.odesign.
// Does NOT modify source fixtures, manifest, permissions, or native Orca desktop state.
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { createRequire } from 'node:module'
import { mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import type { Browser, BrowserType, Page } from 'playwright'
import {
  applyCardLayoutEdit,
  applyTextAppearanceEdit,
  findNode,
  parseDesignDocument,
  serializeDesignDocument,
  validateDesignDocument,
  type CardNode,
  type DesignDocumentV2,
  type DesignNode,
  type TextNode
} from '../editor/document'
import {
  startIsolatedPreview,
  TODOMVC_SHA256,
  sha256Text,
  type IsolatedPreviewServer
} from '../preview/isolated-host'

type Evidence = {
  type: string
  baseVersion?: number
  text?: string
  version?: number
  reason?: string
  code?: string
  readOnly?: boolean
}

declare global {
  interface Window {
    evidence: Evidence[]
  }
}

const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT_MODULE ?? 'playwright') as {
  chromium: BrowserType
}

const repoRoot = join(import.meta.dir, '..')
const screenshotDir = process.env.SCREENSHOT_DIR ?? join(repoRoot, '.orca/d-history-recovery-screenshots')
await mkdir(screenshotDir, { recursive: true })

function liveFrame(page: Page) {
  const frame = page.frame({ url: /\/frame/ })
  if (!frame) throw new Error('preview iframe not found')
  return frame
}

async function waitLayout(page: Page) {
  await liveFrame(page).evaluate(() => {
    const { promise, resolve } = Promise.withResolvers<void>()
    requestAnimationFrame(() => requestAnimationFrame(() => resolve()))
    return promise
  })
}

async function capture(page: Page, filename: string) {
  await page.screenshot({ path: join(screenshotDir, filename) })
}

async function collectEvidence(page: Page) {
  return page.evaluate(() => {
    const all = window.evidence
    return {
      total: all.length,
      edits: all.filter((item) => item.type === 'edit'),
      refused: all.filter((item) => item.type === 'edit-refused')
    }
  })
}

async function pushExternal(page: Page, nextText: string, options?: { readOnly?: boolean }) {
  await liveFrame(page).evaluate(
    ({ text, opts }) => {
      const win = window as unknown as {
        __simHost: { pushExternal(t: string, o?: { readOnly?: boolean }): void }
      }
      win.__simHost.pushExternal(text, opts)
    },
    { text: nextText, opts: options }
  )
}

async function setReadOnly(page: Page, flag: boolean) {
  await liveFrame(page).evaluate((ro) => {
    const win = window as unknown as { __simHost: { setReadOnly(next: boolean): void } }
    win.__simHost.setReadOnly(ro)
  }, flag)
}

async function replaceHostWithoutNotify(page: Page, nextText: string, options?: { readOnly?: boolean; bumpVersion?: boolean }) {
  await liveFrame(page).evaluate(
    ({ text, opts }) => {
      const win = window as unknown as {
        __simHost: { replaceHostWithoutNotify(t: string, o?: { readOnly?: boolean; bumpVersion?: boolean }): void }
      }
      win.__simHost.replaceHostWithoutNotify(text, opts)
    },
    { text: nextText, opts: options }
  )
}

async function deferGet(page: Page, count = 1) {
  await liveFrame(page).evaluate((n) => {
    const win = window as unknown as { __simHost: { deferGet(c?: number): void } }
    win.__simHost.deferGet(n)
  }, count)
}

async function pendingGetCount(page: Page) {
  return liveFrame(page).evaluate(() => {
    const win = window as unknown as { __simHost: { pendingGetCount(): number } }
    return win.__simHost.pendingGetCount()
  })
}

async function resolveNextGet(page: Page) {
  return liveFrame(page).evaluate(() => {
    const win = window as unknown as { __simHost: { resolveNextGet(): boolean } }
    return win.__simHost.resolveNextGet()
  })
}

async function readHostDoc(page: Page): Promise<{ version: number; readOnly: boolean; doc: DesignDocumentV2 }> {
  const raw = await liveFrame(page).evaluate(() => {
    const win = window as unknown as {
      __simHost: { getState(): { version: number; readOnly: boolean; content: { text: string } } }
    }
    return win.__simHost.getState()
  })
  return {
    version: raw.version,
    readOnly: raw.readOnly,
    doc: parseDesignDocument(raw.content.text) as DesignDocumentV2
  }
}

async function readUiState(page: Page) {
  return liveFrame(page).evaluate(() => {
    const q = <T extends Element>(sel: string) => document.querySelector<T>(sel)
    const bannerBar = q<HTMLElement>('[data-role="banner-bar"]')
    const bannerText = q<HTMLElement>('[data-role="banner"]')
    const bannerRecover = q<HTMLButtonElement>('[data-role="recover"]')
    const bannerResume = q<HTMLButtonElement>('[data-role="resume"]')
    const inspector = q<HTMLElement>('[data-role="inspector"]')
    const selectionSub = q<HTMLElement>('[data-inspector="selection-sub"]')
    const propsStatus = q<HTMLElement>('[data-inspector="props-status"]')
    const propsCancel = q<HTMLButtonElement>('[data-inspector="props-cancel"]')
    const propsConfirm = q<HTMLButtonElement>('[data-inspector="props-confirm"]')
    const propsRecover = q<HTMLButtonElement>('[data-inspector="props-recover"]')
    const propsResume = q<HTMLButtonElement>('[data-inspector="props-resume"]')
    const kettleCard = q<HTMLElement>('[data-element-id="all-row-kettle"]')
    const kettleCopy = q<HTMLElement>('[data-element-id="all-row-kettle-copy"]')
    const atlasCopy = q<HTMLElement>('[data-element-id="all-row-atlas-copy"]')
    const active = document.activeElement as HTMLElement | null
    return {
      bannerHidden: bannerBar?.hidden ?? true,
      bannerText: (bannerText?.textContent ?? '').trim(),
      bannerRecoverHidden: bannerRecover?.hidden ?? true,
      bannerRecoverDisabled: bannerRecover?.disabled ?? true,
      bannerResumeHidden: bannerResume?.hidden ?? true,
      inspectorHidden: inspector?.hidden ?? true,
      selectionSub: (selectionSub?.textContent ?? '').trim(),
      propsStatusText: (propsStatus?.textContent ?? '').trim(),
      propsCancelDisabled: propsCancel?.disabled ?? true,
      propsConfirmDisabled: propsConfirm?.disabled ?? true,
      propsRecoverHidden: propsRecover?.hidden ?? true,
      propsRecoverDisabled: propsRecover?.disabled ?? true,
      propsRecoverText: (propsRecover?.textContent ?? '').trim(),
      propsResumeHidden: propsResume?.hidden ?? true,
      activeTag: active?.tagName ?? '',
      activeInspector: active?.getAttribute('data-inspector') ?? '',
      activeDensity: active?.getAttribute('data-card-density') ?? '',
      stage: {
        kettleDensity: kettleCard?.getAttribute('data-density') ?? '',
        kettleSurface: kettleCard?.getAttribute('data-surface') ?? '',
        kettleBorder: kettleCard?.getAttribute('data-border') ?? '',
        kettleCopyText: (kettleCopy?.textContent ?? '').trim(),
        kettleCopyTone: kettleCopy?.getAttribute('data-tone') ?? '',
        kettleCopySize: kettleCopy?.getAttribute('data-size') ?? '',
        atlasCopyText: (atlasCopy?.textContent ?? '').trim()
      }
    }
  })
}

function mapNodes(node: DesignNode, fn: (n: DesignNode) => DesignNode | null): DesignNode | null {
  const mapped = fn(node)
  if (!mapped) return null
  if (mapped.kind === 'stack' || mapped.kind === 'grid' || mapped.kind === 'card') {
    const children: DesignNode[] = []
    for (const child of mapped.children) {
      const next = mapNodes(child, fn)
      if (next) children.push(next)
    }
    return { ...mapped, children }
  }
  return mapped
}

async function openSession(browser: Browser, url: string) {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2 })
  const page = await context.newPage()
  page.setDefaultTimeout(8000)
  const pageErrors: string[] = []
  page.on('pageerror', (error: Error) => pageErrors.push(error.message))
  await page.goto(url)
  assert.equal(page.url().startsWith('http://127.0.0.1:'), true)
  assert.equal(await liveFrame(page).evaluate(() => self.origin), 'null')
  const ui = page.frameLocator('[data-role="preview-frame"]')
  await ui.locator('[data-role="stage"] .artboard--v2[data-screen-id="screen-all"]').waitFor({ state: 'visible' })
  await waitLayout(page)
  return { context, page, ui, pageErrors }
}

async function pickKettleCard(page: Page) {
  const ui = page.frameLocator('[data-role="preview-frame"]')
  await ui.locator('[data-role="mode-pick"]').click()
  await ui.locator('[data-role="stage"] [data-element-id="all-row-kettle-copy"]').click()
  await ui.locator('[data-role="inspector"]').waitFor({ state: 'visible' })
  await ui.locator('[data-inspector-ancestor="all-row-kettle"]').click()
  await ui.locator('[data-inspector="card-group"]').waitFor({ state: 'visible' })
  await waitLayout(page)
}

let preview: IsolatedPreviewServer | undefined
let browser: Browser | undefined

try {
  preview = await startIsolatedPreview({ repoRoot, hostname: '127.0.0.1', port: 0 })
  assert.equal(preview.fixtureSha256, TODOMVC_SHA256)
  assert.equal(sha256Text(preview.originalText), TODOMVC_SHA256)

  const originalDoc = parseDesignDocument(preview.originalText) as DesignDocumentV2
  const externalAtlasText = serializeDesignDocument(
    applyTextAppearanceEdit(originalDoc, 'all-row-atlas-copy', { text: 'Return the library atlas · external v2' })
  )
  const externalSameCardSurfaceText = serializeDesignDocument(
    applyCardLayoutEdit(originalDoc, 'all-row-kettle', { surface: 'accent-soft', border: 'default' })
  )
  const externalCombinedNonConflictText = serializeDesignDocument(
    applyCardLayoutEdit(
      applyTextAppearanceEdit(originalDoc, 'all-row-atlas-copy', { text: 'Return the library atlas · external v2' }),
      'all-row-kettle',
      { surface: 'accent-soft', border: 'default' }
    )
  )
  const externalSameFieldConflictText = serializeDesignDocument(
    applyCardLayoutEdit(originalDoc, 'all-row-kettle', { density: 'comfortable' })
  )
  const externalDeletedKettleText = serializeDesignDocument(
    validateDesignDocument({
      ...originalDoc,
      screens: originalDoc.screens.map((screen) =>
        screen.id === 'screen-all'
          ? {
              ...screen,
              root: mapNodes(screen.root, (node) =>
                node.id === 'all-row-kettle'
                  ? {
                      ...node,
                      id: 'all-row-kettle-reborn',
                      children: node.kind === 'card' ? [] : []
                    }
                  : node
              )! as DesignDocumentV2['screens'][number]['root']
            }
          : screen
      )
    })
  )
  const kettleNode = findNode(originalDoc, 'all-row-kettle')!.node as CardNode
  const externalMovedKettleText = serializeDesignDocument(
    validateDesignDocument({
      ...originalDoc,
      screens: originalDoc.screens.map((screen) => {
        if (screen.id === 'screen-all') {
          return {
            ...screen,
            root: mapNodes(screen.root, (node) => (node.id === 'all-row-kettle' ? null : node))! as DesignDocumentV2['screens'][number]['root']
          }
        }
        if (screen.id === 'screen-active') {
          return {
            ...screen,
            root: {
              ...screen.root,
              children: [...screen.root.children, kettleNode]
            }
          }
        }
        return screen
      })
    })
  )
  const externalReplacedDocText = serializeDesignDocument(
    validateDesignDocument({
      ...originalDoc,
      documentId: 'todomvc-harbor-replaced-doc'
    })
  )
  const externalKettleCopySizeText = serializeDesignDocument(
    applyTextAppearanceEdit(originalDoc, 'all-row-kettle-copy', { size: 'lg' })
  )
  const externalAfterRecoveryText = serializeDesignDocument(
    applyTextAppearanceEdit(
      applyTextAppearanceEdit(originalDoc, 'all-row-atlas-copy', { text: 'Return the library atlas · external v2' }),
      'all-row-oat-milk-copy',
      { text: 'Buy oat milk · external v3' }
    )
  )

  browser = await chromium.launch({
    executablePath: process.env.CHROMIUM_EXECUTABLE || undefined,
    headless: true
  })

  // =========================================================================
  // 1. Kettle unconfirmed density + other-row external change -> explicit
  //    keyboard recovery (0 writes) -> single confirm writes only density
  //    and preserves external atlas value; normal preview jumps still work.
  // =========================================================================
  {
    const { context, page, ui, pageErrors } = await openSession(browser, preview.url)
    try {
      await pickKettleCard(page)
      await ui.locator('[data-card-density="spacious"]').click()
      await waitLayout(page)
      assert.equal((await collectEvidence(page)).edits.length, 0)

      await pushExternal(page, externalAtlasText)
      await ui.locator('[data-inspector="props-recover"]').waitFor({ state: 'visible' })
      await waitLayout(page)

      const staleState = await readUiState(page)
      assert.equal(staleState.bannerHidden, false)
      assert.equal(staleState.bannerRecoverHidden, false)
      assert.equal(staleState.propsRecoverHidden, false)
      assert.equal(staleState.propsRecoverDisabled, false)
      assert.equal(staleState.propsRecoverText, '基于最新版恢复草稿')
      assert.equal(staleState.propsConfirmDisabled, true)
      assert.equal(staleState.propsResumeHidden, false)
      assert.equal((await collectEvidence(page)).edits.length, 0, 'external update must not write')
      await capture(page, '01-other-node-recoverable.png')

      // Keyboard activation of "基于最新版恢复草稿"
      await ui.locator('[data-inspector="props-recover"]').focus()
      await page.keyboard.press('Enter')
      await ui.locator('[data-role="banner-bar"]').waitFor({ state: 'hidden' })
      await waitLayout(page)

      const recovered = await readUiState(page)
      assert.equal(recovered.bannerHidden, true)
      assert.equal(recovered.propsRecoverHidden, true)
      assert.equal(recovered.propsResumeHidden, true)
      assert.equal(recovered.propsConfirmDisabled, false)
      assert.equal(recovered.stage.kettleDensity, 'spacious')
      assert.equal(recovered.stage.atlasCopyText, 'Return the library atlas · external v2')
      assert.notEqual(recovered.activeTag, 'BODY', 'focus must not drop to BODY after keyboard recovery')
      assert.equal(recovered.activeDensity, 'spacious', 'keyboard recovery must restore focus to active property control')
      assert.equal((await collectEvidence(page)).edits.length, 0, 'recovery itself must perform 0 applyEdit writes')
      await capture(page, '02-other-node-recovered-preview.png')

      // Confirm once -> exactly 1 versioned applyEdit on baseVersion 2
      await ui.locator('[data-inspector="props-confirm"]').click()
      await page.waitForFunction(() => window.evidence.filter((e) => e.type === 'edit').length === 1)
      await waitLayout(page)

      const evAfterConfirm = await collectEvidence(page)
      assert.equal(evAfterConfirm.edits.length, 1)
      assert.equal(evAfterConfirm.edits[0]?.baseVersion, 2)
      assert.equal(evAfterConfirm.refused.length, 0)

      const hostAfter = await readHostDoc(page)
      const kettleAfter = findNode(hostAfter.doc, 'all-row-kettle')!.node as CardNode
      const atlasAfter = findNode(hostAfter.doc, 'all-row-atlas-copy')!.node as TextNode
      assert.equal(kettleAfter.density, 'spacious')
      assert.equal(kettleAfter.surface, 'muted')
      assert.equal(kettleAfter.border, 'subtle')
      assert.equal(atlasAfter.text, 'Return the library atlas · external v2')
      await capture(page, '03-other-node-confirmed.png')

      // Normal preview navigation works with 0 additional writes
      await ui.locator('[data-role="mode-preview"]').click()
      await ui.locator('[data-role="stage"] [data-element-id="all-filter-active"]').click()
      await ui.locator('[data-role="stage"] .artboard--v2[data-screen-id="screen-active"]').waitFor({ state: 'visible' })
      await ui.locator('[data-role="stage"] [data-element-id="active-filter-all"]').click()
      await ui.locator('[data-role="stage"] .artboard--v2[data-screen-id="screen-all"]').waitFor({ state: 'visible' })
      assert.equal((await collectEvidence(page)).edits.length, 1)
      assert.deepEqual(pageErrors, [])
      console.log('1. kettle density + other-row external change: keyboard recovery 0 writes, confirm 1 write preserves external atlas, preview nav ok')
    } finally {
      await context.close()
    }
  }

  // =========================================================================
  // 2. Same target, DIFFERENT fields -> recoverable, preserves external fields
  // =========================================================================
  {
    const { context, page, ui, pageErrors } = await openSession(browser, preview.url)
    try {
      await pickKettleCard(page)
      await ui.locator('[data-card-density="spacious"]').click()
      await waitLayout(page)

      await pushExternal(page, externalSameCardSurfaceText)
      await ui.locator('[data-inspector="props-recover"]').waitFor({ state: 'visible' })
      await waitLayout(page)

      await ui.locator('[data-inspector="props-recover"]').click()
      await ui.locator('[data-role="banner-bar"]').waitFor({ state: 'hidden' })
      await waitLayout(page)

      const recovered = await readUiState(page)
      assert.equal(recovered.stage.kettleDensity, 'spacious')
      assert.equal(recovered.stage.kettleSurface, 'accent-soft')
      assert.equal(recovered.stage.kettleBorder, 'default')
      assert.equal((await collectEvidence(page)).edits.length, 0)
      await capture(page, '04-same-target-diff-field-recovered.png')

      await ui.locator('[data-inspector="props-confirm"]').click()
      await page.waitForFunction(() => window.evidence.filter((e) => e.type === 'edit').length === 1)
      await waitLayout(page)

      const hostAfter = await readHostDoc(page)
      const kettleAfter = findNode(hostAfter.doc, 'all-row-kettle')!.node as CardNode
      assert.equal(kettleAfter.density, 'spacious')
      assert.equal(kettleAfter.surface, 'accent-soft')
      assert.equal(kettleAfter.border, 'default')
      assert.equal(kettleAfter.padding, 'sm')
      assert.equal(kettleAfter.gap, 'sm')
      assert.deepEqual(pageErrors, [])
      console.log('2. same target different fields: recovery 0 writes, confirm writes density while preserving external surface/border')
    } finally {
      await context.close()
    }
  }

  // =========================================================================
  // 3. v2 text clear-to-null (tone 'muted' -> null "跟随默认") + same-target
  //    different field external change (size 'md' -> 'lg') -> recovers and
  //    confirm clears tone to undefined while keeping external size='lg'.
  // =========================================================================
  {
    const { context, page, ui, pageErrors } = await openSession(browser, preview.url)
    try {
      await ui.locator('[data-role="mode-pick"]').click()
      await ui.locator('[data-role="stage"] [data-element-id="all-row-kettle-copy"]').click()
      await ui.locator('[data-inspector="text-group"]').waitFor({ state: 'visible' })
      await ui.locator('[data-inspector="text-tone"]').selectOption('')
      await waitLayout(page)
      assert.equal((await collectEvidence(page)).edits.length, 0)

      await pushExternal(page, externalKettleCopySizeText)
      await ui.locator('[data-inspector="props-recover"]').waitFor({ state: 'visible' })
      await waitLayout(page)
      assert.equal((await collectEvidence(page)).edits.length, 0)

      await ui.locator('[data-inspector="props-recover"]').click()
      await ui.locator('[data-role="banner-bar"]').waitFor({ state: 'hidden' })
      await waitLayout(page)
      assert.equal((await collectEvidence(page)).edits.length, 0)

      await ui.locator('[data-inspector="props-confirm"]').click()
      await page.waitForFunction(() => window.evidence.filter((e) => e.type === 'edit').length === 1)
      await waitLayout(page)

      const hostAfter = await readHostDoc(page)
      const copyAfter = findNode(hostAfter.doc, 'all-row-kettle-copy')!.node as TextNode
      assert.equal(copyAfter.tone, undefined, 'cleared tone must be omitted (undefined)')
      assert.equal(copyAfter.size, 'lg', 'external size must be preserved')
      assert.equal(copyAfter.weight, 'regular', 'unrelated weight must be preserved')
      assert.equal(copyAfter.text, 'Rinse the camping kettle')
      assert.deepEqual(pageErrors, [])
      await capture(page, '05-v2-text-clear-tone-confirmed.png')
      console.log('3. v2 text clear-to-null tone + external size=lg: recovers with 0 writes and confirms tone=undefined + size=lg')
    } finally {
      await context.close()
    }
  }

  // =========================================================================
  // 4. Blocked cases: same-field conflict, deleted (even with same-name node),
  //    moved across screens, replaced document, and read-only NEVER offer
  //    recovery and perform 0 writes.
  // =========================================================================
  const blockedCases: { name: string; push: (page: Page) => Promise<void>; expectedReason: RegExp; shot?: string }[] = [
    {
      name: 'same-field-conflict',
      push: (page) => pushExternal(page, externalSameFieldConflictText),
      expectedReason: /同一属性.*已被外部修改/,
      shot: '06-blocked-same-field-conflict.png'
    },
    {
      name: 'target-deleted-same-name',
      push: (page) => pushExternal(page, externalDeletedKettleText),
      expectedReason: /已删除/,
      shot: '07-blocked-target-deleted.png'
    },
    {
      name: 'target-moved-screen',
      push: (page) => pushExternal(page, externalMovedKettleText),
      expectedReason: /迁移到其他画板/
    },
    {
      name: 'document-replaced',
      push: (page) => pushExternal(page, externalReplacedDocText),
      expectedReason: /另一份文档/
    },
    {
      name: 'read-only-external',
      push: (page) => pushExternal(page, externalAtlasText, { readOnly: true }),
      expectedReason: /只读/,
      shot: '08-blocked-read-only.png'
    }
  ]

  for (const tc of blockedCases) {
    const { context, page, ui, pageErrors } = await openSession(browser, preview.url)
    try {
      await pickKettleCard(page)
      await ui.locator('[data-card-density="spacious"]').click()
      await waitLayout(page)
      await tc.push(page)
      await ui.locator('[data-role="banner-bar"]').waitFor({ state: 'visible' })
      await waitLayout(page)

      const state = await readUiState(page)
      assert.equal(state.bannerHidden, false, `${tc.name}: banner must show`)
      assert.equal(state.bannerRecoverHidden, true, `${tc.name}: banner recover must stay hidden`)
      assert.equal(state.propsRecoverHidden, true, `${tc.name}: inspector recover must stay hidden`)
      assert.equal(state.propsConfirmDisabled, true, `${tc.name}: confirm must stay disabled`)
      assert.match(state.bannerText, tc.expectedReason, `${tc.name}: banner must explain why recovery is blocked`)
      if (!state.inspectorHidden) {
        assert.match(state.propsStatusText, tc.expectedReason, `${tc.name}: inspector must explain reason`)
      }
      assert.equal((await collectEvidence(page)).edits.length, 0, `${tc.name}: 0 writes`)
      if (tc.shot) {
        await capture(page, tc.shot)
      }

      // Discard via banner resume -> 0 writes, clean state
      await ui.locator('[data-role="resume"]').click()
      await ui.locator('[data-role="banner-bar"]').waitFor({ state: 'hidden' })
      assert.equal((await collectEvidence(page)).edits.length, 0)
      assert.deepEqual(pageErrors, [])
    } finally {
      await context.close()
    }
  }
  console.log('4. blocked cases (same-field conflict, deleted+same-name, moved, replaced doc, read-only): no recover button, distinct reasons, 0 writes')

  // =========================================================================
  // 5. Post-recovery external update blocks stale baseVersion write; silent
  //    in-flight conflict/readOnly on recovery click is caught before rebase;
  //    cancel/close/selection-switch never writes or leaks draft.
  // =========================================================================
  {
    const { context, page, ui, pageErrors } = await openSession(browser, preview.url)
    try {
      await pickKettleCard(page)
      await ui.locator('[data-card-density="spacious"]').click()
      await waitLayout(page)

      // External v2 (non-conflicting) -> recover onto v2 (0 writes)
      await pushExternal(page, externalAtlasText)
      await ui.locator('[data-inspector="props-recover"]').waitFor({ state: 'visible' })
      await ui.locator('[data-inspector="props-recover"]').click()
      await ui.locator('[data-role="banner-bar"]').waitFor({ state: 'hidden' })
      await waitLayout(page)
      assert.equal((await collectEvidence(page)).edits.length, 0)

      // External v3 arrives AFTER recovery, BEFORE confirm -> confirm locked & stale baseVersion=2 refused
      await pushExternal(page, externalAfterRecoveryText)
      await ui.locator('[data-role="banner-bar"]').waitFor({ state: 'visible' })
      await waitLayout(page)
      const staleV3 = await readUiState(page)
      assert.equal(staleV3.propsConfirmDisabled, true)
      assert.equal(staleV3.propsRecoverHidden, false)

      // Direct host version gate verification: old baseVersion 2 cannot overwrite v3
      const gateCode = await liveFrame(page).evaluate(async () => {
        try {
          const cur = await (window as unknown as { orca: { document: { get(): Promise<{ content: { kind: 'text'; text: string } }>; applyEdit(e: unknown): Promise<unknown> } } }).orca.document.get()
          await (window as unknown as { orca: { document: { applyEdit(e: unknown): Promise<unknown> } } }).orca.document.applyEdit({
            baseVersion: 2,
            content: cur.content
          })
          return 'applied'
        } catch (error) {
          return error && typeof error === 'object' && 'code' in error ? String(error.code) : 'unknown'
        }
      })
      assert.equal(gateCode, 'conflict')
      assert.equal((await collectEvidence(page)).edits.length, 0)

      // Silent host conflict lands between onDidChange and clicking "基于最新版恢复草稿"
      await replaceHostWithoutNotify(page, externalSameFieldConflictText, { bumpVersion: true })
      await ui.locator('[data-inspector="props-recover"]').click()
      await waitLayout(page)
      const afterSilentConflict = await readUiState(page)
      assert.equal(afterSilentConflict.bannerHidden, false)
      assert.equal(afterSilentConflict.propsRecoverHidden, true, 'live re-verification on click must reject newly conflicting version')
      assert.equal(afterSilentConflict.propsConfirmDisabled, true)
      assert.match(afterSilentConflict.bannerText, /同一属性.*已被外部修改/)
      assert.equal((await collectEvidence(page)).edits.length, 0)

      // Cancel / switch selection does not write or leak stale draft into another node
      await ui.locator('[data-role="stage"] [data-element-id="all-row-atlas-copy"]').click()
      await waitLayout(page)
      const afterSwitch = await readUiState(page)
      assert.equal(afterSwitch.bannerHidden, true, 'switching selection must discard stale draft without leaking')
      assert.equal(afterSwitch.propsRecoverHidden, true)
      assert.equal(afterSwitch.propsResumeHidden, true)
      assert.equal(afterSwitch.propsConfirmDisabled, true)
      assert.equal((await collectEvidence(page)).edits.length, 0)

      // Same-version readOnly toggle while stale immediately hides recover button
      await ui.locator('[data-inspector-ancestor="all-row-atlas"]').click()
      await ui.locator('[data-card-density="spacious"]').click()
      await pushExternal(page, externalKettleCopySizeText)
      await ui.locator('[data-inspector="props-recover"]').waitFor({ state: 'visible' })
      await setReadOnly(page, true)
      await waitLayout(page)
      const roStale = await readUiState(page)
      assert.equal(roStale.propsRecoverHidden, true)
      assert.equal(roStale.bannerRecoverHidden, true)
      assert.match(roStale.bannerText, /只读/)

      // Cancel after recovery must not pollute host buffer (0 writes)
      await setReadOnly(page, false)
      await waitLayout(page)
      await ui.locator('[data-inspector="props-recover"]').click()
      await ui.locator('[data-role="banner-bar"]').waitFor({ state: 'hidden' })
      await ui.locator('[data-inspector="props-cancel"]').click()
      await waitLayout(page)
      const hostFinal = await readHostDoc(page)
      const atlasFinal = findNode(hostFinal.doc, 'all-row-atlas')!.node as CardNode
      assert.equal(atlasFinal.density, 'compact')
      assert.equal((await collectEvidence(page)).edits.length, 0, 'entire negative/cancel flow must have 0 writes')
      assert.deepEqual(pageErrors, [])
      await capture(page, '09-post-recovery-gate-and-cancel.png')
      console.log('5. post-recovery v3 gate, silent-race re-verification on click, readOnly toggle, selection-switch cleanup, and cancel 0-write ok')
    } finally {
      await context.close()
    }
  }

  // =========================================================================
  // 6. Deterministic deferred-get race: recovery click captures writable v2
  //    snapshot and suspends -> same-version readOnly:true arrives -> old
  //    get resolves -> MUST keep newer readOnly, block recovery (0 writes,
  //    no recovered preview/confirm), keep draft -> once writable again,
  //    recovery & single confirm succeed per existing contract.
  // =========================================================================
  {
    const { context, page, ui, pageErrors } = await openSession(browser, preview.url)
    try {
      await pickKettleCard(page)
      await ui.locator('[data-card-density="spacious"]').click()
      await waitLayout(page)
      await pushExternal(page, externalAtlasText)
      await ui.locator('[data-inspector="props-recover"]').waitFor({ state: 'visible' })
      await waitLayout(page)

      // Suspend the next documentApi.get() with the writable v2 snapshot
      await deferGet(page, 1)
      await ui.locator('[data-inspector="props-recover"]').click()
      await page.waitForFunction(() => window.evidence.some((e) => e.type === 'get-pending'))
      assert.equal(await pendingGetCount(page), 1, 'host get() must be suspended with old writable snapshot')

      // Same-version readOnly:true arrives while get() is in-flight
      await setReadOnly(page, true)
      await waitLayout(page)

      // Release the older writable snapshot from get()
      assert.equal(await resolveNextGet(page), true)
      await waitLayout(page)
      // Allow any async recovery continuation to settle
      await waitLayout(page)

      const afterRace = await readUiState(page)
      const evAfterRace = await collectEvidence(page)
      assert.equal(evAfterRace.edits.length, 0, 'deferred-get readOnly race must perform 0 writes')
      assert.equal(evAfterRace.refused.length, 0)
      assert.equal(afterRace.bannerHidden, false, 'stale banner must remain visible after blocked recovery')
      assert.match(afterRace.bannerText, /只读/, 'newer readOnly reason must be preserved')
      assert.match(afterRace.selectionSub, /只读/, 'stale get() must not overwrite newer readOnly state')
      assert.equal(afterRace.propsRecoverHidden, true, 'recover button must stay hidden while readOnly')
      assert.equal(afterRace.bannerRecoverHidden, true, 'banner recover button must stay hidden while readOnly')
      assert.equal(afterRace.propsConfirmDisabled, true, 'confirm must stay disabled after blocked recovery')
      assert.equal(afterRace.propsResumeHidden, false, 'stale draft must remain pending until writable or discarded')
      await capture(page, '10-deferred-get-same-version-readonly-blocked.png')

      // Restore writable on the same version -> preserved draft becomes recoverable again
      await setReadOnly(page, false)
      await ui.locator('[data-inspector="props-recover"]').waitFor({ state: 'visible' })
      await waitLayout(page)

      await ui.locator('[data-inspector="props-recover"]').click()
      await ui.locator('[data-role="banner-bar"]').waitFor({ state: 'hidden' })
      await waitLayout(page)
      assert.equal((await collectEvidence(page)).edits.length, 0, 'recovery after returning writable must still do 0 writes')

      await ui.locator('[data-inspector="props-confirm"]').click()
      await page.waitForFunction(() => window.evidence.filter((e) => e.type === 'edit').length === 1)
      await waitLayout(page)

      const hostAfter = await readHostDoc(page)
      assert.equal((findNode(hostAfter.doc, 'all-row-kettle')!.node as CardNode).density, 'spacious')
      assert.equal((findNode(hostAfter.doc, 'all-row-atlas-copy')!.node as TextNode).text, 'Return the library atlas · external v2')
      assert.deepEqual(pageErrors, [])
      console.log('6. deterministic deferred-get + same-version readOnly race: 0 writes, keeps readOnly & draft, blocks preview/confirm, succeeds once writable again')
    } finally {
      await context.close()
    }
  }

  // =========================================================================
  // 7. Narrow split (<=859px: 520 and 680) stale recovery & conflict/readOnly:
  //    single decision bar in top banner (mouse + Tab/Enter), inspector stale
  //    buttons formally display:none and excluded from Tab order, footer unsticks
  //    so scrollable fields are uncovered (geometry + elementFromPoint hit-test,
  //    no auto-scroll masking), non-stale cancel/confirm stay visible.
  // =========================================================================
  async function selectNarrowPreset(page: Page, widthKey: '520' | '680') {
    await page.locator(`button[data-width="${widthKey}"]`).click()
    await waitLayout(page)
    const vp = await liveFrame(page).evaluate(() => ({
      vw: window.innerWidth,
      vh: window.innerHeight,
      docScrollWidth: document.documentElement.scrollWidth
    }))
    assert.equal(vp.vw, Number(widthKey), `narrow preset ${widthKey}: expected iframe width ${widthKey}, got ${vp.vw}`)
    assert.equal(vp.docScrollWidth, vp.vw, `narrow preset ${widthKey}: must have no horizontal overflow`)
    return vp
  }

  async function readNonStaleActionsVisibility(page: Page) {
    return liveFrame(page).evaluate(() => {
      const inspector = document.querySelector<HTMLElement>('[data-role="inspector"]')!
      const footer = document.querySelector<HTMLElement>('[data-inspector="props-footer"]')!
      const cancel = document.querySelector<HTMLButtonElement>('[data-inspector="props-cancel"]')!
      const confirm = document.querySelector<HTMLButtonElement>('[data-inspector="props-confirm"]')!
      const actions = footer.querySelector<HTMLElement>('.inspector-actions')!
      const cancelRect = cancel.getBoundingClientRect()
      const confirmRect = confirm.getBoundingClientRect()
      return {
        staleAttr: inspector.getAttribute('data-stale'),
        footerPosition: getComputedStyle(footer).position,
        actionsDisplay: getComputedStyle(actions).display,
        cancelVisible: cancel.offsetParent !== null && cancel.getClientRects().length > 0 && cancelRect.width > 0 && cancelRect.height > 0,
        confirmVisible: confirm.offsetParent !== null && confirm.getClientRects().length > 0 && confirmRect.width > 0 && confirmRect.height > 0,
        cancelDisabled: cancel.disabled,
        confirmDisabled: confirm.disabled
      }
    })
  }

  async function verifyNarrowStaleLayoutAndHitTests(page: Page, expectRecover: boolean, label: string) {
    const report = await liveFrame(page).evaluate((wantRecover) => {
      const vw = window.innerWidth
      const vh = window.innerHeight
      const q = <T extends HTMLElement>(sel: string) => document.querySelector<T>(sel)!
      const bannerBar = q<HTMLElement>('[data-role="banner-bar"]')
      const bannerRecover = q<HTMLButtonElement>('[data-role="recover"]')
      const bannerResume = q<HTMLButtonElement>('[data-role="resume"]')
      const inspector = q<HTMLElement>('[data-role="inspector"]')
      const body = inspector.querySelector<HTMLElement>('.inspector-body')!
      const footer = q<HTMLElement>('[data-inspector="props-footer"]')
      const status = q<HTMLElement>('[data-inspector="props-status"]')
      const actions = footer.querySelector<HTMLElement>('.inspector-actions')!
      const propsCancel = q<HTMLButtonElement>('[data-inspector="props-cancel"]')
      const propsConfirm = q<HTMLButtonElement>('[data-inspector="props-confirm"]')
      const propsRecover = q<HTMLButtonElement>('[data-inspector="props-recover"]')
      const propsResume = q<HTMLButtonElement>('[data-inspector="props-resume"]')

      const intersects = (a: DOMRect, b: DOMRect) =>
        !(a.bottom <= b.top + 0.5 || a.top >= b.bottom - 0.5 || a.right <= b.left + 0.5 || a.left >= b.right - 0.5)

      const measureBtn = (el: HTMLElement) => {
        const cs = getComputedStyle(el)
        const r = el.getBoundingClientRect()
        const cx = r.left + r.width / 2
        const cy = r.top + r.height / 2
        const hit = r.width > 0 && r.height > 0 ? document.elementFromPoint(cx, cy) : null
        return {
          hidden: el.hidden,
          disabled: (el as HTMLButtonElement).disabled ?? false,
          display: cs.display,
          visibility: cs.visibility,
          opacity: cs.opacity,
          clientRects: el.getClientRects().length,
          offsetParentNull: el.offsetParent === null,
          inViewport: r.width > 0 && r.height > 0 && r.left >= 0 && r.right <= vw + 0.5 && r.top >= 0 && r.bottom <= vh + 0.5,
          hitMatches: hit !== null && (hit === el || el.contains(hit))
        }
      }

      const controlSelectors = [
        { name: 'density', sel: '[data-card-density="spacious"]' },
        { name: 'padding', sel: '[data-inspector="card-padding"]' },
        { name: 'gap', sel: '[data-inspector="card-gap"]' },
        { name: 'surface', sel: '[data-inspector="card-surface"]' },
        { name: 'border', sel: '[data-inspector="card-border"]' }
      ]

      const initialScrollTop = body.scrollTop
      const bodyRect0 = body.getBoundingClientRect()
      const footerRect0 = footer.getBoundingClientRect()
      const bannerRect0 = bannerBar.getBoundingClientRect()

      const initialChecks = controlSelectors.map(({ name, sel }) => {
        const el = q<HTMLElement>(sel)
        const block = el.closest<HTMLElement>('.field-block')!
        const r = el.getBoundingClientRect()
        const centerInBody =
          r.top + r.height / 2 >= bodyRect0.top + 2 && r.top + r.height / 2 <= bodyRect0.bottom - 2
        const fullyInBody = r.top >= bodyRect0.top - 0.5 && r.bottom <= bodyRect0.bottom + 0.5
        const cx = Math.min(Math.max(r.left + r.width / 2, bodyRect0.left + 2), bodyRect0.right - 2)
        const cy = r.top + r.height / 2
        const hit = centerInBody ? document.elementFromPoint(cx, cy) : null
        return {
          name,
          centerInBody,
          fullyInBody,
          aboveFooterInFlow: r.bottom <= footerRect0.top + 0.5,
          overlapsFooter: intersects(r, footerRect0),
          overlapsBanner: intersects(r, bannerRect0),
          hitIsField: hit !== null && (hit === el || el.contains(hit) || block.contains(hit)),
          hitInsideFooter: hit !== null && footer.contains(hit)
        }
      })

      // Explicitly scroll body (no Playwright auto-scroll) to verify every field and bottom status
      const scrolledChecks = controlSelectors.map(({ name, sel }) => {
        const el = q<HTMLElement>(sel)
        const block = el.closest<HTMLElement>('.field-block')!
        const brBefore = body.getBoundingClientRect()
        const blockBefore = block.getBoundingClientRect()
        body.scrollTop = Math.max(0, body.scrollTop + (blockBefore.top - brBefore.top) - 12)
        const br = body.getBoundingClientRect()
        const fr = footer.getBoundingClientRect()
        const bnr = bannerBar.getBoundingClientRect()
        const r = el.getBoundingClientRect()
        const cx = Math.min(Math.max(r.left + r.width / 2, br.left + 2), br.right - 2)
        const cy = r.top + r.height / 2
        const hit = document.elementFromPoint(cx, cy)
        return {
          name,
          fullyInBody: r.top >= br.top - 0.5 && r.bottom <= br.bottom + 0.5,
          aboveFooterInFlow: r.bottom <= fr.top + 0.5,
          overlapsFooter: intersects(r, fr),
          overlapsBanner: intersects(r, bnr),
          hitIsField: hit !== null && (hit === el || el.contains(hit) || block.contains(hit)),
          hitInsideFooter: hit !== null && footer.contains(hit)
        }
      })

      body.scrollTop = body.scrollHeight
      const insRectEnd = inspector.getBoundingClientRect()
      const brEnd = body.getBoundingClientRect()
      const borderEl = q<HTMLElement>('[data-inspector="card-border"]')
      const borderBlock = borderEl.closest<HTMLElement>('.field-block')!
      const borderRectEnd = borderEl.getBoundingClientRect()
      const footerRectEnd = footer.getBoundingClientRect()
      const statusRectEnd = status.getBoundingClientRect()
      const borderHitEnd = document.elementFromPoint(
        borderRectEnd.left + borderRectEnd.width / 2,
        borderRectEnd.top + borderRectEnd.height / 2
      )
      const statusHitEnd = document.elementFromPoint(
        statusRectEnd.left + Math.min(statusRectEnd.width / 2, 24),
        statusRectEnd.top + statusRectEnd.height / 2
      )

      body.scrollTop = initialScrollTop

      return {
        wantRecover,
        staleAttr: inspector.getAttribute('data-stale'),
        bannerHidden: bannerBar.hidden,
        bannerTone: bannerBar.dataset.tone ?? '',
        bannerRecover: measureBtn(bannerRecover),
        bannerResume: measureBtn(bannerResume),
        footerPosition: getComputedStyle(footer).position,
        footerOutsideBody: footer.parentElement === inspector && !body.contains(footer),
        statusDisplay: getComputedStyle(status).display,
        statusText: (status.textContent ?? '').trim(),
        actionsDisplay: getComputedStyle(actions).display,
        propsCancel: measureBtn(propsCancel),
        propsConfirm: measureBtn(propsConfirm),
        propsRecover: measureBtn(propsRecover),
        propsResume: measureBtn(propsResume),
        initialScrollTop,
        initialBodyAboveFooter: bodyRect0.bottom <= footerRect0.top + 0.5,
        initialBodyOverlapsFooter: intersects(bodyRect0, footerRect0),
        initialChecks,
        scrolledChecks,
        bottomEnd: {
          borderInBody: borderRectEnd.top >= brEnd.top - 0.5 && borderRectEnd.bottom <= brEnd.bottom + 0.5,
          bodyAboveFooter: brEnd.bottom <= footerRectEnd.top + 0.5,
          statusInInspector: statusRectEnd.top >= insRectEnd.top - 0.5 && statusRectEnd.bottom <= insRectEnd.bottom + 0.5,
          statusHitOk: statusHitEnd !== null && (statusHitEnd === status || status.contains(statusHitEnd)),
          borderAboveFooter: borderRectEnd.bottom <= footerRectEnd.top + 0.5,
          borderOverlapsFooter: intersects(borderRectEnd, footerRectEnd),
          borderHitIsField:
            borderHitEnd !== null &&
            (borderHitEnd === borderEl || borderEl.contains(borderHitEnd) || borderBlock.contains(borderHitEnd)),
          borderHitInsideFooter: borderHitEnd !== null && footer.contains(borderHitEnd)
        }
      }
    }, expectRecover)

    assert.equal(report.staleAttr, 'true', `${label}: inspector must expose data-stale="true"`)
    assert.equal(report.bannerHidden, false, `${label}: top banner must be visible`)
    assert.equal(report.bannerTone, 'danger', `${label}: top banner must be danger tone`)
    if (expectRecover) {
      assert.equal(report.bannerRecover.hidden, false, `${label}: banner recover must be visible`)
      assert.equal(report.bannerRecover.disabled, false, `${label}: banner recover must be enabled`)
      assert.equal(report.bannerRecover.inViewport, true, `${label}: banner recover must be inside viewport`)
      assert.equal(report.bannerRecover.hitMatches, true, `${label}: banner recover must pass hit-test`)
    } else {
      assert.equal(report.bannerRecover.hidden, true, `${label}: banner recover must be hidden when blocked`)
      assert.equal(report.bannerRecover.clientRects, 0, `${label}: banner recover must have 0 client rects`)
    }
    assert.equal(report.bannerResume.hidden, false, `${label}: banner resume must be visible`)
    assert.equal(report.bannerResume.disabled, false, `${label}: banner resume must be enabled`)
    assert.equal(report.bannerResume.inViewport, true, `${label}: banner resume must be inside viewport`)
    assert.equal(report.bannerResume.hitMatches, true, `${label}: banner resume must pass hit-test`)

    assert.equal(report.footerPosition, 'static', `${label}: stale narrow inspector footer must not stick`)
    assert.equal(report.footerOutsideBody, true, `${label}: props-footer must sit outside inspector-body`)
    assert.notEqual(report.statusDisplay, 'none', `${label}: brief status info must remain visible`)
    assert.ok(report.statusText.length > 0, `${label}: brief status info must be non-empty`)
    assert.equal(report.actionsDisplay, 'none', `${label}: inspector-actions must be formally hidden with display:none`)
    for (const [name, btn] of [
      ['propsCancel', report.propsCancel],
      ['propsConfirm', report.propsConfirm],
      ['propsRecover', report.propsRecover],
      ['propsResume', report.propsResume]
    ] as const) {
      assert.equal(btn.clientRects, 0, `${label}: ${name} must have 0 client rects`)
      assert.equal(btn.offsetParentNull, true, `${label}: ${name} must have offsetParent === null`)
    }
    assert.equal(report.propsRecover.display, 'none', `${label}: propsRecover must be display:none`)
    assert.equal(report.propsResume.display, 'none', `${label}: propsResume must be display:none`)

    assert.equal(report.initialScrollTop, 0, `${label}: must inspect fields before any scroll`)
    assert.equal(report.initialBodyAboveFooter, true, `${label}: initial inspector-body must sit strictly above footer`)
    assert.equal(report.initialBodyOverlapsFooter, false, `${label}: initial inspector-body must not overlap footer`)
    const initiallyVisible = report.initialChecks.filter((c) => c.centerInBody)
    assert.ok(
      initiallyVisible.length >= 2,
      `${label}: at least density and padding must be uncovered at scrollTop=0, got ${JSON.stringify(report.initialChecks)}`
    )
    for (const c of report.initialChecks) {
      assert.equal(c.overlapsBanner, false, `${label}: initial ${c.name} must not overlap banner`)
      if (c.fullyInBody) {
        assert.equal(c.aboveFooterInFlow, true, `${label}: initial visible ${c.name} must stay above footer`)
        assert.equal(c.overlapsFooter, false, `${label}: initial visible ${c.name} must not overlap footer`)
      }
      if (c.centerInBody) {
        assert.equal(c.hitIsField, true, `${label}: initial ${c.name} must pass elementFromPoint hit-test`)
        assert.equal(c.hitInsideFooter, false, `${label}: initial ${c.name} hit-test must not hit footer`)
      }
    }
    for (const c of report.scrolledChecks) {
      assert.equal(c.fullyInBody, true, `${label}: scrolled ${c.name} must fit cleanly inside inspector-body`)
      assert.equal(c.aboveFooterInFlow, true, `${label}: scrolled ${c.name} must stay above footer`)
      assert.equal(c.overlapsFooter, false, `${label}: scrolled ${c.name} must not overlap footer`)
      assert.equal(c.overlapsBanner, false, `${label}: scrolled ${c.name} must not overlap banner`)
      assert.equal(c.hitIsField, true, `${label}: scrolled ${c.name} must pass elementFromPoint hit-test`)
      assert.equal(c.hitInsideFooter, false, `${label}: scrolled ${c.name} hit-test must not hit footer`)
    }
    assert.equal(report.bottomEnd.borderInBody, true, `${label}: bottom-scrolled border field must be inside body`)
    assert.equal(report.bottomEnd.bodyAboveFooter, true, `${label}: inspector-body must sit above non-scrolling footer`)
    assert.equal(report.bottomEnd.statusInInspector, true, `${label}: status note must fit cleanly inside inspector footer`)
    assert.equal(report.bottomEnd.statusHitOk, true, `${label}: status note must be uncovered in hit-test`)
    assert.equal(report.bottomEnd.borderAboveFooter, true, `${label}: border field must sit above footer`)
    assert.equal(report.bottomEnd.borderOverlapsFooter, false, `${label}: border field must not overlap footer`)
    assert.equal(report.bottomEnd.borderHitIsField, true, `${label}: bottom-scrolled border field must pass hit-test`)
    assert.equal(report.bottomEnd.borderHitInsideFooter, false, `${label}: bottom-scrolled border hit must not be footer`)
  }

  async function sweepTabOrderSingleDecision(page: Page, expectedBannerRoles: string[], label: string) {
    const ui = page.frameLocator('[data-role="preview-frame"]')
    await ui.locator('[data-role="open-tools"]').focus()
    const visited: { role: string; inspector: string }[] = []
    const forbiddenInspectorTargets = new Set(['props-cancel', 'props-confirm', 'props-recover', 'props-resume'])
    for (let i = 0; i < 45; i++) {
      await page.keyboard.press('Tab')
      const active = await liveFrame(page).evaluate(() => {
        const el = document.activeElement as HTMLElement | null
        if (!el || el === document.body) return null
        return {
          role: el.getAttribute('data-role') ?? '',
          inspector: el.getAttribute('data-inspector') ?? ''
        }
      })
      if (!active) break
      if (active.role === 'open-tools') break
      visited.push(active)
    }
    const visitedRoles = new Set(visited.map((v) => v.role).filter(Boolean))
    const visitedInspector = visited.map((v) => v.inspector).filter(Boolean)
    for (const expected of expectedBannerRoles) {
      assert.equal(visitedRoles.has(expected), true, `${label}: Tab sweep must reach top banner [data-role="${expected}"]`)
    }
    if (!expectedBannerRoles.includes('recover')) {
      assert.equal(visitedRoles.has('recover'), false, `${label}: blocked state must not Tab to banner recover`)
    }
    for (const hit of visitedInspector) {
      assert.equal(
        forbiddenInspectorTargets.has(hit),
        false,
        `${label}: hidden inspector action "${hit}" must be excluded from Tab order`
      )
    }
  }

  async function tabToBannerRole(page: Page, role: 'recover' | 'resume', label: string) {
    const ui = page.frameLocator('[data-role="preview-frame"]')
    await ui.locator('[data-role="open-tools"]').focus()
    for (let i = 0; i < 6; i++) {
      await page.keyboard.press('Tab')
      const activeRole = await liveFrame(page).evaluate(() => {
        const el = document.activeElement as HTMLElement | null
        return el?.getAttribute('data-role') ?? ''
      })
      if (activeRole === role) return i + 1
    }
    throw new Error(`${label}: could not reach [data-role="${role}"] via Tab`)
  }

  async function tabToInspectorTarget(page: Page, target: string, label: string) {
    for (let i = 0; i < 20; i++) {
      await page.keyboard.press('Tab')
      const activeTarget = await liveFrame(page).evaluate(() => {
        const el = document.activeElement as HTMLElement | null
        return el?.getAttribute('data-inspector') ?? ''
      })
      if (activeTarget === target) return i + 1
    }
    throw new Error(`${label}: could not reach [data-inspector="${target}"] via Tab`)
  }

  for (const widthKey of ['520', '680'] as const) {
    // 7a. Non-conflicting narrow split: single banner decision bar, field non-occlusion,
    //     Tab/Enter (520) & mouse (680) recover (0 writes), non-stale cancel/confirm stay visible,
    //     confirm writes once on baseVersion=2 preserving external values.
    {
      const { context, page, ui, pageErrors } = await openSession(browser, preview.url)
      try {
        await selectNarrowPreset(page, widthKey)
        await pickKettleCard(page)
        await ui.locator('[data-card-density="spacious"]').click()
        await waitLayout(page)
        assert.equal((await collectEvidence(page)).edits.length, 0)

        const preStaleActions = await readNonStaleActionsVisibility(page)
        assert.equal(preStaleActions.staleAttr, 'false')
        assert.equal(preStaleActions.cancelVisible, true, `${widthKey}: non-stale cancel must stay visible`)
        assert.equal(preStaleActions.confirmVisible, true, `${widthKey}: non-stale confirm must stay visible`)
        assert.equal(preStaleActions.cancelDisabled, false)
        assert.equal(preStaleActions.confirmDisabled, false)

        await pushExternal(page, externalCombinedNonConflictText)
        await ui.locator('[data-role="banner-bar"]').waitFor({ state: 'visible' })
        await waitLayout(page)
        await capture(page, `split-${widthKey}-01-stale-latest-canvas.png`)

        await verifyNarrowStaleLayoutAndHitTests(page, true, `${widthKey} non-conflicting`)
        await sweepTabOrderSingleDecision(page, ['recover', 'resume'], `${widthKey} non-conflicting`)

        const staleUi = await readUiState(page)
        assert.equal(staleUi.stage.kettleDensity, 'compact')
        assert.equal(staleUi.stage.kettleSurface, 'accent-soft')
        assert.equal(staleUi.stage.kettleBorder, 'default')
        assert.equal(staleUi.stage.atlasCopyText, 'Return the library atlas · external v2')
        assert.equal((await collectEvidence(page)).edits.length, 0)

        if (widthKey === '520') {
          await tabToBannerRole(page, 'recover', `${widthKey} recover`)
          await page.keyboard.press('Enter')
        } else {
          await ui.locator('[data-role="recover"]').click()
        }
        await ui.locator('[data-role="banner-bar"]').waitFor({ state: 'hidden' })
        await waitLayout(page)
        await capture(page, `split-${widthKey}-02-recovered-preview.png`)

        const recoveredUi = await readUiState(page)
        assert.equal(recoveredUi.bannerHidden, true)
        assert.equal(recoveredUi.stage.kettleDensity, 'spacious')
        assert.equal(recoveredUi.stage.kettleSurface, 'accent-soft')
        assert.equal(recoveredUi.stage.kettleBorder, 'default')
        assert.equal(recoveredUi.stage.atlasCopyText, 'Return the library atlas · external v2')
        assert.equal(recoveredUi.activeDensity, 'spacious')
        assert.equal((await collectEvidence(page)).edits.length, 0, `${widthKey}: recovery must perform 0 writes`)

        const postRecoverActions = await readNonStaleActionsVisibility(page)
        assert.equal(postRecoverActions.staleAttr, 'false')
        assert.equal(postRecoverActions.cancelVisible, true, `${widthKey}: recovered cancel must be visible`)
        assert.equal(postRecoverActions.confirmVisible, true, `${widthKey}: recovered confirm must be visible`)
        assert.equal(postRecoverActions.cancelDisabled, false)
        assert.equal(postRecoverActions.confirmDisabled, false)

        const staleGate = await liveFrame(page).evaluate(async () => {
          try {
            const cur = await (window as unknown as { orca: { document: { get(): Promise<{ content: { kind: 'text'; text: string } }> } } }).orca.document.get()
            await (window as unknown as { orca: { document: { applyEdit(e: unknown): Promise<unknown> } } }).orca.document.applyEdit({
              baseVersion: 1,
              content: cur.content
            })
            return 'applied'
          } catch (error) {
            return error && typeof error === 'object' && 'code' in error ? String(error.code) : 'unknown'
          }
        })
        assert.equal(staleGate, 'conflict', `${widthKey}: baseVersion=1 gate must remain intact`)
        assert.equal((await collectEvidence(page)).edits.length, 0)

        if (widthKey === '520') {
          await tabToInspectorTarget(page, 'props-confirm', `${widthKey} confirm`)
          await page.keyboard.press('Enter')
        } else {
          await ui.locator('[data-inspector="props-confirm"]').click()
        }
        await page.waitForFunction(() => window.evidence.filter((e) => e.type === 'edit').length === 1)
        await waitLayout(page)
        await capture(page, `split-${widthKey}-03-confirmed.png`)

        const ev = await collectEvidence(page)
        assert.equal(ev.edits.length, 1)
        assert.equal(ev.edits[0]?.baseVersion, 2)
        assert.equal(ev.refused.length, 1, `${widthKey}: only the explicit baseVersion=1 probe should be refused`)
        assert.equal(ev.refused[0]?.code, 'conflict')
        const hostAfter = await readHostDoc(page)
        const kettleAfter = findNode(hostAfter.doc, 'all-row-kettle')!.node as CardNode
        const atlasAfter = findNode(hostAfter.doc, 'all-row-atlas-copy')!.node as TextNode
        assert.equal(kettleAfter.density, 'spacious')
        assert.equal(kettleAfter.surface, 'accent-soft')
        assert.equal(kettleAfter.border, 'default')
        assert.equal(atlasAfter.text, 'Return the library atlas · external v2')
        assert.deepEqual(pageErrors, [])
      } finally {
        await context.close()
      }
    }

    // 7b. Conflicting same-field narrow split: single banner resume bar, field non-occlusion,
    //     Tab/Enter (520) & mouse (680) discard (0 writes), external value kept.
    {
      const { context, page, ui, pageErrors } = await openSession(browser, preview.url)
      try {
        await selectNarrowPreset(page, widthKey)
        await pickKettleCard(page)
        await ui.locator('[data-card-density="spacious"]').click()
        await waitLayout(page)

        await pushExternal(page, externalSameFieldConflictText)
        await ui.locator('[data-role="banner-bar"]').waitFor({ state: 'visible' })
        await waitLayout(page)
        await capture(page, `split-${widthKey}-04-conflict-latest-canvas.png`)

        await verifyNarrowStaleLayoutAndHitTests(page, false, `${widthKey} conflict`)
        await sweepTabOrderSingleDecision(page, ['resume'], `${widthKey} conflict`)

        const conflictUi = await readUiState(page)
        assert.match(conflictUi.bannerText, /同一属性.*已被外部修改/)
        assert.match(conflictUi.propsStatusText, /同一属性.*已被外部修改/)
        assert.equal(conflictUi.stage.kettleDensity, 'comfortable')
        assert.equal((await collectEvidence(page)).edits.length, 0)

        if (widthKey === '520') {
          await tabToBannerRole(page, 'resume', `${widthKey} conflict resume`)
          await page.keyboard.press('Enter')
        } else {
          await ui.locator('[data-role="resume"]').click()
        }
        await ui.locator('[data-role="banner-bar"]').waitFor({ state: 'hidden' })
        await waitLayout(page)

        const afterDiscard = await readUiState(page)
        assert.equal(afterDiscard.stage.kettleDensity, 'comfortable')
        assert.equal((await collectEvidence(page)).edits.length, 0)
        const postDiscardActions = await readNonStaleActionsVisibility(page)
        assert.equal(postDiscardActions.staleAttr, 'false')
        assert.equal(postDiscardActions.cancelVisible, true)
        assert.equal(postDiscardActions.confirmVisible, true)
        assert.deepEqual(pageErrors, [])
      } finally {
        await context.close()
      }
    }

    // 7c. Read-only narrow split: single banner resume bar, field non-occlusion,
    //     mouse (520) & Tab/Enter (680) discard (0 writes), readOnly & external value kept.
    {
      const { context, page, ui, pageErrors } = await openSession(browser, preview.url)
      try {
        await selectNarrowPreset(page, widthKey)
        await pickKettleCard(page)
        await ui.locator('[data-card-density="spacious"]').click()
        await waitLayout(page)

        await pushExternal(page, externalAtlasText, { readOnly: true })
        await ui.locator('[data-role="banner-bar"]').waitFor({ state: 'visible' })
        await waitLayout(page)
        await capture(page, `split-${widthKey}-05-readonly-latest-canvas.png`)

        await verifyNarrowStaleLayoutAndHitTests(page, false, `${widthKey} readOnly`)
        await sweepTabOrderSingleDecision(page, ['resume'], `${widthKey} readOnly`)

        const roUi = await readUiState(page)
        assert.match(roUi.bannerText, /只读/)
        assert.match(roUi.propsStatusText, /只读/)
        assert.match(roUi.selectionSub, /只读/)
        assert.equal(roUi.stage.atlasCopyText, 'Return the library atlas · external v2')
        assert.equal((await collectEvidence(page)).edits.length, 0)

        if (widthKey === '520') {
          await ui.locator('[data-role="resume"]').click()
        } else {
          await tabToBannerRole(page, 'resume', `${widthKey} readOnly resume`)
          await page.keyboard.press('Enter')
        }
        await ui.locator('[data-role="banner-bar"]').waitFor({ state: 'hidden' })
        await waitLayout(page)

        const afterRoDiscard = await readUiState(page)
        assert.match(afterRoDiscard.selectionSub, /只读/)
        assert.equal(afterRoDiscard.stage.atlasCopyText, 'Return the library atlas · external v2')
        assert.equal((await collectEvidence(page)).edits.length, 0)
        assert.deepEqual(pageErrors, [])
      } finally {
        await context.close()
      }
    }

    console.log(
      `7. narrow split ${widthKey}px (non-conflicting, conflict, read-only): single top-banner decision bar (mouse + Tab/Enter), inspector stale actions display:none & out of Tab order, unsticky footer + field geometry/hit-test ok, 0-write recover/discard, confirm preserves external values`
    )
  }

  // 8. Artboard tab focus identity regression (wide desktop & 520 narrow split):
  //    Real keyboard Tab -> Completed -> Enter keeps focus on the same button and next Tab
  //    advances to mode-preview (no wrap to All); canvas filter navigation and mouse tab clicks
  //    do not steal focus; external rename updates in place without rebuilding buttons or stealing
  //    non-tab focus, and external removal of the focused screen falls back to the active tab.
  {
    const { context, page, ui, pageErrors } = await openSession(browser, preview.url)
    try {
      const stage = ui.locator('[data-role="stage"]')
      const allTab = ui.locator('button[data-screen-tab="screen-all"]')
      const activeTab = ui.locator('button[data-screen-tab="screen-active"]')
      const completedTab = ui.locator('button[data-screen-tab="screen-completed"]')

      const readFrameFocus = () =>
        liveFrame(page).evaluate(() => {
          const el = document.activeElement
          const tabs = document.querySelector('[data-role="screen-tabs"]')
          return {
            tag: el?.tagName ?? null,
            role: el?.getAttribute('data-role') ?? null,
            screenTab: el?.getAttribute('data-screen-tab') ?? null,
            ariaSelected: el?.getAttribute('aria-selected') ?? null,
            ariaCurrent: el?.getAttribute('aria-current') ?? null,
            focusVisible: el instanceof HTMLElement ? el.matches(':focus-visible') : false,
            inScreenTabs: Boolean(tabs && el && tabs.contains(el)),
            text: el?.textContent?.trim() ?? null
          }
        })

      const tabUntilScreenAll = async (label: string) => {
        for (let i = 0; i < 25; i += 1) {
          await page.keyboard.press('Tab')
          const state = await readFrameFocus()
          if (state.screenTab === 'screen-all') return state
        }
        throw new Error(`${label}: failed to reach screen-all tab via keyboard Tab`)
      }

      const runKeyboardCompletedFlow = async (label: 'wide' | '520') => {
        const completedHandle = await completedTab.elementHandle()
        assert.ok(completedHandle, `${label}: missing Completed tab button`)
        try {
          await tabUntilScreenAll(label)
          await page.keyboard.press('Tab')
          assert.equal((await readFrameFocus()).screenTab, 'screen-active', `${label}: Tab from All should reach Active`)
          await page.keyboard.press('Tab')
          assert.equal((await readFrameFocus()).screenTab, 'screen-completed', `${label}: Tab from Active should reach Completed`)

          await page.keyboard.press('Enter')
          await stage.locator('.artboard--v2[data-screen-id="screen-completed"]').waitFor({ state: 'visible' })
          await waitLayout(page)

          assert.equal(
            await completedHandle.evaluate((el) => el.isConnected && document.activeElement === el),
            true,
            `${label}: Enter must preserve the same Completed button node and focus`
          )
          const afterEnter = await readFrameFocus()
          assert.equal(afterEnter.screenTab, 'screen-completed')
          assert.equal(afterEnter.ariaSelected, 'true')
          assert.equal(afterEnter.ariaCurrent, 'page')
          assert.equal(afterEnter.focusVisible, true, `${label}: Completed tab must stay keyboard focus-visible`)
          assert.equal(await allTab.getAttribute('aria-current'), null, `${label}: inactive All tab must clear aria-current`)
          assert.equal(await allTab.getAttribute('aria-selected'), 'false')
          await capture(page, `artboard-focus-${label}-01-completed-enter.png`)

          await page.keyboard.press('Tab')
          const afterNextTab = await readFrameFocus()
          assert.equal(
            afterNextTab.role,
            'mode-preview',
            `${label}: next Tab after Completed must advance to mode-preview, not wrap to ${afterNextTab.screenTab ?? afterNextTab.tag}`
          )
          await capture(page, `artboard-focus-${label}-02-next-tab.png`)
          assert.equal((await collectEvidence(page)).edits.length, 0, `${label}: keyboard artboard switch must not applyEdit`)
        } finally {
          await completedHandle.dispose()
        }
      }

      // 8a. Wide desktop (1440) real keyboard Tab -> Completed -> Enter -> next Tab
      await runKeyboardCompletedFlow('wide')

      // 8b. Canvas filter navigation must not steal focus into screenTabs
      await stage.locator('[data-element-id="completed-filter-active"]').click()
      await stage.locator('.artboard--v2[data-screen-id="screen-active"]').waitFor({ state: 'visible' })
      await waitLayout(page)
      assert.equal((await readFrameFocus()).inScreenTabs, false, 'canvas filter navigation must not steal focus into screenTabs')
      assert.equal(await activeTab.getAttribute('aria-current'), 'page')

      // 8c. Mouse click on top artboard tab still navigates and updates active state
      await allTab.click()
      await stage.locator('.artboard--v2[data-screen-id="screen-all"]').waitFor({ state: 'visible' })
      await waitLayout(page)
      assert.equal(await allTab.getAttribute('aria-current'), 'page')

      // 8d. 520 narrow split real keyboard Tab -> Completed -> Enter -> next Tab
      await selectNarrowPreset(page, '520')
      await runKeyboardCompletedFlow('520')

      // 8e. External rename while non-tab focused (mode-preview) updates in place without rebuilding or stealing focus
      const completedHandle = await completedTab.elementHandle()
      assert.ok(completedHandle, 'missing Completed tab before external rename')
      try {
        const renamedV2Doc = parseDesignDocument(preview.originalText) as DesignDocumentV2
        const completedV2 = renamedV2Doc.screens.find((s) => s.id === 'screen-completed')
        assert.ok(completedV2)
        completedV2.name = 'Completed · v2'
        await pushExternal(page, serializeDesignDocument(renamedV2Doc))
        await waitLayout(page)
        assert.equal(
          await completedHandle.evaluate((el) => el.isConnected && el.textContent === 'Completed · v2'),
          true,
          'external rename must update Completed tab in place without rebuilding'
        )
        assert.equal((await readFrameFocus()).role, 'mode-preview', 'external update must not steal focus from non-tab controls')

        // 8f. Shift+Tab back to Completed tab, external rename keeps same button and focus
        await page.keyboard.press('Shift+Tab')
        assert.equal((await readFrameFocus()).screenTab, 'screen-completed')
        const renamedV3Doc = parseDesignDocument(preview.originalText) as DesignDocumentV2
        const completedV3 = renamedV3Doc.screens.find((s) => s.id === 'screen-completed')
        assert.ok(completedV3)
        completedV3.name = 'Completed · v3'
        await pushExternal(page, serializeDesignDocument(renamedV3Doc))
        await waitLayout(page)
        assert.equal(
          await completedHandle.evaluate((el) => el.isConnected && document.activeElement === el && el.textContent === 'Completed · v3'),
          true,
          'external rename while focused must preserve same Completed button and focus'
        )
      } finally {
        await completedHandle.dispose()
      }

      // 8g. External removal of currently focused screen falls back to active screen tab in screenTabs
      const trimmedDoc = parseDesignDocument(preview.originalText) as DesignDocumentV2
      const stripCompletedTarget = (node: DesignNode): DesignNode => {
        if ((node.kind === 'button' || node.kind === 'nav-item') && node.targetScreenId === 'screen-completed') {
          const copy = { ...node }
          delete copy.targetScreenId
          return copy
        }
        return node
      }
      trimmedDoc.screens = trimmedDoc.screens
        .filter((s) => s.id !== 'screen-completed')
        .map((s) => ({ ...s, root: mapNodes(s.root, stripCompletedTarget)! }))
      const trimmedText = serializeDesignDocument(parseDesignDocument(serializeDesignDocument(trimmedDoc)))
      await pushExternal(page, trimmedText)
      await stage.locator('.artboard--v2[data-screen-id="screen-all"]').waitFor({ state: 'visible' })
      await waitLayout(page)
      assert.equal(await completedTab.count(), 0)
      assert.equal(
        (await readFrameFocus()).screenTab,
        'screen-all',
        'when focused screen is removed externally, focus must fall back to active screen tab'
      )
      await page.keyboard.press('Tab')
      assert.equal((await readFrameFocus()).screenTab, 'screen-active')

      const ev = await collectEvidence(page)
      assert.equal(ev.edits.length, 0, 'keyboard/mouse/canvas/external tab checks must trigger zero applyEdit')
      assert.equal(ev.refused.length, 0)
      assert.deepEqual(pageErrors, [], `Artboard focus regression page errors: ${pageErrors.join('; ')}`)
    } finally {
      await context.close()
    }
    console.log(
      '8. artboard tab focus identity (wide + 520): real Tab -> Completed -> Enter preserves button & focus, next Tab advances to mode-preview (no wrap to All); canvas filter & mouse tab clicks keep non-tab focus; external rename/removal & 0 applyEdit ok'
    )
  }

  const fixtureShaAfter = createHash('sha256')
    .update(Buffer.from(await Bun.file(preview.fixturePath).arrayBuffer()))
    .digest('hex')
  assert.equal(fixtureShaAfter, TODOMVC_SHA256, 'source fixture SHA-256 changed')
  console.log(`ALL CHECKS PASSED (Chromium ${browser.version()}, fixture SHA-256 unchanged: ${fixtureShaAfter})`)
} finally {
  await browser?.close()
  preview?.stop()
}
