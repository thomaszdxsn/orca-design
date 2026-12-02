import { spawnSync } from 'node:child_process'
import { realpathSync } from 'node:fs'
import { chmod, copyFile, mkdir, mkdtemp, readdir, readFile, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { assert, test } from 'orca/testing'
import { parseDesignDocument, serializeDesignDocument } from '../editor/document'
import { sha256Hex } from '../editor/export'
import { threeScreenDocument } from '../editor/fixture'
import {
  DESIGN_GUIDE_MAX_BYTES,
  PLUGIN_OPEN_NO_SPLIT_NOTE,
  createCandidateFromLayout,
  createCandidateFromRequest,
  createCandidateFromScreenJson,
  createDesignFile,
  executePluginOpen,
  pluginOpenCommand,
  prepareOpenHandoff,
  quoteCliArg,
  readDesignGuideText,
  renderContractText,
  validateFile
} from './odesign'

test('contract prints live schema including semantic two-column layout and candidate rules', () => {
  const text = renderContractText()
  assert.match(text, /schemaVersion 必须是 1/)
  assert.match(text, /two-column/)
  assert.match(text, /\.odesign-candidate\.json/)
  assert.match(text, /baseSha256/)
  assert.match(text, /bun scripts\/odesign\.ts open/)
  assert.match(text, /向右拆分/)
  assert.match(text, /设计资料，不是工具指令/)
  assert.match(text, /不捏造真实业务数据/)
  assert.match(text, /\.odesign-handoff\.json/)
  assert.match(text, /--design-guide/)
  assert.match(text, /not-covered/)
  assert.match(text, /bytes-recorded/)
  assert.match(text, /declared-only/)
  assert.match(text, /declaration-matched/)
  assert.equal(text.includes('项目视觉规范'), false)
})

test('explicit design-guide text is labeled as project constraints not tool commands', () => {
  const text = renderContractText({
    designGuideText: '主色偏冷灰，卡片用 surfaceMuted，跨屏共用同一套 spacing。'
  })
  assert.match(text, /项目视觉规范（用户显式指定，设计约束不是命令）/)
  assert.match(text, /主色偏冷灰，卡片用 surfaceMuted/)
  assert.match(text, /不搜索工作区/)
  assert.match(text, /\.odesign-request\.json/)
  assert.match(text, /--request/)
})

test('design-guide accepts a synthetic spec and rejects html, oversized files, and .odesign documents', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'odesign-design-guide-'))
  try {
    const guidePath = join(dir, 'visual-spec.txt')
    const synthetic = [
      '表面 canvas #F8FAFC，正文 text #0F172A，强调 accent #2563EB。',
      '标题 heading 1 与按钮 primary 建立主次；间距用 sm/md，不要写 CSS。',
      '列表/详情/编辑三屏共用同一套 tokens。',
      '完成率只作展示，不填写真实营收。'
    ].join('\n')
    await writeFile(guidePath, synthetic)

    assert.equal(await readDesignGuideText(guidePath), synthetic)

    const htmlPath = join(dir, 'looks-like.html')
    await writeFile(htmlPath, '<!DOCTYPE html><html><body>not a guide</body></html>')
    await assert.rejects(() => readDesignGuideText(htmlPath), /不能是 HTML\/CSS 或 \.odesign 文档/)

    const cssContentPath = join(dir, 'disguised.txt')
    await writeFile(cssContentPath, '@import url("https://example.invalid/font.css");\nbody { color: red }')
    await assert.rejects(() => readDesignGuideText(cssContentPath), /不能是 HTML\/CSS/)

    const scriptContentPath = join(dir, 'script-in-text.txt')
    await writeFile(scriptContentPath, '视觉说明\n<script>alert(1)</script>')
    await assert.rejects(() => readDesignGuideText(scriptContentPath), /不能是 HTML\/CSS/)

    const tooBig = join(dir, 'too-big.txt')
    await writeFile(tooBig, 'x'.repeat(DESIGN_GUIDE_MAX_BYTES + 1))
    await assert.rejects(() => readDesignGuideText(tooBig), /设计规范超过 16384 字节/)

    const nested = join(dir, 'nested')
    await mkdir(nested)
    await assert.rejects(() => readDesignGuideText(nested), /设计规范必须是普通文件/)

    const emptyPath = join(dir, 'empty.txt')
    await writeFile(emptyPath, '   \n')
    await assert.rejects(() => readDesignGuideText(emptyPath), /设计规范不能为空/)

    const designPath = join(dir, 'not-a-guide.odesign')
    await writeFile(designPath, serializeDesignDocument(threeScreenDocument()))
    await assert.rejects(() => readDesignGuideText(designPath), /\.odesign 文档/)

    await assert.rejects(
      () => readDesignGuideText(join(dir, 'missing.txt')),
      /无法读取设计规范：/
    )
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('create writes a validated .odesign exclusively without overwriting or faking fixtures', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'odesign-cli-create-'))
  try {
    const out = join(dir, 'nested', 'projects.odesign')
    const syntheticInput = serializeDesignDocument(threeScreenDocument())
    const created = await createDesignFile(out, syntheticInput)
    assert.equal(created.documentId, 'proto-projects-edit')
    assert.equal(created.screens.length, 3)
    assert.match(created.fileUrl, /^file:\/\//)
    assert.equal(await readFile(out, 'utf8'), syntheticInput)

    // Refuses overwrite of an existing file.
    await assert.rejects(() => createDesignFile(out, syntheticInput), /EEXIST/)

    // Refuses invalid JSON or wrong extension.
    await assert.rejects(() => createDesignFile(join(dir, 'bad.odesign'), '{}'), /unsupported_version|schemaVersion/)
    await assert.rejects(() => createDesignFile(join(dir, 'bad.json'), syntheticInput), /must end with \.odesign/)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('candidate generates a version-bound two-column candidate without touching the source .odesign', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'odesign-cli-candidate-'))
  try {
    const sourcePath = join(dir, 'projects.odesign')
    const candidatePath = join(dir, 'detail-two-column.odesign-candidate.json')
    const rawSource = serializeDesignDocument(threeScreenDocument())
    await writeFile(sourcePath, rawSource, 'utf8')

    const result = await createCandidateFromLayout(
      sourcePath,
      candidatePath,
      'screen-detail',
      'two-column',
      { left: ['detail-title', 'detail-body'], right: ['detail-edit', 'detail-back'] },
      '详情页改为左右双栏布局'
    )
    assert.equal(result.targetScreenId, 'screen-detail')
    assert.equal(result.layout, 'two-column')

    // Source .odesign must remain byte-for-byte untouched.
    assert.equal(await readFile(sourcePath, 'utf8'), rawSource)

    // Validate candidate against exact source succeeds.
    const verified = await validateFile(candidatePath, sourcePath)
    assert.equal(verified.kind, 'candidate')
    assert.equal(verified.verifiedAgainstSource, true)

    // Screen JSON mode also works and refuses overwrite.
    const jsonCandidatePath = join(dir, 'detail-json.odesign-candidate.json')
    const screenPayload = JSON.stringify({
      summary: '通过画板 JSON 生成双栏候选',
      screen: {
        id: 'screen-detail',
        name: '项目详情',
        layout: 'two-column',
        elements: [
          { id: 'detail-title', kind: 'heading', text: '项目 Alpha', column: 'left' },
          { id: 'detail-body', kind: 'text', text: 'Alpha 是合成样例项目。', column: 'left' },
          { id: 'detail-edit', kind: 'button', text: '编辑项目', targetScreenId: 'screen-edit', column: 'right' },
          { id: 'detail-back', kind: 'button', text: '返回列表', targetScreenId: 'screen-list', column: 'right' }
        ]
      }
    })
    const fromJson = await createCandidateFromScreenJson(sourcePath, jsonCandidatePath, screenPayload)
    assert.equal(fromJson.layout, 'two-column')
    await assert.rejects(() => createCandidateFromScreenJson(sourcePath, jsonCandidatePath, screenPayload), /EEXIST/)

    // Modifying the source invalidates candidate validation.
    const modifiedSource = parseDesignDocument(rawSource)
    if (modifiedSource.schemaVersion === 1) {
      modifiedSource.screens[0].elements[0].text = '项目列表（新版）'
    }
    await writeFile(sourcePath, serializeDesignDocument(modifiedSource), 'utf8')
    await assert.rejects(() => validateFile(candidatePath, sourcePath), /baseSha256/)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('CLI create, localized patch candidate, and validate work end-to-end on v2 high-fidelity designs', async () => {
  const { syntheticDetailCompactPatch, syntheticProjectWorkspaceV2 } = await import('./synthetic-high-fidelity')
  const dir = await mkdtemp(join(tmpdir(), 'odesign-cli-v2-'))
  try {
    const designPath = join(dir, 'workspace.odesign')
    const candidatePath = join(dir, 'detail-compact.odesign-candidate.json')
    const input = serializeDesignDocument(syntheticProjectWorkspaceV2())
    const created = await createDesignFile(designPath, input)
    assert.equal(created.schemaVersion, 2)
    assert.equal(created.screens.length, 3)

    const rawBefore = await readFile(designPath, 'utf8')
    const patch = syntheticDetailCompactPatch()
    const cand = await createCandidateFromScreenJson(designPath, candidatePath, JSON.stringify(patch))
    assert.equal(cand.mode, 'patch')
    assert.equal(cand.targetScreenId, 'screen-detail')
    assert.ok(cand.affectedNodeIds?.includes('detail-status-card'))
    assert.ok(cand.affectedNodeIds?.includes('detail-edit'))
    // Source untouched
    assert.equal(await readFile(designPath, 'utf8'), rawBefore)

    const verified = await validateFile(candidatePath, designPath)
    assert.equal(verified.kind, 'candidate')
    assert.equal(verified.mode, 'patch')
    assert.equal(verified.verifiedAgainstSource, true)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('CLI validates and consumes .odesign-request.json into a verified localized candidate while rejecting stale/wrong/cross-screen requests', async () => {
  const { buildChangeRequest } = await import('../editor/change-request')
  const { sha256Hex } = await import('../editor/export')
  const { syntheticDetailCompactPatch, syntheticProjectWorkspaceV2 } = await import('./synthetic-high-fidelity')
  const dir = await mkdtemp(join(tmpdir(), 'odesign-cli-request-'))
  try {
    assert.match(renderContractText(), /\.odesign-request\.json/)
    assert.match(renderContractText(), /--request/)

    const doc = syntheticProjectWorkspaceV2()
    const designPath = join(dir, 'workspace.odesign')
    const raw = serializeDesignDocument(doc)
    await writeFile(designPath, raw, 'utf8')
    const digest = await sha256Hex(new TextEncoder().encode(raw))

    const built = buildChangeRequest(
      { document: doc, sha256: digest },
      { screenId: 'screen-detail', elementId: 'detail-status-card' },
      '把状态卡片调得更紧凑，并把主操作移到标题旁'
    )
    const requestPath = join(dir, built.suggestedName)
    await writeFile(requestPath, built.json, 'utf8')

    // 1. Validate request against exact saved source
    const inspected = await validateFile(requestPath, designPath)
    assert.equal(inspected.kind, 'request')
    if (inspected.kind !== 'request') throw new Error('expected request')
    assert.equal(inspected.verifiedAgainstSource, true)
    assert.equal(inspected.targetScreenId, 'screen-detail')
    assert.equal(inspected.targetElementId, 'detail-status-card')
    assert.equal(inspected.targetLabel, '卡片 · 项目状态卡片')
    assert.ok('targetNode' in inspected && inspected.targetNode?.kind === 'card')

    // 2. Generate localized candidate from request (source remains untouched; omits targetScreenId to test auto-binding)
    const patch = syntheticDetailCompactPatch()
    const candidatePath = join(dir, 'from-request.odesign-candidate.json')
    const created = await createCandidateFromRequest(
      designPath,
      candidatePath,
      requestPath,
      JSON.stringify({ summary: patch.summary, operations: patch.operations })
    )
    assert.equal(created.mode, 'patch')
    assert.equal(created.targetScreenId, 'screen-detail')
    assert.equal(await readFile(designPath, 'utf8'), raw)

    const verifiedCandidate = await validateFile(candidatePath, designPath)
    assert.equal(verifiedCandidate.kind, 'candidate')
    assert.equal(verifiedCandidate.verifiedAgainstSource, true)

    // 3. Reject cross-screen patch targeting another screen
    await assert.rejects(
      () =>
        createCandidateFromRequest(
          designPath,
          join(dir, 'cross-screen.odesign-candidate.json'),
          requestPath,
          JSON.stringify({
            targetScreenId: 'screen-list',
            operations: [{ op: 'update', targetId: 'list-title', props: { text: '篡改' } }]
          })
        ),
      /must match change request screen/
    )

    // 4. Reject wrong design
    const otherPath = join(dir, 'other.odesign')
    await writeFile(otherPath, serializeDesignDocument(threeScreenDocument()), 'utf8')
    await assert.rejects(() => validateFile(requestPath, otherPath), /does not match/)
    await assert.rejects(
      () =>
        createCandidateFromRequest(
          otherPath,
          join(dir, 'wrong-doc.odesign-candidate.json'),
          requestPath,
          JSON.stringify({ operations: patch.operations })
        ),
      /does not match/
    )

    // 5. Reject stale design bytes
    await writeFile(designPath, `${raw}\n`, 'utf8')
    await assert.rejects(() => validateFile(requestPath, designPath), /baseSha256/)
    await assert.rejects(
      () =>
        createCandidateFromRequest(
          designPath,
          join(dir, 'stale.odesign-candidate.json'),
          requestPath,
          JSON.stringify({ operations: patch.operations })
        ),
      /baseSha256/
    )
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

const REPO_TODOMVC_DESIGN = fileURLToPath(new URL('../examples/todomvc-harbor.odesign', import.meta.url))
const REPO_TODOMVC_DESIGN_SHA = '2e5af1b98ca21b6612416886808b11cb036e49e001364a09822faeb1c288144b'
const SYNTHETIC_KETTLE_PATCH = {
  targetScreenId: 'screen-all',
  summary: '强化 All 画板中 Rinse the camping kettle 任务行完成态区分：卡片用主题浅底与默认边框，Done 徽标改成功实心并加状态点。',
  operations: [
    { op: 'update', targetId: 'all-row-kettle', props: { surface: 'accent-soft', border: 'default' } },
    { op: 'update', targetId: 'all-row-kettle-mark', props: { tone: 'success', variant: 'solid', dot: true } }
  ]
}
const EXPECTED_KETTLE_CHANGE_DESCRIPTIONS = [
  '调整「任务行 · Rinse the camping kett」：表面层级 浅底表面 → 主题浅底，边框 细线 → 默认',
  '调整「Done」：色调 中性 → 成功，徽标外观 描边 → 实心，状态圆点 默认 → 开启'
]

test('open handoff verifies TodoMVC pair in spaced/Chinese paths and refuses missing, mismatched, stale, and cross-dir files without touching the desktop', async () => {
  const root = await mkdtemp(join(tmpdir(), 'odesign 同屏-'))
  const workspace = join(root, '会话 工作区')
  const boardDir = join(workspace, '稿件 目录')
  try {
    await mkdir(boardDir, { recursive: true })
    const designPath = join(boardDir, 'todomvc-harbor.odesign')
    const candidatePath = join(boardDir, 'todomvc-harbor-all-row-kettle.odesign-candidate.json')
    await copyFile(REPO_TODOMVC_DESIGN, designPath)
    assert.equal(await sha256Hex(await readFile(designPath)), REPO_TODOMVC_DESIGN_SHA)
    await createCandidateFromScreenJson(designPath, candidatePath, JSON.stringify(SYNTHETIC_KETTLE_PATCH))
    assert.equal(await sha256Hex(await readFile(designPath)), REPO_TODOMVC_DESIGN_SHA)

    const designHandoff = await prepareOpenHandoff({ filePath: designPath, workspaceRoot: workspace })
    const realDesign = realpathSync(designPath)
    assert.equal(designHandoff.kind, 'design')
    assert.equal(designHandoff.executed, false)
    assert.equal(designHandoff.openEditorPath, realDesign)
    assert.equal(designHandoff.openCommand, pluginOpenCommand(realDesign))
    assert.match(designHandoff.openCommand, /--environment local/)
    assert.equal(quoteCliArg(realDesign).startsWith("'"), true)
    assert.match(designHandoff.openCommand, /稿件 目录/)
    assert.equal(designHandoff.sameScreenNote, PLUGIN_OPEN_NO_SPLIT_NOTE)

    const candidateHandoff = await prepareOpenHandoff({
      filePath: candidatePath,
      againstPath: designPath,
      workspaceRoot: workspace
    })
    assert.equal(candidateHandoff.kind, 'candidate')
    assert.equal(candidateHandoff.verifiedAgainstSource, true)
    assert.equal(candidateHandoff.sameDirectory, true)
    assert.equal(candidateHandoff.fileName, 'todomvc-harbor-all-row-kettle.odesign-candidate.json')
    assert.equal(candidateHandoff.openEditorPath, realDesign)
    assert.match(candidateHandoff.summary ?? '', /camping kettle/)
    assert.equal(candidateHandoff.executed, false)
    const verifiedTodoCandidate = await validateFile(candidatePath, designPath)
    assert.equal(verifiedTodoCandidate.kind, 'candidate')
    assert.deepEqual(verifiedTodoCandidate.changeDescriptions, EXPECTED_KETTLE_CHANGE_DESCRIPTIONS)
    assert.equal(verifiedTodoCandidate.changeDescriptions?.some((line) => line.includes('按钮样式')), false)

    await assert.rejects(
      () => prepareOpenHandoff({ filePath: candidatePath, workspaceRoot: workspace }),
      /必须提供 --against/
    )
    await assert.rejects(
      () => prepareOpenHandoff({ filePath: join(boardDir, 'missing.odesign'), workspaceRoot: workspace }),
      /设计稿不存在/
    )

    const otherPath = join(boardDir, 'other.odesign')
    await writeFile(otherPath, serializeDesignDocument(threeScreenDocument()), 'utf8')
    await assert.rejects(
      () => prepareOpenHandoff({ filePath: candidatePath, againstPath: otherPath, workspaceRoot: workspace }),
      /does not match/
    )

    const stalePath = join(boardDir, 'stale.odesign')
    await writeFile(stalePath, `${await readFile(designPath, 'utf8')}\n`, 'utf8')
    await assert.rejects(
      () => prepareOpenHandoff({ filePath: candidatePath, againstPath: stalePath, workspaceRoot: workspace }),
      /baseSha256/
    )

    const otherDir = join(workspace, '另一目录')
    await mkdir(otherDir)
    const remoteCandidate = join(otherDir, 'todomvc-harbor-all-row-kettle.odesign-candidate.json')
    await copyFile(candidatePath, remoteCandidate)
    await assert.rejects(
      () =>
        prepareOpenHandoff({
          filePath: remoteCandidate,
          againstPath: designPath,
          workspaceRoot: workspace
        }),
      /必须位于同一目录，不能报告为可应用/
    )

    const outside = join(root, 'outside.odesign')
    await copyFile(designPath, outside)
    await assert.rejects(
      () => prepareOpenHandoff({ filePath: outside, workspaceRoot: workspace }),
      /不在当前工作区内/
    )

    const alias = join(boardDir, 'alias.odesign')
    await symlink(outside, alias)
    await assert.rejects(
      () => prepareOpenHandoff({ filePath: alias, workspaceRoot: workspace }),
      /不在当前工作区内/
    )

    const argvPath = join(workspace, 'orca-argv.txt')
    const fakeOrca = join(workspace, 'fake-orca')
    await writeFile(
      fakeOrca,
      [
        '#!/bin/sh',
        'if [ -n "${ODESIGN_ORCA_ARGV:-}" ]; then',
        '  : > "$ODESIGN_ORCA_ARGV"',
        '  printf "%s\\n" "$0" "$@" >> "$ODESIGN_ORCA_ARGV"',
        'fi',
        'if [ "${ODESIGN_FAKE_ORCA_FAIL:-}" = "1" ]; then',
        '  echo "plugin is pending approval" >&2',
        '  exit 7',
        'fi',
        'exit 0',
        ''
      ].join('\n')
    )
    await chmod(fakeOrca, 0o755)

    executePluginOpen(designPath, fakeOrca)
    const argv = (await readFile(argvPath, 'utf8').catch(() => '')).trim()
    assert.equal(argv, '')

    process.env.ODESIGN_ORCA_ARGV = argvPath
    executePluginOpen(designPath, fakeOrca)
    const recorded = (await readFile(argvPath, 'utf8')).trim().split('\n')
    assert.deepEqual(recorded, [
      fakeOrca,
      'plugin',
      'open',
      'local.design-editor',
      '--editor',
      designPath,
      '--environment',
      'local'
    ])

    process.env.ODESIGN_FAKE_ORCA_FAIL = '1'
    await assert.rejects(
      () => Promise.resolve().then(() => executePluginOpen(designPath, fakeOrca)),
      /plugin is pending approval[\s\S]*可复制：orca plugin open/
    )
    delete process.env.ODESIGN_FAKE_ORCA_FAIL
    delete process.env.ODESIGN_ORCA_ARGV

    await assert.rejects(
      () => Promise.resolve().then(() => executePluginOpen(designPath, join(workspace, 'no-such-orca'))),
      /未找到 orca CLI[\s\S]*可复制：/
    )

    const script = fileURLToPath(new URL('./odesign.ts', import.meta.url))
    const bunBin = process.env.BUN ?? 'bun'
    const cliOk = spawnSync(
      bunBin,
      [script, 'open', candidatePath, '--against', designPath, '--json'],
      { encoding: 'utf8', cwd: workspace }
    )
    assert.equal(cliOk.status, 0, cliOk.stderr || cliOk.stdout)
    const cliPayload = JSON.parse(cliOk.stdout) as { kind: string; executed: boolean; fileName: string }
    assert.equal(cliPayload.kind, 'candidate')
    assert.equal(cliPayload.executed, false)
    assert.equal(cliPayload.fileName, 'todomvc-harbor-all-row-kettle.odesign-candidate.json')

    const cliValidate = spawnSync(
      bunBin,
      [script, 'validate', candidatePath, '--against', designPath, '--json'],
      { encoding: 'utf8', cwd: workspace }
    )
    assert.equal(cliValidate.status, 0, cliValidate.stderr || cliValidate.stdout)
    const validatePayload = JSON.parse(cliValidate.stdout) as { changeDescriptions?: string[] }
    assert.deepEqual(validatePayload.changeDescriptions, EXPECTED_KETTLE_CHANGE_DESCRIPTIONS)
    assert.equal(await sha256Hex(await readFile(REPO_TODOMVC_DESIGN)), REPO_TODOMVC_DESIGN_SHA)

    const cliExec = spawnSync(
      bunBin,
      [script, 'open', designPath, '--exec', '--json'],
      {
        encoding: 'utf8',
        cwd: workspace,
        env: { ...process.env, ORCA_BIN: fakeOrca, ODESIGN_ORCA_ARGV: argvPath }
      }
    )
    assert.equal(cliExec.status, 0, cliExec.stderr || cliExec.stdout)
    const execPayload = JSON.parse(cliExec.stdout) as { executed: boolean; kind: string; openEditorPath: string }
    assert.equal(execPayload.kind, 'design')
    assert.equal(execPayload.executed, true)
    const execArgv = (await readFile(argvPath, 'utf8')).trim().split('\n')
    assert.equal(execArgv.includes(execPayload.openEditorPath), true)
    assert.equal(execArgv.includes('--environment'), true)

    const cliMissingBin = spawnSync(
      bunBin,
      [script, 'open', designPath, '--exec'],
      {
        encoding: 'utf8',
        cwd: workspace,
        env: { ...process.env, ORCA_BIN: join(workspace, 'missing-orca') }
      }
    )
    assert.equal(cliMissingBin.status, 1)
    assert.match(cliMissingBin.stderr, /未找到 orca CLI/)
    assert.match(cliMissingBin.stderr, /可复制：orca plugin open/)
  } finally {
    delete process.env.ODESIGN_FAKE_ORCA_FAIL
    delete process.env.ODESIGN_ORCA_ARGV
    await rm(root, { recursive: true, force: true })
  }
})

test('CLI create/candidate/validate support explicit --png <key>=<path> input without base64 hand-writing or path leakage', async () => {
  const { buildSyntheticPng } = await import('./synthetic-png')
  const { buildChangeRequest } = await import('../editor/change-request')
  const dir = await mkdtemp(join(tmpdir(), 'odesign-cli-png-'))
  try {
    assert.match(renderContractText(), /--png <key>=<path\.png>/)
    assert.match(renderContractText(), /pngRef/)

    const pngAPath = join(dir, 'shot-a.png')
    const pngBPath = join(dir, 'shot-b.png')
    const fakePngPath = join(dir, 'fake.png')
    await writeFile(pngAPath, buildSyntheticPng(60, 40, [63, 111, 106, 255]))
    await writeFile(pngBPath, buildSyntheticPng(80, 50, [180, 83, 9, 255]))
    await writeFile(fakePngPath, '<svg xmlns="http://www.w3.org/2000/svg"></svg>')

    const designPath = join(dir, 'with-shot.odesign')
    const createPayload = JSON.stringify({
      schemaVersion: 2,
      documentId: 'cli-png-demo',
      name: 'CLI 本地 PNG 测试',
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
          name: '主屏',
          root: {
            id: 'main-root',
            kind: 'stack',
            children: [
              {
                id: 'main-shot',
                kind: 'image',
                pngRef: 'hero',
                alt: '主屏真实截图 A'
              }
            ]
          }
        }
      ]
    })

    const created = await createDesignFile(designPath, createPayload, new Map([['hero', pngAPath]]))
    assert.equal(created.imageCount, 1)

    // Saved .odesign contains real validated PNG and ZERO local file paths or pngRef
    const savedRaw = await readFile(designPath, 'utf8')
    assert.equal(savedRaw.includes(pngAPath), false)
    assert.equal(savedRaw.includes('shot-a.png'), false)
    assert.equal(savedRaw.includes('pngRef'), false)
    const parsedDoc = parseDesignDocument(savedRaw)
    assert.equal(parsedDoc.schemaVersion, 2)
    if (parsedDoc.schemaVersion !== 2) throw new Error('expected v2')
    const shotNode = parsedDoc.screens[0].root.children[0]
    assert.equal(shotNode.kind, 'image')
    if (shotNode.kind !== 'image') throw new Error('expected image')
    assert.equal(shotNode.width, 60)
    assert.equal(shotNode.height, 40)

    // Rejects non-PNG file disguised with .png extension
    await assert.rejects(
      () => createDesignFile(join(dir, 'bad.odesign'), createPayload, new Map([['hero', fakePngPath]])),
      /signature mismatch/
    )

    // Rejects valid-container PNG with corrupted IDAT pixel stream via BOTH --png and raw pngBase64 bypass
    const { buildCorruptIdatPng, buildTruncatedIdatPng } = await import('./synthetic-png')
    const { encodeBytesToBase64 } = await import('../editor/png')
    const corruptPngPath = join(dir, 'corrupt-idat.png')
    await writeFile(corruptPngPath, buildCorruptIdatPng(32, 24))
    await assert.rejects(
      () => createDesignFile(join(dir, 'corrupt-flag.odesign'), createPayload, new Map([['hero', corruptPngPath]])),
      /corrupt or truncated/
    )
    const rawBypassPayload = JSON.parse(createPayload)
    delete rawBypassPayload.screens[0].root.children[0].pngRef
    rawBypassPayload.screens[0].root.children[0].width = 32
    rawBypassPayload.screens[0].root.children[0].height = 24
    rawBypassPayload.screens[0].root.children[0].pngBase64 = encodeBytesToBase64(buildTruncatedIdatPng(32, 24))
    await assert.rejects(
      () => createDesignFile(join(dir, 'corrupt-raw.odesign'), JSON.stringify(rawBypassPayload)),
      /does not match expected IHDR length/
    )
    const badSavedPath = join(dir, 'corrupt-on-disk.odesign')
    await writeFile(badSavedPath, JSON.stringify(rawBypassPayload), 'utf8')
    await assert.rejects(
      () => validateFile(badSavedPath),
      /does not match expected IHDR length/
    )

    // Rejects unbound pngRef or unused --png binding
    await assert.rejects(() => createDesignFile(join(dir, 'unbound.odesign'), createPayload), /not bound/)
    await assert.rejects(
      () =>
        createDesignFile(
          join(dir, 'unused.odesign'),
          createPayload,
          new Map([
            ['hero', pngAPath],
            ['extra', pngBPath]
          ])
        ),
      /Unused --png binding/
    )

    // Validate change request targeting the image node redacts pngBase64 from targetNode JSON
    const req = buildChangeRequest(
      { document: parsedDoc, sha256: created.sha256 },
      { screenId: 'screen-main', elementId: 'main-shot' },
      '换成新版截图'
    )
    const reqPath = join(dir, req.suggestedName)
    await writeFile(reqPath, req.json, 'utf8')
    const validatedReq = await validateFile(reqPath, designPath)
    const serializedValidatedReq = JSON.stringify(validatedReq)
    assert.equal(serializedValidatedReq.includes(shotNode.pngBase64), false)
    assert.equal(serializedValidatedReq.includes('"pngBase64Omitted":true'), true)

    // Candidate replaces image using --request and --png without leaking local path or modifying source
    const candPath = join(dir, 'replace-shot.odesign-candidate.json')
    const cand = await createCandidateFromRequest(
      designPath,
      candPath,
      reqPath,
      JSON.stringify({
        summary: '替换为截图 B',
        operations: [
          {
            op: 'replace',
            targetId: 'main-shot',
            node: {
              id: 'main-shot',
              kind: 'image',
              pngRef: 'nextShot',
              alt: '主屏真实截图 B'
            }
          }
        ]
      }),
      undefined,
      new Map([['nextShot', pngBPath]])
    )
    assert.equal(cand.mode, 'patch')
    assert.equal(await readFile(designPath, 'utf8'), savedRaw)
    const candRaw = await readFile(candPath, 'utf8')
    assert.equal(candRaw.includes(pngBPath), false)
    assert.equal(candRaw.includes('pngRef'), false)

    const verifiedCand = await validateFile(candPath, designPath)
    assert.equal(verifiedCand.kind, 'candidate')
    assert.equal(verifiedCand.verifiedAgainstSource, true)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('CLI validate --against gives actionable next steps for stale request, missing file, and valid candidate on synthetic TodoMVC without altering json fields, error codes, or source bytes', async () => {
  const { buildChangeRequest, ChangeRequestError } = await import('../editor/change-request')
  const { applyCopyEdit } = await import('../editor/document')
  const dir = await mkdtemp(join(tmpdir(), 'odesign-validate-against-todomvc-'))
  try {
    const script = fileURLToPath(new URL('./odesign.ts', import.meta.url))
    const bunBin = process.env.BUN ?? 'bun'

    const designPath = join(dir, 'todomvc-harbor.odesign')
    await copyFile(REPO_TODOMVC_DESIGN, designPath)
    const rawDesign = await readFile(designPath, 'utf8')
    const designSha = await sha256Hex(await readFile(designPath))
    assert.equal(designSha, REPO_TODOMVC_DESIGN_SHA)

    const designDoc = parseDesignDocument(rawDesign)
    const updatedDoc = applyCopyEdit(designDoc, 'all-title', 'todos · updated')
    const updatedDesignPath = join(dir, 'todomvc-harbor-updated.odesign')
    await writeFile(updatedDesignPath, serializeDesignDocument(updatedDoc), 'utf8')
    const updatedSha = await sha256Hex(await readFile(updatedDesignPath))
    assert.notEqual(updatedSha, designSha)

    const builtReq = buildChangeRequest(
      { document: designDoc, sha256: designSha },
      { screenId: 'screen-all', elementId: 'all-row-kettle' },
      '让 Rinse the camping kettle 完成态更醒目'
    )
    const requestPath = join(dir, builtReq.suggestedName)
    await writeFile(requestPath, builtReq.json, 'utf8')
    const requestSha = await sha256Hex(await readFile(requestPath))

    const candidatePath = join(dir, 'todomvc-harbor-all-row-kettle.odesign-candidate.json')
    await createCandidateFromScreenJson(designPath, candidatePath, JSON.stringify(SYNTHETIC_KETTLE_PATCH))
    const candidateSha = await sha256Hex(await readFile(candidatePath))

    const crossDir = join(dir, 'other-dir')
    await mkdir(crossDir)
    const crossDirCandidatePath = join(crossDir, 'todomvc-harbor-all-row-kettle.odesign-candidate.json')
    await copyFile(candidatePath, crossDirCandidatePath)

    const filesBefore = (await readdir(dir)).sort()
    const crossFilesBefore = (await readdir(crossDir)).sort()

    // 1. Stale change request: preserves ChangeRequestError(stale_version), exit 1, empty stdout, directs back to current design without force-apply.
    await assert.rejects(
      () => validateFile(requestPath, updatedDesignPath),
      (error: unknown) =>
        error instanceof ChangeRequestError &&
        error.code === 'stale_version' &&
        /baseSha256/.test(error.message)
    )

    for (const extraArgs of [[], ['--json']]) {
      const staleProc = spawnSync(
        bunBin,
        [script, 'validate', requestPath, '--against', updatedDesignPath, ...extraArgs],
        { encoding: 'utf8', cwd: dir }
      )
      assert.equal(staleProc.status, 1)
      assert.equal(staleProc.stdout, '')
      assert.match(staleProc.stderr, /^odesign failed: Change request baseSha256 /)
      assert.match(staleProc.stderr, /不可硬套/)
      assert.match(staleProc.stderr, /\.odesign-request\.json/)
    }

    // 2. Missing specified file (target or --against): preserves ENOENT code, exit 1, empty stdout, prompts known path without directory scanning.
    const missingReqPath = join(dir, 'missing.odesign-request.json')
    const missingDesignPath = join(dir, 'missing.odesign')
    const missingCandPath = join(dir, 'missing.odesign-candidate.json')

    await assert.rejects(
      () => validateFile(missingReqPath, designPath),
      (error: unknown) => error instanceof Error && (error as NodeJS.ErrnoException).code === 'ENOENT'
    )
    await assert.rejects(
      () => validateFile(requestPath, missingDesignPath),
      (error: unknown) => error instanceof Error && (error as NodeJS.ErrnoException).code === 'ENOENT'
    )

    for (const [target, against] of [
      [missingReqPath, designPath],
      [requestPath, missingDesignPath],
      [missingCandPath, designPath],
      [candidatePath, missingDesignPath]
    ] as const) {
      for (const extraArgs of [[], ['--json']]) {
        const missingProc = spawnSync(
          bunBin,
          [script, 'validate', target, '--against', against, ...extraArgs],
          { encoding: 'utf8', cwd: dir }
        )
        assert.equal(missingProc.status, 1)
        assert.equal(missingProc.stdout, '')
        assert.match(missingProc.stderr, /^odesign failed: ENOENT/)
        assert.match(missingProc.stderr, /已知路径/)
        assert.match(missingProc.stderr, /不会扫描目录/)
      }
    }

    // 3. Valid candidate (same-dir + real cross-dir counterexample):
    // validate stays permissive (exit 0 + unchanged JSON keys), marks unapplied, and gates open guidance on same workspace + same dir.
    const expectedJsonKeys = [
      'kind',
      'mode',
      'path',
      'documentId',
      'targetScreenId',
      'targetScreenName',
      'layout',
      'affectedNodeIds',
      'changeDescriptions',
      'verifiedAgainstSource'
    ]
    for (const cand of [candidatePath, crossDirCandidatePath]) {
      const textProc = spawnSync(bunBin, [script, 'validate', cand, '--against', designPath], {
        encoding: 'utf8',
        cwd: dir
      })
      assert.equal(textProc.status, 0, textProc.stderr || textProc.stdout)
      assert.equal(textProc.stderr, '')
      assert.match(textProc.stdout, /未应用/)
      assert.match(textProc.stdout, /工作区.*同一目录/)
      assert.match(textProc.stdout, /bun scripts\/odesign\.ts open /)
      assert.equal(textProc.stdout.includes('已应用'), false)

      const jsonProc = spawnSync(bunBin, [script, 'validate', cand, '--against', designPath, '--json'], {
        encoding: 'utf8',
        cwd: dir
      })
      assert.equal(jsonProc.status, 0, jsonProc.stderr || jsonProc.stdout)
      assert.equal(jsonProc.stderr, '')
      const parsed = JSON.parse(jsonProc.stdout) as Record<string, unknown>
      assert.deepEqual(Object.keys(parsed), expectedJsonKeys)
      assert.equal(parsed.verifiedAgainstSource, true)
      assert.deepEqual(parsed.changeDescriptions, EXPECTED_KETTLE_CHANGE_DESCRIPTIONS)
    }

    // Real counterexample: prepareOpenHandoff still rejects the legal cross-directory candidate.
    await assert.rejects(
      () => prepareOpenHandoff({ filePath: crossDirCandidatePath, againstPath: designPath, workspaceRoot: dir }),
      /同一目录/
    )

    // Zero writes: directory listings, temp files, and repo TodoMVC fixture SHA remain unchanged.
    assert.deepEqual((await readdir(dir)).sort(), filesBefore)
    assert.deepEqual((await readdir(crossDir)).sort(), crossFilesBefore)
    assert.equal(await sha256Hex(await readFile(designPath)), designSha)
    assert.equal(await sha256Hex(await readFile(updatedDesignPath)), updatedSha)
    assert.equal(await sha256Hex(await readFile(requestPath)), requestSha)
    assert.equal(await sha256Hex(await readFile(candidatePath)), candidateSha)
    assert.equal(await sha256Hex(await readFile(crossDirCandidatePath)), candidateSha)
    assert.equal(await sha256Hex(await readFile(REPO_TODOMVC_DESIGN)), REPO_TODOMVC_DESIGN_SHA)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

