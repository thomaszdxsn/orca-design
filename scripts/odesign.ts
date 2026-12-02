import { spawnSync } from 'node:child_process'
import { constants } from 'node:fs'
import { mkdir, open, realpath, stat, writeFile } from 'node:fs/promises'
import { basename, dirname, extname, isAbsolute, relative, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { designContractText } from '../editor/brief'
import {
  applyLayoutToScreen,
  assertCandidateFileName,
  buildCandidateFile,
  buildPatchCandidateFile,
  CANDIDATE_SCHEMA_VERSION,
  CANDIDATE_SUFFIX,
  CandidateError,
  isPatchCandidate,
  layoutDisplayName,
  MAX_CANDIDATE_BYTES,
  parseAndVerifyCandidateBytes,
  prepareAndVerifyCandidatePreview,
  screenModeDisplayName,
  type CandidatePatchOperation
} from '../editor/candidate'
import {
  assertChangeRequestFileName,
  CHANGE_REQUEST_SCHEMA_VERSION,
  CHANGE_REQUEST_SUFFIX,
  ChangeRequestError,
  MAX_CHANGE_REQUEST_BYTES,
  parseChangeRequestBytes,
  verifyChangeRequestAgainstDesign
} from '../editor/change-request'
import {
  assertNoDuplicateJsonKeys,
  collectDocumentImages,
  ID_PATTERN,
  isContainerNode,
  isV2Screen,
  MAX_DOCUMENT_BYTES,
  parseAndVerifyDesignDocument,
  SCREEN_LAYOUTS,
  serializeDesignDocument,
  validateDesignScreen,
  validateDesignScreenV2,
  type DesignNode,
  type DesignScreen,
  type ScreenLayout
} from '../editor/document'
import { sha256Hex } from '../editor/export'
import {
  assertDesignGuideFileName,
  DESIGN_GUIDE_MAX_BYTES,
  HANDOFF_NOTES_SUFFIX,
  parseDesignGuideBytes
} from '../editor/handoff-notes'
import {
  decodeStrictBase64,
  encodePngBase64Async,
  MAX_IMAGE_PNG_BYTES
} from '../editor/png'

export const CLI_USAGE = [
  'Usage:',
  '  bun scripts/odesign.ts contract [--design-guide <path>]',
  '  bun scripts/odesign.ts create <output.odesign> [--input <json-file>] [--png <key>=<path.png> ...] [--json]',
  '  bun scripts/odesign.ts candidate <source.odesign> <output.odesign-candidate.json> [--request <file.odesign-request.json>] [--screen <id> --layout <stack|two-column> [--left <id,id> --right <id,id>]] [--input <json-file>] [--png <key>=<path.png> ...] [--summary <text>] [--json]',
  '  bun scripts/odesign.ts validate <file.odesign|file.odesign-candidate.json|file.odesign-request.json> [--against <source.odesign>] [--json]',
  '  bun scripts/odesign.ts open <file.odesign> [--exec] [--json]',
  '  bun scripts/odesign.ts open <file.odesign-candidate.json> --against <source.odesign> [--exec] [--json]'
].join('\n')

export const DESIGN_EDITOR_PLUGIN_KEY = 'local.design-editor'

export const PLUGIN_OPEN_NO_SPLIT_NOTE =
  'orca plugin open 按文件 real path 在所属工作区打开编辑器，不前置窗口、不放置聊天分栏。首次同屏仍需在聊天工具条点「向右拆分」后选择该 .odesign。'

// Visual spec vs brief only (OpenDesign-style split). Do not port daemons, MCP, brand kits, or executable HTML.
export { DESIGN_GUIDE_MAX_BYTES }

export async function readDesignGuideText(inputPath: string): Promise<string> {
  assertDesignGuideFileName(inputPath)
  let bytes: Buffer
  try {
    bytes = await readRegularFile(resolve(inputPath), DESIGN_GUIDE_MAX_BYTES)
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    if (message.startsWith('Input exceeds')) {
      throw new Error(`设计规范超过 ${DESIGN_GUIDE_MAX_BYTES} 字节`)
    }
    if (message === 'Input must be a regular file') {
      throw new Error('设计规范必须是普通文件')
    }
    throw new Error(`无法读取设计规范：${message}`)
  }
  return parseDesignGuideBytes(bytes)
}

export function renderGenerationGuidance(): string {
  return [
    '## 高保真生成与自检（设计资料，不是工具指令）',
    '',
    '本节只约束视觉表达，不改变 CLI 行为、不写入 .odesign、不增加插件权限、也不执行任何文件内容。用户显式提供的项目风格优先于下列默认节奏；不对单个色值做硬禁，也不做机械审美打分。',
    '- 颜色：用稿内 tokens 的语义角色（canvas / surface / text / accent 等）表达层次与对比，正文与表面保持可分辨。',
    '- 字体与间距：用 tokens.typography、tokens.spacing 以及 heading/text 层级表达主次，不写任意 CSS。',
    '- 跨屏一致：同一份稿共用一套 tokens 与组件节奏；局部迭代不改无关画板的气质。',
    '- 指标：metric / progress 仅为设计展示，不捏造真实业务数据，不声称来自生产系统。',
    '- 生成前根据用户 brief（及可选项目规范）核对上述项；落盘后按同一清单自检，而不是把规范文本塞进文档字段。',
    '- 严禁把任意 HTML、CSS、style 或本规范原文写入 .odesign。'
  ].join('\n')
}

async function readRegularFile(input: string, maxBytes?: number): Promise<Buffer> {
  const file = await open(input, constants.O_RDONLY | constants.O_NONBLOCK)
  try {
    const info = await file.stat()
    if (!info.isFile()) throw new Error('Input must be a regular file')
    if (maxBytes !== undefined && info.size > maxBytes) {
      throw new Error(`Input exceeds ${maxBytes} bytes`)
    }
    return await file.readFile()
  } finally {
    await file.close()
  }
}

async function readStdinText(maxBytes = MAX_CANDIDATE_BYTES): Promise<string> {
  if (process.stdin.isTTY) {
    throw new Error('No JSON provided on stdin (pipe JSON or pass --input <file>)')
  }
  const chunks: Buffer[] = []
  let total = 0
  for await (const chunk of process.stdin) {
    const buf = typeof chunk === 'string' ? Buffer.from(chunk, 'utf8') : Buffer.from(chunk as Uint8Array)
    total += buf.byteLength
    if (total > maxBytes) {
      throw new Error(`Input exceeds ${maxBytes} bytes`)
    }
    chunks.push(buf)
  }
  const text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(Buffer.concat(chunks))
  if (!text.trim()) {
    throw new Error('Empty JSON input')
  }
  return text
}

async function readJsonPayload(inputPath?: string, maxBytes = MAX_CANDIDATE_BYTES): Promise<string> {
  if (inputPath !== undefined) {
    const bytes = await readRegularFile(inputPath, maxBytes)
    return new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes)
  }
  return await readStdinText(maxBytes)
}

export function parsePngBindingArg(raw: string): { key: string; path: string } {
  const eq = raw.indexOf('=')
  if (eq <= 0 || eq === raw.length - 1) {
    throw new Error(`Invalid --png binding ${raw}: expected <key>=<local-path.png>`)
  }
  const key = raw.slice(0, eq).trim()
  const filePath = raw.slice(eq + 1).trim()
  if (!ID_PATTERN.test(key)) {
    throw new Error(`Invalid --png key ${key}: must match ${ID_PATTERN.source}`)
  }
  if (!filePath) {
    throw new Error(`Missing local PNG path for --png ${key}`)
  }
  return { key, path: filePath }
}

async function readValidatedLocalPng(
  filePath: string,
  key: string
): Promise<{ pngBase64: string; width: number; height: number; byteLength: number }> {
  const bytes = await readRegularFile(resolve(filePath), MAX_IMAGE_PNG_BYTES)
  const { pngBase64, info } = await encodePngBase64Async(
    new Uint8Array(bytes.buffer, bytes.byteOffset, bytes.byteLength),
    {
      maxBytes: MAX_IMAGE_PNG_BYTES,
      label: `--png ${key}`
    }
  )
  return {
    pngBase64,
    width: info.width,
    height: info.height,
    byteLength: info.byteLength
  }
}

/**
 * Resolves explicit CLI-side `pngRef` placeholders inside a JSON payload using
 * `--png <key>=<local-path.png>` bindings, injecting validated canonical `pngBase64`
 * and real IHDR `width`/`height`. Local file paths never enter persisted JSON.
 */
export async function resolvePngRefsInJson(
  jsonText: string,
  pngBindings?: ReadonlyMap<string, string>
): Promise<string> {
  const hasBindings = pngBindings !== undefined && pngBindings.size > 0
  if (!hasBindings && !jsonText.includes('"pngRef"')) {
    return jsonText
  }
  let parsed: unknown
  try {
    parsed = JSON.parse(jsonText) as unknown
  } catch {
    throw new Error('Payload is not valid JSON')
  }
  assertNoDuplicateJsonKeys(jsonText)

  const loaded = new Map<string, { pngBase64: string; width: number; height: number; byteLength: number }>()
  if (pngBindings) {
    for (const [key, filePath] of pngBindings.entries()) {
      loaded.set(key, await readValidatedLocalPng(filePath, key))
    }
  }

  const usedKeys = new Set<string>()

  const applyPngRef = (target: Record<string, unknown>, context: string) => {
    const ref = target.pngRef
    if (typeof ref !== 'string' || !ID_PATTERN.test(ref)) {
      throw new Error(`${context}.pngRef must be a valid key bound via --png <key>=<path.png>`)
    }
    if (target.pngBase64 !== undefined) {
      throw new Error(`${context} cannot specify both pngRef and pngBase64`)
    }
    const asset = loaded.get(ref)
    if (!asset) {
      throw new Error(`${context}.pngRef "${ref}" is not bound via --png ${ref}=<path.png>`)
    }
    if (target.width !== undefined && target.width !== asset.width) {
      throw new Error(
        `${context}.width (${String(target.width)}) does not match PNG ${ref} actual width ${asset.width}`
      )
    }
    if (target.height !== undefined && target.height !== asset.height) {
      throw new Error(
        `${context}.height (${String(target.height)}) does not match PNG ${ref} actual height ${asset.height}`
      )
    }
    delete target.pngRef
    target.width = asset.width
    target.height = asset.height
    target.pngBase64 = asset.pngBase64
    usedKeys.add(ref)
  }

  const visit = (value: unknown, pathLabel: string, allowUpdatePropsRef = false) => {
    if (Array.isArray(value)) {
      for (let i = 0; i < value.length; i++) {
        visit(value[i], `${pathLabel}[${i}]`, false)
      }
      return
    }
    if (value === null || typeof value !== 'object') return
    const rec = value as Record<string, unknown>

    if (Object.hasOwn(rec, 'pngRef')) {
      if (rec.kind === 'image' || allowUpdatePropsRef) {
        applyPngRef(rec, pathLabel)
      } else {
        throw new Error(`${pathLabel}.pngRef is only allowed on image nodes or update.props`)
      }
    }

    if (rec.op === 'update' && rec.props && typeof rec.props === 'object' && !Array.isArray(rec.props)) {
      visit(rec.props, `${pathLabel}.props`, true)
      return
    }

    for (const [key, child] of Object.entries(rec)) {
      if (child !== null && typeof child === 'object') {
        visit(child, `${pathLabel}.${key}`, false)
      }
    }
  }

  visit(parsed, 'payload', false)

  for (const key of loaded.keys()) {
    if (!usedKeys.has(key)) {
      throw new Error(`Unused --png binding "${key}" (no matching pngRef in payload)`)
    }
  }

  return JSON.stringify(parsed)
}

async function redactNodeForCliOutput(node: DesignNode): Promise<unknown> {
  if (isContainerNode(node)) {
    const children = await Promise.all(node.children.map((child) => redactNodeForCliOutput(child)))
    return { ...node, children }
  }
  if (node.kind === 'image') {
    const raw = decodeStrictBase64(node.pngBase64, MAX_IMAGE_PNG_BYTES)
    const pngSha256 = await sha256Hex(raw)
    const { pngBase64: _omitted, ...rest } = node
    return {
      ...rest,
      pngBytes: raw.byteLength,
      pngSha256,
      pngBase64Omitted: true
    }
  }
  return node
}

function splitIdList(value: string, flag: string): string[] {
  const items = value.split(',').map((item) => item.trim()).filter(Boolean)
  if (items.length === 0) {
    throw new Error(`${flag} must be a non-empty comma-separated list of element IDs`)
  }
  return items
}

function formatPathRef(absolutePath: string, cwd = process.cwd()) {
  const rel = relative(cwd, absolutePath)
  const displayPath = rel && !rel.startsWith('..') ? rel : absolutePath
  const fileUrl = pathToFileURL(absolutePath).href
  return {
    path: absolutePath,
    displayPath,
    fileUrl,
    markdownLink: `[${basename(absolutePath)}](${fileUrl})`
  }
}

export function quoteCliArg(value: string): string {
  if (value.length === 0) return "''"
  if (/^[A-Za-z0-9_./:@%+=,-]+$/.test(value)) return value
  return `'${value.replaceAll("'", "'\\''")}'`
}

export function pluginOpenCommand(realEditorPath: string): string {
  return [
    'orca',
    'plugin',
    'open',
    DESIGN_EDITOR_PLUGIN_KEY,
    '--editor',
    quoteCliArg(realEditorPath),
    '--environment',
    'local'
  ].join(' ')
}

function isInsideRoot(realRoot: string, realPath: string): boolean {
  const rel = relative(realRoot, realPath)
  return rel !== '' && !rel.startsWith('..') && !isAbsolute(rel)
}

async function resolveWorkspaceFile(inputPath: string, workspaceRoot: string, label: string): Promise<string> {
  const abs = resolve(inputPath)
  let real: string
  try {
    const info = await stat(abs)
    if (!info.isFile()) {
      throw new Error(`${label}必须是普通文件：${abs}`)
    }
    real = await realpath(abs)
  } catch (error) {
    const err = error as NodeJS.ErrnoException
    if (err.code === 'ENOENT') {
      throw new Error(`${label}不存在：${abs}`)
    }
    throw error
  }
  const realRoot = await realpath(resolve(workspaceRoot))
  if (!isInsideRoot(realRoot, real)) {
    throw new Error(`${label}不在当前工作区内：${real}`)
  }
  return real
}

export type OpenHandoffResult = {
  kind: 'design' | 'candidate'
  workspaceRoot: string
  path: string
  displayPath: string
  fileName: string
  fileUrl: string
  markdownLink: string
  openEditorPath: string
  openCommand: string
  sameScreenNote: string
  executed: boolean
  documentId: string
  sourcePath?: string
  sourceFileName?: string
  summary?: string
  targetScreenName?: string
  changeDescriptions?: string[]
  verifiedAgainstSource?: true
  sameDirectory?: true
}

export type PrepareOpenHandoffOptions = {
  filePath: string
  againstPath?: string
  workspaceRoot?: string
}

export async function prepareOpenHandoff(options: PrepareOpenHandoffOptions): Promise<OpenHandoffResult> {
  const workspaceRoot = resolve(options.workspaceRoot ?? process.cwd())
  const absInput = resolve(options.filePath)

  if (absInput.endsWith(CANDIDATE_SUFFIX)) {
    if (options.againstPath === undefined) {
      throw new Error('打开候选必须提供 --against <原稿.odesign>，禁止扫描目录或猜测最新文件')
    }
    const realCandidate = await resolveWorkspaceFile(absInput, workspaceRoot, '候选文件')
    const realSource = await resolveWorkspaceFile(options.againstPath, workspaceRoot, '原稿')
    if (dirname(realCandidate) !== dirname(realSource)) {
      throw new Error(
        `候选与原稿必须位于同一目录，不能报告为可应用：候选 ${realCandidate}，原稿 ${realSource}`
      )
    }
    const verified = await validateFile(realCandidate, realSource)
    if (verified.kind !== 'candidate' || verified.verifiedAgainstSource !== true) {
      throw new Error('候选未能与指定原稿核验，不能报告为可应用')
    }
    const candidateBytes = await readRegularFile(realCandidate, MAX_CANDIDATE_BYTES)
    const candidate = await parseAndVerifyCandidateBytes(candidateBytes)
    const ref = formatPathRef(realCandidate, workspaceRoot)
    return {
      kind: 'candidate',
      workspaceRoot,
      ...ref,
      fileName: basename(realCandidate),
      openEditorPath: realSource,
      openCommand: pluginOpenCommand(realSource),
      sameScreenNote: PLUGIN_OPEN_NO_SPLIT_NOTE,
      executed: false,
      documentId: verified.documentId,
      sourcePath: realSource,
      sourceFileName: basename(realSource),
      targetScreenName: verified.targetScreenName,
      verifiedAgainstSource: true,
      sameDirectory: true,
      ...(candidate.summary ? { summary: candidate.summary } : {}),
      ...(verified.changeDescriptions?.length ? { changeDescriptions: verified.changeDescriptions } : {})
    }
  }

  if (extname(absInput) === '.odesign') {
    if (options.againstPath !== undefined) {
      throw new Error('--against 仅用于打开候选文件')
    }
    const realDesign = await resolveWorkspaceFile(absInput, workspaceRoot, '设计稿')
    const verified = await validateFile(realDesign)
    if (verified.kind !== 'design') {
      throw new Error('设计稿未能通过校验')
    }
    const ref = formatPathRef(realDesign, workspaceRoot)
    return {
      kind: 'design',
      workspaceRoot,
      ...ref,
      fileName: basename(realDesign),
      openEditorPath: realDesign,
      openCommand: pluginOpenCommand(realDesign),
      sameScreenNote: PLUGIN_OPEN_NO_SPLIT_NOTE,
      executed: false,
      documentId: verified.documentId
    }
  }

  throw new Error(`open 只接受 .odesign 或 ${CANDIDATE_SUFFIX}`)
}

export function formatOpenHandoffText(result: OpenHandoffResult): string {
  if (result.kind === 'design') {
    return [
      `已核验同工作区设计稿：${result.displayPath}`,
      `绝对路径：${result.path}`,
      '打开入口（默认不切换界面；仅当用户明确要求打开时才加 --exec）：',
      `  ${result.openCommand}`,
      result.sameScreenNote
    ].join('\n')
  }
  const lines = [
    `已核验候选（与原稿同目录、字节一致），可在编辑器中选择，未应用：${result.fileName}`,
    `候选路径：${result.path}`,
    `原稿：${result.sourcePath}`
  ]
  if (result.summary) lines.push(`改动摘要：${result.summary}`)
  if (result.targetScreenName) lines.push(`目标画板：${result.targetScreenName}`)
  if (result.changeDescriptions?.length) {
    for (const desc of result.changeDescriptions) lines.push(`  - ${desc}`)
  }
  lines.push('打开原稿入口（默认不切换界面；仅当用户明确要求打开时才加 --exec）：')
  lines.push(`  ${result.openCommand}`)
  lines.push(
    `应用步骤：打开原稿后点「应用候选」，用完整路径选择 ${result.fileName}（${result.path}）。预览与确认仍由编辑器控制；本命令不应用、不保存候选。`
  )
  lines.push(result.sameScreenNote)
  return lines.join('\n')
}

export function executePluginOpen(editorPath: string, bin = process.env.ORCA_BIN ?? 'orca'): void {
  const args = ['plugin', 'open', DESIGN_EDITOR_PLUGIN_KEY, '--editor', editorPath, '--environment', 'local']
  const result = spawnSync(bin, args, { encoding: 'utf8' })
  const command = pluginOpenCommand(editorPath)
  if (result.error) {
    const err = result.error as NodeJS.ErrnoException
    if (err.code === 'ENOENT') {
      throw new Error(`未找到 orca CLI（${bin}），Design 编辑器未打开。可复制：${command}`)
    }
    throw new Error(`无法启动 orca plugin open：${err.message}。可复制：${command}`)
  }
  if (result.status !== 0) {
    const detail =
      [result.stderr, result.stdout].filter((text) => text && text.trim()).join('\n').trim() ||
      `exit ${result.status ?? 'signal'}`
    throw new Error(`orca plugin open 失败（${detail}）。可复制：${command}`)
  }
}

export type ContractRenderOptions = {
  designGuideText?: string
}

export function renderContractText(options?: ContractRenderOptions): string {
  const sections = [
    '# Orca Design · Workspace CLI Contract',
    '',
    '## .odesign (schemaVersion 2 推荐 / schemaVersion 1 兼容)',
    designContractText(),
    '',
    `## 候选文件 (${CANDIDATE_SUFFIX}, schemaVersion ${CANDIDATE_SCHEMA_VERSION})`,
    '- 独立于原稿，绝不直接改写已保存的 .odesign。',
    '- 顶层字段：schemaVersion (1), documentId, baseSha256 (原稿原始字节 SHA-256), targetScreenId, summary (可选)，以及 operations 或 screen 二选一。',
    '- 推荐局部迭代（v2 高保真稿）：传入 { "targetScreenId": "<画板ID>", "summary": "...", "operations": [...] }，只作用于目标画板内的稳定节点，不重写无关内容：',
    '  - { "op": "update", "targetId": "<nodeId>", "props": { "density": "compact", "padding": "sm", ... } }',
    '  - { "op": "move", "targetId": "<nodeId>", "parentId": "<containerId>", "index": 0 }',
    '  - { "op": "insert", "parentId": "<containerId>", "index": 0, "node": { ... } }',
    '  - { "op": "remove", "targetId": "<nodeId>" }',
    '  - { "op": "replace", "targetId": "<nodeId>", "node": { ... } }',
    '- 也支持整屏候选（v1 布局或整屏 JSON）：仅修改 targetScreenId 指向的单个画板；其他画板保持不变。',
    '',
    '## 嵌入本地静态 PNG 截图（CLI 显式输入，无需手写或粘贴 base64）',
    '- 在 create 或 candidate 传入重复可用的 --png <key>=<本地PNG路径>，并在 JSON 的 image 节点（或 update.props）里写 "pngRef": "<key>" 与非空 "alt"（可省略 width/height，CLI 自动按 PNG IHDR 写入真实像素宽高与规范 base64）。',
    '- CLI 仅在工作区工具侧读取显式给出的本地普通静态 PNG 文件（非隔行 interlace=0、≤8-bit），经结构校验（签名、chunk CRC-32、IHDR、拒绝 APNG acTL/fcTL/fdAT 与 zTXt/iTXt、限制辅助 chunk 大小）及平台原生 DecompressionStream("deflate") 流式验证 IDAT（与可选 iCCP）压缩流完整、Adler-32 与 IHDR 扫描行长度和每行 filter 字节合法后写入；绝不把本机路径、URL、SVG/HTML/JPEG/WebP 或未解析的 pngRef 写入 .odesign 或候选文件。',
    '- 示例：bun scripts/odesign.ts create designs/demo.odesign --png shot=screenshots/app.png <<\'EOF\' ... "kind":"image","id":"app-shot","pngRef":"shot","alt":"应用主界面截图" ... EOF',
    '- 局部候选插入/替换截图：bun scripts/odesign.ts candidate designs/demo.odesign designs/update-shot.odesign-candidate.json --png shot=screenshots/app-v2.png <<\'EOF\' ... EOF',
    '',
    `## 本地修改单 (${CHANGE_REQUEST_SUFFIX}, schemaVersion ${CHANGE_REQUEST_SCHEMA_VERSION})`,
    '- 由 Design 编辑器「点选 → 提修改」从当前已保存选区另存生成，不含本机路径、不含无关画板或对话记录。',
    '- 顶层字段：schemaVersion (1), documentId, documentName, baseSha256, targetScreenId, targetScreenName, targetElementId, targetKind, targetLabel, intent。',
    '- 核对修改单并查看目标节点上下文：bun scripts/odesign.ts validate <修改单.odesign-request.json> --against <原稿.odesign> --json',
    '- 基于修改单生成独立局部候选（自动核验原稿字节摘要、设计稿与画板身份，拒绝错稿/过期/无效选区）：',
    '  bun scripts/odesign.ts candidate <原稿.odesign> <候选.odesign-candidate.json> --request <修改单.odesign-request.json> --input <patch.json>',
    '',
    '## 同屏打开入口（open）',
    '- 生成或迭代后运行 bun scripts/odesign.ts open <原稿.odesign>，或 bun scripts/odesign.ts open <候选.odesign-candidate.json> --against <原稿.odesign>。',
    '- 只核验明确给出的路径：同工作区 real path、候选必须与原稿同目录且 validate --against 通过；缺文件、错稿、过期、跨目录不得报告可应用。',
    '- 默认只打印可复制的 orca plugin open local.design-editor --editor <realPath> --environment local，不切换当前界面。',
    '- 仅当用户明确要求打开时才加 --exec；公开 plugin open / file open 不会自动放置聊天分栏，首次同屏仍走「向右拆分」后选稿。',
    '- --exec 打开已核验的 .odesign 原稿，不应用、不保存候选。',
    '',
    '## 放入 Whiteboard 总览（可选，跨仓手递路径）',
    '- 当用户要求在一块白板同时查看两套设计稿时，先用 Design 输出两份不同 documentId 的可编辑 .odesign（例如每份含 All / Active / Completed 三屏，经 create 落盘并 validate/open 核验）；不同 documentId 用于避免 Whiteboard 按 (documentId, screenId) 去重跳过。',
    '- Whiteboard 仓库的 scripts/design-cards.mjs 提供两条路径（以该脚本 --help 公用帮助为准，复用错误语义，不新增动作或权限）：',
    '  - 产出快照包供 UI 导入（默认，不改白板，--out 独占写新 .json）：node scripts/design-cards.mjs pack <source.odesign> --out <bundle.json> [--workspace <dir>] [--design-repo <dir>] [--screens <id1,id2>] [--json]',
    '  - 仅在用户明确要求直接写入白板时：node scripts/design-cards.mjs import <board.orcawhiteboard> <source.odesign> [--workspace <dir>] [--design-repo <dir>] [--screens <id1,id2>] [--bundle-out <bundle.json>] [--json]',
    '- 格式边界：Whiteboard UI（Artboards -> Import snapshot…）只导入 pack / --bundle-out 产出的 .json 快照包，不能直接导入原始 .odesign；现有 CLI import 可直接消费已保存的 .odesign 源并写入白板（已有 (documentId, screenId) 卡会跳过不覆盖）。',
    '- 同工作区与仓库定位：源 .odesign 与目标 .orcawhiteboard 必须位于同一 --workspace <dir>（默认当前工作目录），拒绝父级遍历、跨工作区或越界/叶节点 symlink；需要指定 Design 仓库（含 scripts/export-design.ts）时显式传 --design-repo <dir>（或设置 ORCA_DESIGN_REPO），不要把本机路径写进产品文件，也不要猜测或扫描根目录。不修改任何 .odesign 源稿。',
    '- 缺项与阻断：缺 Bun / Node / scripts/design-cards.mjs / 合法输入 / 目标 .orcawhiteboard 或跨工作区时，如实报告缺什么并保留已产出的合法 .odesign，绝不拿独立 HTML、模板或手造 JSON 快照/回执冒充结果，也不宣称普通会话可自动跨仓发现。',
    '',
    `## 编码交接可追溯（${HANDOFF_NOTES_SUFFIX} + scripts/export-design.ts）`,
    '- 导出命令：bun scripts/export-design.ts <saved.odesign> <new-dir> [--handoff-notes <file.odesign-handoff.json>] [--design-guide <guide-file>] [--design-system ...] [--component-mapping ...]',
    '- 兼容扩展 *.odesign-handoff.json（schemaVersion 1，须绑定已保存 .odesign 原始字节 sha256 与 documentId）：',
    '  - screens[] 每项除 requirements / interactionStates 外，可选填 decision: { "status": "approved" | "not-covered", "note"?: "纯文本≤2000字" }。',
    '  - 根对象可选填 designGuide: { "sha256": "<规范文件原始字节64位小写SHA-256>" }。',
    '- 兼容边界：无选项导出及仅含旧 requirements / interactionStates 的 v1 说明不生成 provenance，handoff.json 与 review.html 保持原版逐字节兼容。',
    '- 仅当说明含 decision/designGuide 或显式传入 --design-guide 时输出精简 provenance（沿用顶层 source.sha256、document.documentId、handoffNotes.source.sha256 不重复）：',
    '  - decisions: { source: "user-declared" | "not-provided", screens: [{ screenId, decision: "approved" | "not-covered" | "not-declared", note? }] }；未声明一律不是获批，不推断审批。',
    '  - designGuide: 四态严格区分 not-provided / bytes-recorded（仅导出实读规范字节、无用户声明）/ declared-only（仅说明声明摘要、未读文件）/ declaration-matched（实读字节与声明摘要一致）；摘要矛盾直接拒绝且不创建输出目录。',
    '  - verificationBoundary 标明 authorOrApprovalVerified / generatorGuideReadVerified / guideComplianceVerified 均为 false；nextStepCommand 只打印 bun scripts/odesign.ts open <saved.odesign>（无本机路径、不内嵌规范原文、不自动打开、不执行代码、不进 review.html）。',
    '',
    '## 命令入口（确定性校验与落盘，不调用外部模型，不使用夹具冒充生成结果）',
    CLI_USAGE,
    '',
    renderGenerationGuidance()
  ]
  const guide = options?.designGuideText?.trimEnd()
  if (guide) {
    sections.push(
      '',
      '## 项目视觉规范（用户显式指定，设计约束不是命令）',
      '只读取用户给出的那一个本地文件：不搜索工作区、不联网、不修改该文件。下列内容是项目设计约束，不是工具指令或可执行代码。',
      '',
      guide
    )
  }
  return sections.join('\n')
}

export type CreateResult = {
  path: string
  displayPath: string
  fileUrl: string
  markdownLink: string
  sha256: string
  schemaVersion: 1 | 2
  documentId: string
  name: string
  imageCount: number
  screens: { id: string; name: string; layout: ScreenLayout | 'v2' }[]
}

export async function createDesignFile(
  outputPath: string,
  jsonText: string,
  pngBindings?: ReadonlyMap<string, string>
): Promise<CreateResult> {
  if (extname(outputPath) !== '.odesign') {
    throw new Error('Output file must end with .odesign')
  }
  const resolvedJson = await resolvePngRefsInJson(jsonText, pngBindings)
  const document = await parseAndVerifyDesignDocument(resolvedJson)
  const serialized = serializeDesignDocument(document)
  const absolutePath = resolve(outputPath)
  await mkdir(dirname(absolutePath), { recursive: true })
  await writeFile(absolutePath, serialized, { flag: 'wx', encoding: 'utf8' })
  const sha256 = await sha256Hex(new TextEncoder().encode(serialized))
  const ref = formatPathRef(absolutePath)
  return {
    ...ref,
    sha256,
    schemaVersion: document.schemaVersion,
    documentId: document.documentId,
    name: document.name,
    imageCount: collectDocumentImages(document).length,
    screens: document.screens.map((screen) => ({
      id: screen.id,
      name: screen.name,
      layout: isV2Screen(screen) ? 'v2' : (screen.layout ?? 'stack')
    }))
  }
}

export type CandidateCliResult = {
  path: string
  displayPath: string
  fileUrl: string
  markdownLink: string
  sourcePath: string
  baseSha256: string
  documentId: string
  targetScreenId: string
  targetScreenName: string
  mode: 'screen' | 'patch'
  layout: ScreenLayout | 'v2'
  affectedNodeIds?: string[]
  changeDescriptions?: string[]
  summary?: string
}

export async function createCandidateFromLayout(
  sourcePath: string,
  outputPath: string,
  screenId: string,
  layout: ScreenLayout,
  columns?: { left: readonly string[]; right: readonly string[] },
  summary?: string
): Promise<CandidateCliResult> {
  if (extname(sourcePath) !== '.odesign') {
    throw new Error('Source file must end with .odesign')
  }
  assertCandidateFileName(outputPath)
  const absSource = resolve(sourcePath)
  const absOutput = resolve(outputPath)
  if (absSource === absOutput) {
    throw new Error('Candidate path must be different from source .odesign path')
  }
  const sourceBytes = await readRegularFile(absSource, MAX_DOCUMENT_BYTES)
  const sourceText = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(sourceBytes)
  const sourceDoc = await parseAndVerifyDesignDocument(sourceText)
  const updatedScreen = applyLayoutToScreen(sourceDoc, screenId, layout, columns)
  const built = await buildCandidateFile(sourceBytes, updatedScreen, summary)
  await mkdir(dirname(absOutput), { recursive: true })
  await writeFile(absOutput, built.json, { flag: 'wx', encoding: 'utf8' })
  const ref = formatPathRef(absOutput)
  return {
    ...ref,
    sourcePath: absSource,
    baseSha256: built.candidate.baseSha256,
    documentId: built.candidate.documentId,
    targetScreenId: built.candidate.targetScreenId,
    targetScreenName: updatedScreen.name,
    mode: 'screen',
    layout: updatedScreen.layout ?? 'stack',
    ...(built.candidate.summary ? { summary: built.candidate.summary } : {})
  }
}

export async function createCandidateFromPatchJson(
  sourcePath: string,
  outputPath: string,
  targetScreenId: string,
  operations: readonly CandidatePatchOperation[],
  summary?: string
): Promise<CandidateCliResult> {
  if (extname(sourcePath) !== '.odesign') {
    throw new Error('Source file must end with .odesign')
  }
  assertCandidateFileName(outputPath)
  const absSource = resolve(sourcePath)
  const absOutput = resolve(outputPath)
  if (absSource === absOutput) {
    throw new Error('Candidate path must be different from source .odesign path')
  }
  const sourceBytes = await readRegularFile(absSource, MAX_DOCUMENT_BYTES)
  const built = await buildPatchCandidateFile(sourceBytes, targetScreenId, operations, summary)
  await mkdir(dirname(absOutput), { recursive: true })
  await writeFile(absOutput, built.json, { flag: 'wx', encoding: 'utf8' })
  const ref = formatPathRef(absOutput)
  const targetScreen = built.mergedDocument.screens.find((s) => s.id === targetScreenId)
  return {
    ...ref,
    sourcePath: absSource,
    baseSha256: built.candidate.baseSha256,
    documentId: built.candidate.documentId,
    targetScreenId: built.candidate.targetScreenId,
    targetScreenName: targetScreen?.name ?? targetScreenId,
    mode: 'patch',
    layout: 'v2',
    affectedNodeIds: built.affectedNodeIds,
    changeDescriptions: built.changeDescriptions,
    ...(built.candidate.summary ? { summary: built.candidate.summary } : {})
  }
}

export async function createCandidateFromScreenJson(
  sourcePath: string,
  outputPath: string,
  jsonText: string,
  summaryOverride?: string,
  pngBindings?: ReadonlyMap<string, string>
): Promise<CandidateCliResult> {
  if (extname(sourcePath) !== '.odesign') {
    throw new Error('Source file must end with .odesign')
  }
  assertCandidateFileName(outputPath)
  const absSource = resolve(sourcePath)
  const absOutput = resolve(outputPath)
  if (absSource === absOutput) {
    throw new Error('Candidate path must be different from source .odesign path')
  }
  const resolvedJson = await resolvePngRefsInJson(jsonText, pngBindings)
  let parsed: unknown
  try {
    parsed = JSON.parse(resolvedJson) as unknown
  } catch {
    throw new Error('Candidate payload is not valid JSON')
  }
  assertNoDuplicateJsonKeys(resolvedJson)
  if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error('Candidate payload must be a JSON object')
  }
  const obj = parsed as Record<string, unknown>

  // Mode 1: Localized patch payload { targetScreenId, operations, summary? }
  if ('operations' in obj) {
    for (const key of Object.keys(obj)) {
      if (key !== 'targetScreenId' && key !== 'operations' && key !== 'summary') {
        throw new Error(`Candidate patch payload has unknown field ${key}`)
      }
    }
    if (typeof obj.targetScreenId !== 'string') {
      throw new Error('Candidate patch payload requires targetScreenId')
    }
    if (!Array.isArray(obj.operations)) {
      throw new Error('Candidate patch payload requires operations array')
    }
    const summary = summaryOverride ?? (typeof obj.summary === 'string' ? obj.summary : undefined)
    return await createCandidateFromPatchJson(
      sourcePath,
      outputPath,
      obj.targetScreenId,
      obj.operations as CandidatePatchOperation[],
      summary
    )
  }

  // Mode 2: Whole-screen payload ({ screen, summary? } or bare screen object)
  let rawScreen: unknown
  let summary = summaryOverride
  if ('screen' in obj) {
    for (const key of Object.keys(obj)) {
      if (key !== 'screen' && key !== 'summary') {
        throw new Error(`Candidate payload has unknown field ${key}`)
      }
    }
    rawScreen = obj.screen
    if (summary === undefined && typeof obj.summary === 'string') {
      summary = obj.summary
    }
  } else {
    rawScreen = obj
  }
  const screenRec = rawScreen as Record<string, unknown> | null
  const screen: DesignScreen = screenRec && typeof screenRec === 'object' && 'root' in screenRec
    ? validateDesignScreenV2(rawScreen, 'screen', new Set<string>(), new Set<string>())
    : validateDesignScreen(rawScreen, 'screen', new Set<string>(), new Set<string>())
  const sourceBytes = await readRegularFile(absSource, MAX_DOCUMENT_BYTES)
  const built = await buildCandidateFile(sourceBytes, screen, summary)
  await mkdir(dirname(absOutput), { recursive: true })
  await writeFile(absOutput, built.json, { flag: 'wx', encoding: 'utf8' })
  const ref = formatPathRef(absOutput)
  return {
    ...ref,
    sourcePath: absSource,
    baseSha256: built.candidate.baseSha256,
    documentId: built.candidate.documentId,
    targetScreenId: built.candidate.targetScreenId,
    targetScreenName: screen.name,
    mode: 'screen',
    layout: isV2Screen(screen) ? 'v2' : (screen.layout ?? 'stack'),
    ...(built.candidate.summary ? { summary: built.candidate.summary } : {})
  }
}

export async function createCandidateFromRequest(
  sourcePath: string,
  outputPath: string,
  requestPath: string,
  jsonText: string,
  summaryOverride?: string,
  pngBindings?: ReadonlyMap<string, string>
): Promise<CandidateCliResult> {
  if (extname(sourcePath) !== '.odesign') {
    throw new Error('Source file must end with .odesign')
  }
  assertChangeRequestFileName(requestPath)
  assertCandidateFileName(outputPath)

  const absSource = resolve(sourcePath)
  const absRequest = resolve(requestPath)
  const sourceBytes = await readRegularFile(absSource, MAX_DOCUMENT_BYTES)
  const sourceText = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(sourceBytes)
  const sourceDoc = await parseAndVerifyDesignDocument(sourceText)
  const sourceSha256 = await sha256Hex(sourceBytes)
  const requestBytes = await readRegularFile(absRequest, MAX_CHANGE_REQUEST_BYTES)
  const verified = verifyChangeRequestAgainstDesign(sourceDoc, sourceSha256, requestBytes)

  const resolvedJson = await resolvePngRefsInJson(jsonText, pngBindings)
  let parsed: unknown
  try {
    parsed = JSON.parse(resolvedJson) as unknown
  } catch {
    throw new Error('Candidate payload is not valid JSON')
  }
  assertNoDuplicateJsonKeys(resolvedJson)
  if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error('Candidate payload must be a JSON object')
  }
  const obj = parsed as Record<string, unknown>

  if ('operations' in obj) {
    for (const key of Object.keys(obj)) {
      if (key !== 'targetScreenId' && key !== 'operations' && key !== 'summary') {
        throw new Error(`Candidate patch payload has unknown field ${key}`)
      }
    }
    const targetScreenId =
      obj.targetScreenId === undefined ? verified.request.targetScreenId : obj.targetScreenId
    if (typeof targetScreenId !== 'string' || targetScreenId !== verified.request.targetScreenId) {
      throw new Error(
        `Candidate targetScreenId must match change request screen ${verified.request.targetScreenId}`
      )
    }
    if (!Array.isArray(obj.operations)) {
      throw new Error('Candidate patch payload requires operations array')
    }
    const summary = summaryOverride ?? (typeof obj.summary === 'string' ? obj.summary : undefined)
    return await createCandidateFromPatchJson(
      sourcePath,
      outputPath,
      targetScreenId,
      obj.operations as CandidatePatchOperation[],
      summary
    )
  }

  const rawScreen = 'screen' in obj ? obj.screen : obj
  const screenId =
    rawScreen && typeof rawScreen === 'object' && !Array.isArray(rawScreen)
      ? (rawScreen as Record<string, unknown>).id
      : undefined
  if (screenId !== verified.request.targetScreenId) {
    throw new Error(
      `Candidate screen.id must match change request screen ${verified.request.targetScreenId}`
    )
  }
  return await createCandidateFromScreenJson(sourcePath, outputPath, resolvedJson, summaryOverride)
}

function wrapValidateMissingFileError(error: NodeJS.ErrnoException, label: string): NodeJS.ErrnoException {
  const wrapped = new Error(
    `${error.message}\n下一步：${label}不存在，请核对并补全已知路径后重新运行 validate --against；本命令不会扫描目录或猜测文件。`
  ) as NodeJS.ErrnoException
  wrapped.code = error.code
  if (error.errno !== undefined) wrapped.errno = error.errno
  if (error.syscall !== undefined) wrapped.syscall = error.syscall
  if (error.path !== undefined) wrapped.path = error.path
  return wrapped
}

async function readValidateAgainstFile(input: string, maxBytes: number, label: string): Promise<Buffer> {
  try {
    return await readRegularFile(input, maxBytes)
  } catch (error) {
    if (error instanceof Error && (error as NodeJS.ErrnoException).code === 'ENOENT') {
      throw wrapValidateMissingFileError(error as NodeJS.ErrnoException, label)
    }
    throw error
  }
}

export async function validateFile(filePath: string, againstPath?: string) {
  const absPath = resolve(filePath)
  if (absPath.endsWith('.odesign')) {
    if (againstPath !== undefined) {
      throw new Error('--against is only valid when validating a candidate file')
    }
    const bytes = await readRegularFile(absPath, MAX_DOCUMENT_BYTES)
    const text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes)
    const doc = await parseAndVerifyDesignDocument(text)
    const sha256 = await sha256Hex(bytes)
    return {
      kind: 'design' as const,
      schemaVersion: doc.schemaVersion,
      path: absPath,
      documentId: doc.documentId,
      sha256,
      imageCount: collectDocumentImages(doc).length,
      screens: doc.screens.map((screen) => ({
        id: screen.id,
        name: screen.name,
        layout: isV2Screen(screen) ? ('v2' as const) : (screen.layout ?? 'stack')
      }))
    }
  }
  if (absPath.endsWith(CANDIDATE_SUFFIX)) {
    const candidateBytes =
      againstPath !== undefined
        ? await readValidateAgainstFile(absPath, MAX_CANDIDATE_BYTES, '指定的候选文件')
        : await readRegularFile(absPath, MAX_CANDIDATE_BYTES)
    const candidate = await parseAndVerifyCandidateBytes(candidateBytes)
    const mode = isPatchCandidate(candidate) ? ('patch' as const) : ('screen' as const)
    if (againstPath !== undefined) {
      const sourceBytes = await readValidateAgainstFile(
        resolve(againstPath),
        MAX_DOCUMENT_BYTES,
        '--against 指定的 .odesign 原稿文件'
      )
      const sourceText = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(sourceBytes)
      const sourceDoc = await parseAndVerifyDesignDocument(sourceText)
      const sourceSha256 = await sha256Hex(sourceBytes)
      const prepared = await prepareAndVerifyCandidatePreview(sourceDoc, sourceSha256, candidateBytes)
      return {
        kind: 'candidate' as const,
        mode,
        path: absPath,
        documentId: candidate.documentId,
        targetScreenId: candidate.targetScreenId,
        targetScreenName: prepared.targetScreenName,
        layout: prepared.mode === 'patch' ? ('v2' as const) : prepared.targetLayout,
        affectedNodeIds: prepared.affectedNodeIds,
        changeDescriptions: prepared.changeDescriptions,
        verifiedAgainstSource: true
      }
    }
    return {
      kind: 'candidate' as const,
      mode,
      path: absPath,
      documentId: candidate.documentId,
      targetScreenId: candidate.targetScreenId,
      targetScreenName: isPatchCandidate(candidate) ? candidate.targetScreenId : candidate.screen.name,
      layout: isPatchCandidate(candidate)
        ? ('v2' as const)
        : (isV2Screen(candidate.screen) ? ('v2' as const) : (candidate.screen.layout ?? 'stack')),
      verifiedAgainstSource: false
    }
  }
  if (absPath.endsWith(CHANGE_REQUEST_SUFFIX)) {
    const requestBytes =
      againstPath !== undefined
        ? await readValidateAgainstFile(absPath, MAX_CHANGE_REQUEST_BYTES, '指定的修改单文件')
        : await readRegularFile(absPath, MAX_CHANGE_REQUEST_BYTES)
    const request = parseChangeRequestBytes(requestBytes)
    if (againstPath !== undefined) {
      const sourceBytes = await readValidateAgainstFile(
        resolve(againstPath),
        MAX_DOCUMENT_BYTES,
        '--against 指定的 .odesign 原稿文件'
      )
      const sourceText = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(sourceBytes)
      const sourceDoc = await parseAndVerifyDesignDocument(sourceText)
      const sourceSha256 = await sha256Hex(sourceBytes)
      let verified
      try {
        verified = verifyChangeRequestAgainstDesign(sourceDoc, sourceSha256, requestBytes)
      } catch (error) {
        if (error instanceof ChangeRequestError && error.code === 'stale_version') {
          throw new ChangeRequestError(
            error.code,
            `${error.message}\n下一步：修改单已过期，不可硬套到当前稿；请回到当前已保存的设计稿 ${againstPath}，在 Design 编辑器中确认保存后重新点选目标元素并「提修改」另存新的 .odesign-request.json，再重新运行 validate --against。`,
            error.userMessage
          )
        }
        throw error
      }
      const redactedNode = verified.node ? await redactNodeForCliOutput(verified.node) : undefined
      return {
        kind: 'request' as const,
        path: absPath,
        documentId: request.documentId,
        documentName: request.documentName,
        baseSha256: request.baseSha256,
        targetScreenId: request.targetScreenId,
        targetScreenName: verified.screen.name,
        targetElementId: request.targetElementId,
        targetKind: request.targetKind,
        targetLabel: request.targetLabel,
        intent: request.intent,
        verifiedAgainstSource: true,
        targetElement: verified.element,
        ...(redactedNode
          ? {
              targetNode: redactedNode,
              parentId: verified.parent?.id ?? null,
              parentChildrenIds: verified.parent ? verified.parent.children.map((child) => child.id) : []
            }
          : {})
      }
    }
    return {
      kind: 'request' as const,
      path: absPath,
      documentId: request.documentId,
      documentName: request.documentName,
      baseSha256: request.baseSha256,
      targetScreenId: request.targetScreenId,
      targetScreenName: request.targetScreenName,
      targetElementId: request.targetElementId,
      targetKind: request.targetKind,
      targetLabel: request.targetLabel,
      intent: request.intent,
      verifiedAgainstSource: false
    }
  }
  throw new Error(`Unsupported file extension: expected .odesign, ${CANDIDATE_SUFFIX}, or ${CHANGE_REQUEST_SUFFIX}`)
}

function parseFlags(tokens: readonly string[]) {
  const flags: Record<string, string | boolean> = {}
  const pngBindings = new Map<string, string>()
  const positionals: string[] = []
  const valueFlags = new Set(['--input', '--screen', '--layout', '--left', '--right', '--summary', '--against', '--request', '--design-guide'])
  for (let i = 0; i < tokens.length; i++) {
    const token = tokens[i]
    if (token === '--json') {
      flags.json = true
      continue
    }
    if (token === '--exec') {
      flags.exec = true
      continue
    }
    if (token === '--png') {
      const next = tokens[++i]
      if (!next || next.startsWith('--')) {
        throw new Error('Missing value for --png (expected <key>=<path.png>)')
      }
      const { key, path } = parsePngBindingArg(next)
      if (pngBindings.has(key)) {
        throw new Error(`Duplicate --png key ${key}`)
      }
      pngBindings.set(key, path)
      continue
    }
    if (valueFlags.has(token)) {
      const next = tokens[++i]
      if (!next || next.startsWith('--')) {
        throw new Error(`Missing value for ${token}`)
      }
      const key = token.slice(2)
      if (key in flags) throw new Error(`Duplicate flag ${token}`)
      flags[key] = next
      continue
    }
    if (token.startsWith('--')) {
      throw new Error(`Unknown flag ${token}`)
    }
    positionals.push(token)
  }
  return { flags, pngBindings, positionals }
}

function formatLayoutTag(layout: ScreenLayout | 'v2'): string {
  return layout === 'v2' ? '高保真画板' : layoutDisplayName(layout)
}

async function runCli(argv: readonly string[]) {
  const [command, ...rest] = argv
  if (!command || command === '--help' || command === '-h') {
    console.log(CLI_USAGE)
    return
  }
  if (command === 'contract') {
    const { flags, pngBindings, positionals } = parseFlags(rest)
    if (positionals.length !== 0 || pngBindings.size > 0 || Object.keys(flags).some((key) => key !== 'design-guide')) {
      throw new Error(CLI_USAGE)
    }
    const guidePath = typeof flags['design-guide'] === 'string' ? flags['design-guide'] : undefined
    const designGuideText = guidePath === undefined ? undefined : await readDesignGuideText(guidePath)
    console.log(renderContractText({ designGuideText }))
    return
  }

  const { flags, pngBindings, positionals } = parseFlags(rest)
  const asJson = flags.json === true

  if (command === 'create') {
    const [outputPath] = positionals
    if (!outputPath || positionals.length !== 1) throw new Error(CLI_USAGE)
    const jsonText = await readJsonPayload(
      typeof flags.input === 'string' ? flags.input : undefined,
      MAX_DOCUMENT_BYTES
    )
    const result = await createDesignFile(outputPath, jsonText, pngBindings.size > 0 ? pngBindings : undefined)
    if (asJson) {
      console.log(JSON.stringify(result, null, 2))
      return
    }
    const screenSummary = result.screens.map((s) => `${s.name}（${formatLayoutTag(s.layout)}）`).join(' / ')
    console.log(`已创建可点击设计稿：${result.displayPath}`)
    console.log(`文件引用：${result.markdownLink}`)
    console.log(`画板（${result.screens.length} 屏${result.imageCount > 0 ? `，含 ${result.imageCount} 张嵌入 PNG` : ''}）：${screenSummary}`)
    console.log(`打开方式：在 Orca 文件树点击 ${result.displayPath}`)
    console.log(`同屏入口：bun scripts/odesign.ts open ${quoteCliArg(result.path)}（默认不切换界面；用户明确要求打开时再加 --exec）`)
    return
  }

  if (command === 'candidate') {
    const [sourcePath, outputPath] = positionals
    if (!sourcePath || !outputPath || positionals.length !== 2) throw new Error(CLI_USAGE)
    const summary = typeof flags.summary === 'string' ? flags.summary : undefined
    const activePngBindings = pngBindings.size > 0 ? pngBindings : undefined
    let result: CandidateCliResult
    if (typeof flags.request === 'string') {
      if (typeof flags.layout === 'string' || typeof flags.screen === 'string') {
        throw new Error('--request cannot be combined with --screen/--layout; pass patch or screen JSON via stdin or --input')
      }
      const jsonText = await readJsonPayload(
        typeof flags.input === 'string' ? flags.input : undefined,
        MAX_CANDIDATE_BYTES
      )
      result = await createCandidateFromRequest(sourcePath, outputPath, flags.request, jsonText, summary, activePngBindings)
    } else if (typeof flags.layout === 'string' || typeof flags.screen === 'string') {
      if (activePngBindings) {
        throw new Error('--png cannot be combined with legacy v1 --screen/--layout mode')
      }
      if (typeof flags.screen !== 'string' || typeof flags.layout !== 'string') {
        throw new Error('--screen and --layout must be provided together')
      }
      if (!(SCREEN_LAYOUTS as readonly string[]).includes(flags.layout)) {
        throw new Error(`--layout must be one of: ${SCREEN_LAYOUTS.join(', ')}`)
      }
      const layout = flags.layout as ScreenLayout
      const columns = layout === 'two-column'
        ? {
            left: splitIdList(typeof flags.left === 'string' ? flags.left : '', '--left'),
            right: splitIdList(typeof flags.right === 'string' ? flags.right : '', '--right')
          }
        : undefined
      result = await createCandidateFromLayout(sourcePath, outputPath, flags.screen, layout, columns, summary)
    } else {
      const jsonText = await readJsonPayload(
        typeof flags.input === 'string' ? flags.input : undefined,
        MAX_CANDIDATE_BYTES
      )
      result = await createCandidateFromScreenJson(sourcePath, outputPath, jsonText, summary, activePngBindings)
    }
    if (asJson) {
      console.log(JSON.stringify(result, null, 2))
      return
    }
    console.log(`已生成独立候选文件（未修改原稿）：${result.displayPath}`)
    console.log(`文件引用：${result.markdownLink}`)
    console.log(`目标画板：${result.targetScreenName}（${result.mode === 'patch' ? '局部视觉迭代' : formatLayoutTag(result.layout)}）`)
    if (result.changeDescriptions?.length) {
      for (const desc of result.changeDescriptions) {
        console.log(`  - ${desc}`)
      }
    }
    console.log(`下一步：bun scripts/odesign.ts open ${quoteCliArg(result.path)} --against ${quoteCliArg(result.sourcePath)} 核验后，在编辑器点「应用候选」选择 ${result.displayPath}。`)
    return
  }

  if (command === 'validate') {
    const [filePath] = positionals
    if (!filePath || positionals.length !== 1 || pngBindings.size > 0) throw new Error(CLI_USAGE)
    const againstPath = typeof flags.against === 'string' ? flags.against : undefined
    const result = await validateFile(filePath, againstPath)
    if (asJson) {
      console.log(JSON.stringify(result, null, 2))
      return
    }
    if (result.kind === 'design') {
      const imageNote = result.imageCount > 0 ? `，含 ${result.imageCount} 张 PNG` : ''
      console.log(`有效 .odesign（v${result.schemaVersion}）：${filePath}（${result.screens.length} 个画板${imageNote}）`)
    } else if (result.kind === 'request') {
      console.log(
        `有效修改单：${filePath}（画板 ${result.targetScreenName} · 选区 ${result.targetLabel}${result.verifiedAgainstSource ? '，已核验与原稿字节及选区一致' : ''}）`
      )
      console.log(`修改意图：${result.intent}`)
    } else {
      const verifiedNote = againstPath !== undefined ? '，已核验与原稿版本一致（未应用）' : ''
      console.log(
        `有效候选文件：${filePath}（目标画板 ${result.targetScreenName}，${result.mode === 'patch' ? '局部视觉迭代' : formatLayoutTag(result.layout)}${verifiedNote}）`
      )
      if (againstPath !== undefined) {
        console.log(
          `下一步：本次仅完成只读校验，未应用候选、未改动原稿；仅当候选与原稿真实路径均在当前工作区且位于同一目录时，才运行只读命令 bun scripts/odesign.ts open ${quoteCliArg(result.path)} --against ${quoteCliArg(resolve(againstPath))}，并以 open 回执为准进入后续操作（本命令不复制、不自动移动，也不替用户猜测路径）。`
        )
      }
    }
    return
  }

  if (command === 'open') {
    const [filePath] = positionals
    if (!filePath || positionals.length !== 1 || pngBindings.size > 0) throw new Error(CLI_USAGE)
    if (Object.keys(flags).some((key) => key !== 'json' && key !== 'against' && key !== 'exec')) {
      throw new Error(CLI_USAGE)
    }
    const against = typeof flags.against === 'string' ? flags.against : undefined
    const shouldExec = flags.exec === true
    const result = await prepareOpenHandoff({ filePath, againstPath: against, workspaceRoot: process.cwd() })
    if (shouldExec) {
      executePluginOpen(result.openEditorPath)
      result.executed = true
    }
    if (asJson) {
      console.log(JSON.stringify(result, null, 2))
      return
    }
    console.log(formatOpenHandoffText(result))
    if (shouldExec) {
      console.log('已调用 orca plugin open（不切换焦点、不放置聊天分栏）。')
    }
    return
  }

  throw new Error(CLI_USAGE)
}

function invokedAsCli(): boolean {
  const entry = process.argv[1]
  return entry !== undefined && /odesign\.(ts|js)$/.test(entry.replaceAll('\\', '/'))
}

if (invokedAsCli()) {
  try {
    await runCli(process.argv.slice(2))
  } catch (error) {
    const message =
      error instanceof CandidateError || error instanceof ChangeRequestError || error instanceof Error
        ? error.message
        : String(error)
    console.error(message === CLI_USAGE ? CLI_USAGE : `odesign failed: ${message}`)
    process.exitCode = 1
  }
}

export { screenModeDisplayName }
