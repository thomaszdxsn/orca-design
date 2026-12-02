import { createHash } from 'node:crypto'
import { copyFile, mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { assert, test } from 'orca/testing'
import { isV2Document, parseDesignDocument, serializeDesignDocument } from '../editor/document'
import { parseDesignSystem, sampleDesignSystem, serializeDesignSystem } from '../editor/design-system'
import { buildDesignExport } from '../editor/export'
import { threeScreenDocument, twoScreenDocument } from '../editor/fixture'
import { exportDesign, parseExportArgs } from './export-design'

test('CLI args stay compatible and accept an optional design system flag', () => {
  assert.deepEqual(parseExportArgs(['a.odesign', 'out']), { input: 'a.odesign', destination: 'out' })
  assert.deepEqual(parseExportArgs(['a.odesign', 'out', '--design-system', 'c.odesign-system.json']), {
    input: 'a.odesign',
    destination: 'out',
    designSystem: 'c.odesign-system.json'
  })
  assert.deepEqual(parseExportArgs(['a.odesign', 'out', '--component-mapping', 'b.odesign-components.json', '--design-system', 'c.odesign-system.json']), {
    input: 'a.odesign', destination: 'out', componentMapping: 'b.odesign-components.json', designSystem: 'c.odesign-system.json'
  })
  assert.deepEqual(parseExportArgs(['a.odesign', 'out', '--handoff-notes', 'notes.odesign-handoff.json', '--design-system', 'colors', '--component-mapping', 'buttons']), {
    input: 'a.odesign', destination: 'out', handoffNotes: 'notes.odesign-handoff.json', designSystem: 'colors', componentMapping: 'buttons'
  })
  assert.deepEqual(
    parseExportArgs(['a.odesign', 'out', '--design-guide', 'guide.txt', '--handoff-notes', 'notes.odesign-handoff.json']),
    { input: 'a.odesign', destination: 'out', designGuide: 'guide.txt', handoffNotes: 'notes.odesign-handoff.json' }
  )
  assert.throws(() => parseExportArgs(['a.odesign', 'out', '--design-guide', 'a.txt', '--design-guide', 'b.txt']), /Usage:/)
  assert.throws(() => parseExportArgs(['a.odesign', 'out', '--design-guide']), /Usage:/)
  assert.throws(() => parseExportArgs(['a.odesign', 'out', '--design-guide', '--handoff-notes']), /Usage:/)
  assert.throws(() => parseExportArgs(['a.odesign', 'out', '--handoff-notes', 'a', '--handoff-notes', 'b']), /Usage:/)
  assert.throws(() => parseExportArgs(['a.odesign', 'out', '--handoff-notes', '--design-system']), /Usage:/)
  assert.throws(() => parseExportArgs(['a.odesign', 'out', '--component-mapping', 'a', '--component-mapping', 'b']), /Usage:/)
  assert.throws(() => parseExportArgs(['a.odesign', 'out', '--component-mapping']), /Usage:/)
  assert.throws(() => parseExportArgs(['a.odesign']), /Usage:/)
  assert.throws(() => parseExportArgs(['a.odesign', 'out', 'extra']))
  assert.throws(() => parseExportArgs(['a.odesign', 'out', '--design-system']))
})

test('CLI writes the same pair with or without an explicit color file', async () => {
  const root = await mkdtemp(join(tmpdir(), 'odesign-export-'))
  try {
    const designPath = join(root, 'demo.odesign')
    const systemPath = join(root, 'project-colors.odesign-system.json')
    await writeFile(designPath, serializeDesignDocument(twoScreenDocument()))
    await writeFile(systemPath, serializeDesignSystem(sampleDesignSystem()))
    await exportDesign(designPath, join(root, 'plain'))
    const plain = JSON.parse(await readFile(join(root, 'plain', 'handoff.json'), 'utf8')) as {
      notProvided: string[]
      designTokens?: unknown
    }
    assert.deepEqual(plain.notProvided, ['designTokens', 'interactionStates', 'requirements'])
    assert.equal('designTokens' in plain, false)
    await exportDesign(designPath, join(root, 'themed'), systemPath)
    const themed = JSON.parse(await readFile(join(root, 'themed', 'handoff.json'), 'utf8')) as {
      notProvided: string[]
      designTokens: { colors: { primary: string } }
    }
    assert.deepEqual(themed.notProvided, ['interactionStates', 'requirements'])
    assert.equal(themed.designTokens.colors.primary, '#2563EB')
    const html = await readFile(join(root, 'themed', 'review.html'), 'utf8')
    assert.equal(html.includes('--odesign-primary: #2563EB'), true)
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test('invalid design system does not create the destination', async () => {
  const root = await mkdtemp(join(tmpdir(), 'odesign-export-bad-'))
  try {
    const designPath = join(root, 'demo.odesign')
    const systemPath = join(root, 'bad.odesign-system.json')
    await writeFile(designPath, serializeDesignDocument(twoScreenDocument()))
    await writeFile(systemPath, '{"schemaVersion":1,"colors":{"surface":"red"}}\n')
    await assert.rejects(() => exportDesign(designPath, join(root, 'out'), systemPath), /#RRGGBB/)
    await assert.rejects(() => readFile(join(root, 'out', 'review.html')))
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test('repository example matches the synthetic sample', async () => {
  const here = dirname(fileURLToPath(import.meta.url))
  const text = await readFile(join(here, '../examples/project-colors.odesign-system.json'), 'utf8')
  assert.deepEqual(parseDesignSystem(text), sampleDesignSystem())
})

test('CLI binds the raw mapping bytes independently of saved design and palette; HTML is unchanged', async () => {
  const root = await mkdtemp(join(tmpdir(), 'odesign-button-export-'))
  try {
    const designPath = join(root, 'demo.odesign')
    const mappingPath = join(root, 'project-buttons.odesign-components.json')
    const systemPath = join(root, 'project-colors.odesign-system.json')
    const example = await readFile(new URL('../examples/project-buttons.odesign-components.json', import.meta.url), 'utf8')
    const mapping = ` \n${example}\n`
    const document = serializeDesignDocument(threeScreenDocument())
    const palette = serializeDesignSystem(sampleDesignSystem())
    await writeFile(designPath, document)
    await writeFile(mappingPath, mapping)
    await writeFile(systemPath, palette)
    await exportDesign(designPath, join(root, 'palette-only'), systemPath)
    await exportDesign(designPath, join(root, 'both'), systemPath, mappingPath)
    const output = await readFile(join(root, 'both', 'handoff.json'), 'utf8')
    const { source, designSystem, componentMapping } = JSON.parse(output)
    const sha256 = (text: string) => createHash('sha256').update(text).digest('hex')
    assert.equal(source.sha256, sha256(document))
    assert.equal(designSystem.source.sha256, sha256(palette))
    assert.deepEqual(componentMapping, {
      schemaVersion: 1,
      source: { sha256: sha256(mapping) },
      matches: ['list-open-alpha', 'detail-edit', 'detail-back', 'edit-back'].map((elementId) => ({
        elementId, sourcePath: 'src/ProjectButton.js', exportName: 'ProjectButton'
      }))
    })
    assert.equal(await readFile(join(root, 'both', 'review.html'), 'utf8'), await readFile(join(root, 'palette-only', 'review.html'), 'utf8'))
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test('explicit CLI mapping for a different document or an invalid target never creates a destination', async () => {
  const root = await mkdtemp(join(tmpdir(), 'odesign-button-reject-'))
  try {
    const designPath = join(root, 'demo.odesign')
    const mappingPath = join(root, 'project-buttons.odesign-components.json')
    const destination = join(root, 'out')
    const document = serializeDesignDocument(twoScreenDocument())
    await writeFile(designPath, document)
    const mapping = {
      schemaVersion: 1,
      documentId: 'proto-projects-edit',
      buttons: [{ elementId: 'list-open-alpha', sourcePath: 'src/ProjectButton.js', exportName: 'ProjectButton' }]
    }
    await writeFile(mappingPath, JSON.stringify(mapping))
    await assert.rejects(() => exportDesign(designPath, destination, undefined, mappingPath), /does not match saved document/)
    await assert.rejects(() => stat(destination), { code: 'ENOENT' })
    mapping.documentId = 'proto-projects'
    mapping.buttons[0].elementId = 'list-title'
    await writeFile(mappingPath, JSON.stringify(mapping))
    await assert.rejects(() => exportDesign(designPath, destination, undefined, mappingPath), /not a button/)
    await assert.rejects(() => stat(destination), { code: 'ENOENT' })
    assert.equal(await readFile(designPath, 'utf8'), document)
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test('CLI combines human notes with palette and mapping, and refuses to export against different raw bytes', async () => {
  const root = await mkdtemp(join(tmpdir(), 'odesign-notes-export-'))
  try {
    const designPath = join(root, 'demo.odesign')
    const notesPath = join(root, 'notes.odesign-handoff.json')
    const colorsPath = fileURLToPath(new URL('../examples/project-colors.odesign-system.json', import.meta.url))
    const mappingPath = fileURLToPath(new URL('../examples/project-buttons.odesign-components.json', import.meta.url))
    const example = await readFile(new URL('../examples/project-detail.odesign-handoff.json', import.meta.url), 'utf8')
    const rawNotes = ` \n${example}`
    const design = serializeDesignDocument(threeScreenDocument())
    await writeFile(designPath, design)
    await writeFile(notesPath, rawNotes)
    const base = join(root, 'base')
    const all = join(root, 'all')
    await exportDesign(designPath, base, colorsPath, mappingPath)
    await exportDesign(designPath, all, colorsPath, mappingPath, notesPath)
    const original = JSON.parse(await readFile(join(base, 'handoff.json'), 'utf8'))
    const { handoffNotes, requirements, interactionStates, ...remaining } = JSON.parse(await readFile(join(all, 'handoff.json'), 'utf8'))
    const sha256 = (text: string) => createHash('sha256').update(text).digest('hex')
    assert.deepEqual(handoffNotes, { schemaVersion: 1, source: { sha256: sha256(rawNotes) } })
    assert.equal(remaining.source.sha256, sha256(design))
    assert.deepEqual(remaining.notProvided, [])
    assert.deepEqual({ ...remaining, notProvided: original.notProvided }, original)
    assert.deepEqual(requirements[0], {
      screenId: 'screen-detail', text: '返回列表时保留用户离开列表前的筛选条件和滚动位置。'
    })
    assert.deepEqual(interactionStates[1], {
      screenId: 'screen-detail', text: '读取失败：显示错误和重试入口；重试在当前详情页重新读取。'
    })
    assert.equal(await readFile(join(all, 'review.html'), 'utf8'), await readFile(join(base, 'review.html'), 'utf8'))
    assert.equal(await readFile(designPath, 'utf8'), design)
    assert.equal(await readFile(notesPath, 'utf8'), rawNotes)

    const differentBytes = ` ${design}`
    const refused = join(root, 'refused')
    await writeFile(designPath, differentBytes)
    await assert.rejects(() => exportDesign(designPath, refused, colorsPath, mappingPath, notesPath), /原始字节摘要不同/)
    await assert.rejects(() => stat(refused), { code: 'ENOENT' })
    assert.equal(await readFile(designPath, 'utf8'), differentBytes)
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test('CLI and shared export deliver TodoMVC v2 tokens with matching HTML; original bytes stay put', async () => {
  const todoPath = fileURLToPath(new URL('../examples/todomvc-harbor.odesign', import.meta.url))
  const original = await readFile(todoPath)
  const todoSha = createHash('sha256').update(original).digest('hex')
  assert.equal(todoSha, '2e5af1b98ca21b6612416886808b11cb036e49e001364a09822faeb1c288144b')
  const document = parseDesignDocument(original.toString('utf8'))
  assert.equal(isV2Document(document), true)
  if (!isV2Document(document)) throw new Error('expected v2 TodoMVC document')
  assert.equal(document.tokens.colors.accent, '#3F6F6A')
  const root = await mkdtemp(join(tmpdir(), 'odesign-todomvc-export-'))
  try {
    const copyPath = join(root, 'todomvc-harbor.odesign')
    await copyFile(todoPath, copyPath)
    const cliOut = join(root, 'cli-out')
    await exportDesign(copyPath, cliOut)
    const shared = await buildDesignExport(original)
    const cliHandoff = await readFile(join(cliOut, 'handoff.json'), 'utf8')
    const cliHtml = await readFile(join(cliOut, 'review.html'), 'utf8')
    assert.equal(cliHandoff, shared.handoff)
    assert.equal(cliHtml, shared.html)
    const payload = JSON.parse(cliHandoff) as {
      source: { sha256: string }
      designTokens: {
        tokens: { colors: Record<string, string>; typography?: { baseSize?: number } }
        source: { kind: string }
        colors?: unknown
      }
      designSystem?: unknown
      notProvided: string[]
    }
    assert.equal(payload.source.sha256, todoSha)
    assert.deepEqual(payload.designTokens.tokens, document.tokens)
    assert.equal(payload.designTokens.tokens.colors.canvas, '#F4F1EA')
    assert.equal(payload.designTokens.tokens.colors.accent, '#3F6F6A')
    assert.equal(payload.designTokens.tokens.typography?.baseSize, 15)
    assert.equal('info' in payload.designTokens.tokens.colors, false)
    assert.deepEqual(payload.designTokens.source, { kind: 'document' })
    assert.equal('colors' in payload.designTokens, false)
    assert.equal('designSystem' in payload, false)
    assert.deepEqual(payload.notProvided, ['interactionStates', 'requirements'])
    assert.match(cliHtml, /--od-canvas: #F4F1EA/)
    assert.match(cliHtml, /--od-accent: var\(--odesign-primary, #3F6F6A\)/)
    assert.match(cliHtml, /--od-base-size: 15px/)
    assert.equal(cliHtml.includes('--odesign-primary:'), false)
    assert.match(cliHtml, /<h1 class="review-title">TodoMVC · Harbor weekend list（合成验收稿）<\/h1>/)
    assert.match(cliHtml, /<nav class="review-nav" aria-label="画板"><a href="#screen-all">All<\/a><a href="#screen-active">Active<\/a><a href="#screen-completed">Completed<\/a><\/nav>/)
    assert.equal(/<script[\s>/]/i.test(cliHtml), false)
    assert.equal(/<nav class="review-nav"[^>]*>[\s\S]*?<\/nav>/.exec(cliHtml)?.[0].includes('aria-current') ?? true, false)


    const systemPath = join(root, 'project-colors.odesign-system.json')
    const overlay = sampleDesignSystem()
    const overlayBytes = serializeDesignSystem(overlay)
    await writeFile(systemPath, overlayBytes)
    const overlayOut = join(root, 'cli-overlay')
    await exportDesign(copyPath, overlayOut, systemPath)
    const overlayShared = await buildDesignExport(original, Buffer.from(overlayBytes))
    const overlayHandoff = await readFile(join(overlayOut, 'handoff.json'), 'utf8')
    const overlayHtml = await readFile(join(overlayOut, 'review.html'), 'utf8')
    assert.equal(overlayHandoff, overlayShared.handoff)
    assert.equal(overlayHtml, overlayShared.html)
    const overlayPayload = JSON.parse(overlayHandoff) as {
      source: { sha256: string }
      designTokens: {
        tokens: { colors: { accent: string } }
        colors: { primary: string }
        source: { kind: string }
      }
      designSystem: { source: { sha256: string } }
      notProvided: string[]
    }
    assert.equal(overlayPayload.source.sha256, todoSha)
    assert.deepEqual(overlayPayload.designTokens.tokens, document.tokens)
    assert.equal(overlayPayload.designTokens.tokens.colors.accent, '#3F6F6A')
    assert.deepEqual(overlayPayload.designTokens.colors, overlay.colors)
    assert.equal(overlayPayload.designTokens.colors.primary, '#2563EB')
    assert.deepEqual(overlayPayload.designTokens.source, { kind: 'document' })
    assert.equal(overlayPayload.designSystem.source.sha256, createHash('sha256').update(overlayBytes).digest('hex'))
    assert.deepEqual(overlayPayload.notProvided, ['interactionStates', 'requirements'])
    assert.match(overlayHtml, /--od-canvas: #F4F1EA/)
    assert.match(overlayHtml, /--od-accent: var\(--odesign-primary, #3F6F6A\)/)
    assert.match(overlayHtml, /--odesign-primary: #2563EB/)
    assert.equal(createHash('sha256').update(await readFile(todoPath)).digest('hex'), todoSha)
    assert.equal(Buffer.from(await readFile(copyPath)).equals(original), true)
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test('TodoMVC Harbor legacy byte-compatibility, decision with/without guide, bytes-recorded guide, and counterexamples', async () => {
  const todoPath = fileURLToPath(new URL('../examples/todomvc-harbor.odesign', import.meta.url))
  const original = await readFile(todoPath)
  const sha256 = (data: Buffer | string) => createHash('sha256').update(data).digest('hex')
  const todoSha = sha256(original)
  assert.equal(todoSha, '2e5af1b98ca21b6612416886808b11cb036e49e001364a09822faeb1c288144b')
  const LEGACY_HARBOR_HANDOFF_SHA256 = 'f2bc671ab261fe4b90b59f0998ad9f54446b35394755c71732858b5db1f07fc5'

  const root = await mkdtemp(join(tmpdir(), 'odesign-harbor-provenance-'))
  try {
    const copyPath = join(root, 'todomvc-harbor.odesign')
    await copyFile(todoPath, copyPath)

    const guideText = [
      'Harbor TodoMVC 视觉规范（合成测试）：',
      '保持暖灰底色 #F4F1EA 与深青强调色 #3F6F6A；紧凑任务行单排展示开关与 Done 徽标。',
      'GUIDE_RAW_CONTENT_MUST_NOT_APPEAR_IN_HANDOFF'
    ].join('\n')
    const guidePath = join(root, 'harbor-visual-guide.txt')
    await writeFile(guidePath, guideText, 'utf8')
    const guideSha = sha256(guideText)

    const decisionWithGuideNotesText = JSON.stringify(
      {
        schemaVersion: 1,
        sha256: todoSha,
        documentId: 'todomvc-harbor-list',
        designGuide: { sha256: guideSha },
        screens: [
          {
            screenId: 'screen-all',
            requirements: ['保留底部 3 items left 计数与 All / Active / Completed 筛选切换。'],
            decision: {
              status: 'approved',
              note: 'All 主列表画板已由用户确认，编码 agent 按本版紧凑行与底部筛选栏实现。'
            }
          },
          {
            screenId: 'screen-completed',
            decision: {
              status: 'not-covered',
              note: 'Completed 批量清理交互暂未在本轮覆盖，不视为获批。'
            }
          }
        ]
      },
      null,
      2
    )
    const decisionWithGuideNotesPath = join(root, 'harbor-decision-guide.odesign-handoff.json')
    await writeFile(decisionWithGuideNotesPath, decisionWithGuideNotesText, 'utf8')
    const decisionWithGuideNotesSha = sha256(decisionWithGuideNotesText)

    const decisionNoGuideNotesText = JSON.stringify(
      {
        schemaVersion: 1,
        sha256: todoSha,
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
    const decisionNoGuideNotesPath = join(root, 'harbor-decision-only.odesign-handoff.json')
    await writeFile(decisionNoGuideNotesPath, decisionNoGuideNotesText, 'utf8')
    const decisionNoGuideNotesSha = sha256(decisionNoGuideNotesText)

    const legacyNotesText = JSON.stringify(
      {
        schemaVersion: 1,
        sha256: todoSha,
        documentId: 'todomvc-harbor-list',
        screens: [
          {
            screenId: 'screen-all',
            requirements: ['老交接仅记录功能需求，不声明审批或设计规范。']
          }
        ]
      },
      null,
      2
    )
    const legacyNotesPath = join(root, 'harbor-legacy.odesign-handoff.json')
    await writeFile(legacyNotesPath, legacyNotesText, 'utf8')
    const legacyNotesSha = sha256(legacyNotesText)

    // 0. Plain no-option baseline MUST stay byte-for-byte identical to main golden SHA-256
    const plainOut = join(root, 'plain')
    await exportDesign(copyPath, plainOut)
    const plainHtml = await readFile(join(plainOut, 'review.html'), 'utf8')
    const plainHandoffRaw = await readFile(join(plainOut, 'handoff.json'), 'utf8')
    assert.equal(sha256(plainHandoffRaw), LEGACY_HARBOR_HANDOFF_SHA256)
    assert.equal('provenance' in JSON.parse(plainHandoffRaw), false)

    // 1. Legacy v1 requirements-only handoff MUST omit provenance (byte-compatible with v1 contract)
    const legacyOut = join(root, 'legacy-notes')
    await exportDesign(copyPath, legacyOut, undefined, undefined, legacyNotesPath)
    const legacyHandoffRaw = await readFile(join(legacyOut, 'handoff.json'), 'utf8')
    const legacyHtml = await readFile(join(legacyOut, 'review.html'), 'utf8')
    const legacy = JSON.parse(legacyHandoffRaw)
    assert.equal(legacyHtml, plainHtml)
    assert.equal('provenance' in legacy, false)
    assert.equal(legacy.handoffVersion, 1)
    assert.equal(legacy.source.sha256, todoSha)
    assert.deepEqual(legacy.handoffNotes, { schemaVersion: 1, source: { sha256: legacyNotesSha } })
    assert.deepEqual(legacy.notProvided, ['interactionStates'])

    // 2. New decision + matching design guide -> declaration-matched
    const withGuideOut = join(root, 'decision-with-guide')
    await exportDesign(copyPath, withGuideOut, undefined, undefined, decisionWithGuideNotesPath, guidePath)
    const withGuideRaw = await readFile(join(withGuideOut, 'handoff.json'), 'utf8')
    const withGuideHtml = await readFile(join(withGuideOut, 'review.html'), 'utf8')
    const withGuide = JSON.parse(withGuideRaw)
    assert.equal(withGuideHtml, plainHtml)
    assert.equal(withGuideHtml.includes('GUIDE_RAW_CONTENT_MUST_NOT_APPEAR_IN_HANDOFF'), false)
    assert.equal(withGuideHtml.includes('编码 agent 按本版紧凑行'), false)
    assert.equal(withGuideRaw.includes('GUIDE_RAW_CONTENT_MUST_NOT_APPEAR_IN_HANDOFF'), false)
    assert.equal(withGuideRaw.includes(root), false)
    assert.equal(withGuideRaw.includes('harbor-visual-guide.txt'), false)
    assert.equal(withGuideRaw.includes('harbor-decision-guide.odesign-handoff.json'), false)
    assert.equal(withGuideRaw.includes('--exec'), false)
    assert.equal(withGuide.handoffVersion, 1)
    assert.equal(withGuide.source.sha256, todoSha)
    assert.equal(withGuide.document.documentId, 'todomvc-harbor-list')
    assert.deepEqual(withGuide.handoffNotes, { schemaVersion: 1, source: { sha256: decisionWithGuideNotesSha } })
    assert.deepEqual(withGuide.notProvided, ['interactionStates'])
    assert.deepEqual(withGuide.provenance, {
      decisions: {
        source: 'user-declared',
        screens: [
          {
            screenId: 'screen-all',
            decision: 'approved',
            note: 'All 主列表画板已由用户确认，编码 agent 按本版紧凑行与底部筛选栏实现。'
          },
          { screenId: 'screen-active', decision: 'not-declared' },
          {
            screenId: 'screen-completed',
            decision: 'not-covered',
            note: 'Completed 批量清理交互暂未在本轮覆盖，不视为获批。'
          }
        ]
      },
      designGuide: { status: 'declaration-matched', sha256: guideSha },
      verificationBoundary: {
        authorOrApprovalVerified: false,
        generatorGuideReadVerified: false,
        guideComplianceVerified: false
      },
      nextStepCommand: 'bun scripts/odesign.ts open <saved.odesign>'
    })

    // 3. New decision WITHOUT design guide -> designGuide is explicitly not-provided
    const noGuideOut = join(root, 'decision-no-guide')
    await exportDesign(copyPath, noGuideOut, undefined, undefined, decisionNoGuideNotesPath)
    const noGuideRaw = await readFile(join(noGuideOut, 'handoff.json'), 'utf8')
    const noGuideHtml = await readFile(join(noGuideOut, 'review.html'), 'utf8')
    const noGuide = JSON.parse(noGuideRaw)
    assert.equal(noGuideHtml, plainHtml)
    assert.deepEqual(noGuide.handoffNotes, { schemaVersion: 1, source: { sha256: decisionNoGuideNotesSha } })
    assert.deepEqual(noGuide.notProvided, ['interactionStates', 'requirements'])
    assert.deepEqual(noGuide.provenance, {
      decisions: {
        source: 'user-declared',
        screens: [
          {
            screenId: 'screen-all',
            decision: 'approved',
            note: '仅确认 All 主列表画板，未提供外部设计规范。'
          },
          { screenId: 'screen-active', decision: 'not-declared' },
          { screenId: 'screen-completed', decision: 'not-declared' }
        ]
      },
      designGuide: { status: 'not-provided' },
      verificationBoundary: {
        authorOrApprovalVerified: false,
        generatorGuideReadVerified: false,
        guideComplianceVerified: false
      },
      nextStepCommand: 'bun scripts/odesign.ts open <saved.odesign>'
    })

    // 4. Export with guide file ONLY (no user usage declaration) -> bytes-recorded, never declaration-matched
    const guideOnlyOut = join(root, 'guide-only')
    await exportDesign(copyPath, guideOnlyOut, undefined, undefined, undefined, guidePath)
    const guideOnlyRaw = await readFile(join(guideOnlyOut, 'handoff.json'), 'utf8')
    const guideOnlyHtml = await readFile(join(guideOnlyOut, 'review.html'), 'utf8')
    const guideOnly = JSON.parse(guideOnlyRaw)
    assert.equal(guideOnlyHtml, plainHtml)
    assert.deepEqual(guideOnly.provenance, {
      decisions: {
        source: 'not-provided',
        screens: [
          { screenId: 'screen-all', decision: 'not-declared' },
          { screenId: 'screen-active', decision: 'not-declared' },
          { screenId: 'screen-completed', decision: 'not-declared' }
        ]
      },
      designGuide: { status: 'bytes-recorded', sha256: guideSha },
      verificationBoundary: {
        authorOrApprovalVerified: false,
        generatorGuideReadVerified: false,
        guideComplianceVerified: false
      },
      nextStepCommand: 'bun scripts/odesign.ts open <saved.odesign>'
    })

    // Counterexample 1: whitespace-only change to saved .odesign makes handoff notes stale
    const staleDesignPath = join(root, 'stale-whitespace.odesign')
    const staleBytes = Buffer.concat([original, Buffer.from('\n')])
    await writeFile(staleDesignPath, staleBytes)
    const staleOut = join(root, 'refused-stale')
    await assert.rejects(
      () => exportDesign(staleDesignPath, staleOut, undefined, undefined, decisionWithGuideNotesPath, guidePath),
      /原始字节摘要不同/
    )
    await assert.rejects(() => stat(staleOut), { code: 'ENOENT' })
    assert.equal(sha256(await readFile(staleDesignPath)), sha256(staleBytes))

    // Counterexample 2: wrong screen target (element ID instead of screenId)
    const badTargetPath = join(root, 'bad-target.odesign-handoff.json')
    const badTargetText = JSON.stringify({
      schemaVersion: 1,
      sha256: todoSha,
      documentId: 'todomvc-harbor-list',
      screens: [{ screenId: 'all-row-kettle', decision: { status: 'approved' } }]
    })
    await writeFile(badTargetPath, badTargetText, 'utf8')
    const badTargetOut = join(root, 'refused-bad-target')
    await assert.rejects(
      () => exportDesign(copyPath, badTargetOut, undefined, undefined, badTargetPath),
      /画板不存在：all-row-kettle/
    )
    await assert.rejects(() => stat(badTargetOut), { code: 'ENOENT' })

    // Counterexample 3: contradictory design guide digest MUST reject
    const alteredGuidePath = join(root, 'altered-guide.txt')
    const alteredGuideText = `${guideText} `
    await writeFile(alteredGuidePath, alteredGuideText, 'utf8')
    const mismatchOut = join(root, 'refused-guide-mismatch')
    await assert.rejects(
      () => exportDesign(copyPath, mismatchOut, undefined, undefined, decisionWithGuideNotesPath, alteredGuidePath),
      /原始字节摘要不符/
    )
    await assert.rejects(() => stat(mismatchOut), { code: 'ENOENT' })

    // Counterexample 4: HTML/script design guide rejected without creating output dir
    const badGuidePath = join(root, 'malicious.html')
    await writeFile(badGuidePath, '<!doctype html><script>alert(1)</script>', 'utf8')
    const badGuideOut = join(root, 'refused-bad-guide')
    await assert.rejects(
      () => exportDesign(copyPath, badGuideOut, undefined, undefined, undefined, badGuidePath),
      /不能是 HTML\/CSS 或 \.odesign 文档/
    )
    await assert.rejects(() => stat(badGuideOut), { code: 'ENOENT' })

    // All input file hashes stay intact
    assert.equal(sha256(await readFile(todoPath)), todoSha)
    assert.equal(sha256(await readFile(copyPath)), todoSha)
    assert.equal(sha256(await readFile(guidePath)), guideSha)
    assert.equal(sha256(await readFile(decisionWithGuideNotesPath)), decisionWithGuideNotesSha)
    assert.equal(sha256(await readFile(decisionNoGuideNotesPath)), decisionNoGuideNotesSha)
    assert.equal(sha256(await readFile(legacyNotesPath)), legacyNotesSha)
    assert.equal(sha256(await readFile(badTargetPath)), sha256(badTargetText))
    assert.equal(sha256(await readFile(alteredGuidePath)), sha256(alteredGuideText))
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})
