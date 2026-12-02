// Local browser preview: real editor/main.ts in an isolated frame, simulated host only.
// Does not start Orca, does not call the Orca CLI, does not write workspace drafts.
import { join } from 'node:path'
import { startIsolatedPreview, TODOMVC_RELATIVE_PATH } from '../preview/isolated-host'

export const PREVIEW_CLI_USAGE = '用法: bun scripts/preview.ts [--design <local.odesign>]'

export type PreviewCliArgs = {
  designPath?: string
  help: boolean
}

export function parsePreviewCliArgs(argv: readonly string[]): PreviewCliArgs {
  let designPath: string | undefined
  let help = false

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i]
    if (arg === '-h' || arg === '--help') {
      help = true
      continue
    }
    if (arg === '--design') {
      if (designPath !== undefined) {
        throw new Error(`--design 只能指定一次。\n${PREVIEW_CLI_USAGE}`)
      }
      const next = argv[i + 1]
      if (next === undefined || !next.trim()) {
        throw new Error(`--design 缺少文件路径参数。\n${PREVIEW_CLI_USAGE}`)
      }
      designPath = next
      i += 1
      continue
    }
    if (arg.startsWith('--design=')) {
      if (designPath !== undefined) {
        throw new Error(`--design 只能指定一次。\n${PREVIEW_CLI_USAGE}`)
      }
      const value = arg.slice('--design='.length)
      if (!value.trim()) {
        throw new Error(`--design 缺少文件路径参数。\n${PREVIEW_CLI_USAGE}`)
      }
      designPath = value
      continue
    }
    throw new Error(`不支持的参数: ${arg}\n${PREVIEW_CLI_USAGE}`)
  }

  return { designPath, help }
}

if (import.meta.main) {
  try {
    const parsed = parsePreviewCliArgs(process.argv.slice(2))
    if (parsed.help) {
      console.log(PREVIEW_CLI_USAGE)
      console.log('不加参数默认加载仓库 TodoMVC Harbor 夹具；加 --design <local.odesign> 一次性只读装载指定文件快照。')
      process.exit(0)
    }

    const repoRoot = join(import.meta.dir, '..')
    const rawPort = process.env.PORT
    const port = rawPort !== undefined && rawPort !== '' ? Number(rawPort) : 4173
    const preview = await startIsolatedPreview({
      repoRoot,
      designPath: parsed.designPath,
      cwd: process.cwd(),
      hostname: '127.0.0.1',
      port: Number.isFinite(port) ? port : 4173
    })

    const shutdown = () => {
      preview.stop()
      process.exit(0)
    }
    process.on('SIGINT', shutdown)
    process.on('SIGTERM', shutdown)

    console.log(`独立预览（模拟宿主，非 Orca 桌面）: ${preview.url}`)
    if (preview.sourceKind === 'file') {
      console.log(`快照: ${preview.fixturePath} SHA-256 ${preview.fixtureSha256}`)
      console.log('绑定 127.0.0.1；一次性只读快照（进程内会话）；Save/重开/重置不写回或监控源文件。Ctrl+C 退出。')
    } else {
      console.log(`夹具: ${TODOMVC_RELATIVE_PATH} SHA-256 ${preview.fixtureSha256}`)
      console.log('绑定 127.0.0.1；进程内会话；默认不读写工作区设计稿。Ctrl+C 退出。')
    }
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    console.error(`错误: ${message}`)
    process.exit(1)
  }
}
