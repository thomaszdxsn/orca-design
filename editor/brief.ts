import {
  BADGE_TONES,
  BUTTON_VARIANTS,
  DENSITY_MODES,
  ELEMENT_COLUMNS,
  ELEMENT_KINDS,
  ELEVATION_MODES,
  FIELD_TYPES,
  FONT_FAMILIES,
  GRID_COLUMNS,
  ICON_GLYPHS,
  ID_PATTERN,
  IMAGE_FITS,
  IMAGE_MAX_HEIGHTS,
  IMAGE_RADIUS_SCALES,
  MAX_DOCUMENT_BYTES,
  MAX_DOCUMENT_IMAGE_PNG_BYTES,
  MAX_DOCUMENT_IMAGES,
  MAX_IMAGE_DECOMPRESSED_BYTES,
  MAX_IMAGE_DIMENSION,
  MAX_IMAGE_PIXELS,
  MAX_IMAGE_PNG_BYTES,
  MAX_PNG_ANCILLARY_BYTES,
  MAX_PNG_ICCP_DECOMPRESSED_BYTES,
  NODE_KINDS,
  SCHEMA_VERSION,
  SCHEMA_VERSION_V2,
  SCREEN_LAYOUTS,
  SPACE_SCALES,
  SURFACE_ROLES,
  serializeDesignDocument
} from './document'
import { formatByteSize, MAX_CANDIDATE_BYTES, MAX_CANDIDATE_IMAGE_PNG_BYTES } from './png'
import { threeScreenDocument } from './fixture'

export const SAMPLE_FLOW = '项目列表 → 项目详情 → 编辑项目 → 返回'

export function designContractText(): string {
  return [
    `支持 schemaVersion ${SCHEMA_VERSION_V2}（推荐：高保真设计稿，带可组合 design tokens 与组件树）以及 ${SCHEMA_VERSION}（兼容旧版线框稿）。`,
    '',
    `### schemaVersion ${SCHEMA_VERSION_V2}（高保真可组合设计）`,
    '- 根对象字段：schemaVersion (2), documentId, name, entryScreenId, tokens, screens。',
    '- tokens（由稿内数据驱动，不可写任意 CSS）：',
    '  - colors（必填）：canvas, surface, surfaceMuted, text, textMuted, border, accent, onAccent；可选 textSubtle, borderSubtle, accentSoft, success, warning, danger, info（均为 6 位 #RRGGBB）。',
    `  - typography（可选）：fontFamily (${FONT_FAMILIES.join(' / ')}), scale (compact / default / relaxed), baseSize (12..16), headingWeight (500 / 600 / 700), headingTracking (tight / normal / wide)。`,
    '  - spacing（可选）：unit (4 / 6 / 8), xs (2..12), sm (4..20), md (8..32), lg (12..48), xl (16..64)。',
    '  - radius（可选）：sm (0..12), md (0..20), lg (0..28)。',
    `  - borders（可选）：width (1 / 2), style (solid / none)；elevation (${ELEVATION_MODES.join(' / ')})；artboardWidth (720..1280)。`,
    '- screens[]：每个画板含 id, name, root（根容器，必须为 stack / grid / card 之一）。',
    `- 受支持的有限语义节点（${NODE_KINDS.length} 种）：`,
    '  - 容器节点（含 children，可附可读 label 便于局部 diff 展示）：',
    `    - stack: direction (vertical / horizontal), gap/padding (${SPACE_SCALES.join('/')}), align, justify, wrap, surface (${SURFACE_ROLES.join('/')}), border, radius, shadow, width (auto/full/grow/narrow)。`,
    `    - grid: columns (${GRID_COLUMNS.join(' / ')}), gap, padding, align, surface, border, radius。`,
    `    - card: density (${DENSITY_MODES.join(' / ')}), direction, gap, padding, align, justify, surface, border, radius, shadow。`,
    '  - 内容与视觉控件节点（仅用于设计与点击导航，不做真实提交/登录/数据写入）：',
    '    - heading: text, level (1..4), tone (default/muted/accent)。',
    '    - text: text, size (xs/sm/md/lg), weight (regular/medium/semibold), tone。',
    `    - button: text, variant (${BUTTON_VARIANTS.join('/')}), size (sm/md/lg), icon, fullWidth, targetScreenId（可选跳转）。`,
    '    - nav-item: text, active, badge, icon, targetScreenId（可选跳转）。',
    `    - badge: text, tone (${BADGE_TONES.join('/')}), variant (soft/outline/solid), dot (boolean)。`,
    '    - metric: label, value, delta, deltaTone (neutral/success/warning/danger), caption。',
    '    - progress: label, value (0..100), valueLabel, tone (accent/success/warning/danger/neutral), size (sm/md)。',
    `    - field: label, fieldType (${FIELD_TYPES.join('/')}), value, placeholder, helper, required, checked, options。`,
    '    - divider: orientation (horizontal/vertical)；avatar: initials (1..3 chars), label, tone, size；kv: label, value, tone, badgeTone。',
    `    - image（受限本地静态 PNG 截图，文档内携带）: alt（必填非空纯文本，≤240 字符）, width / height（必填正整数像素，1..${MAX_IMAGE_DIMENSION}，总像素 ≤ ${MAX_IMAGE_PIXELS}，须与 PNG IHDR 实测尺寸完全一致）, pngBase64（必填严格规范 RFC 4648 base64 的原始静态 PNG 字节，仅支持非隔行 interlace=0、8-bit 及以下灰阶/索引/RGB/GA/RGBA；禁止 APNG 动图 acTL/fcTL/fdAT、zTXt/iTXt 压缩文本、16-bit/隔行扫描、URL/路径/data URL/SVG/HTML/JPEG/WebP）；可选 fit (${IMAGE_FITS.join('/')}, 默认 contain), maxHeight (${IMAGE_MAX_HEIGHTS.join('/')}, 默认 none), radius (${IMAGE_RADIUS_SCALES.join('/')}, 默认 sm), border (none/subtle/default/strong/accent, 默认 subtle), caption (≤240 字符)。`,
    `  - 图片与文档负载上限：单张 PNG 原始字节 ≤ ${formatByteSize(MAX_IMAGE_PNG_BYTES)}、解压扫描行总计 ≤ ${formatByteSize(MAX_IMAGE_DECOMPRESSED_BYTES)}、辅助 chunk 总计 ≤ ${formatByteSize(MAX_PNG_ANCILLARY_BYTES)}、可选 iCCP 解压 ≤ ${formatByteSize(MAX_PNG_ICCP_DECOMPRESSED_BYTES)}；单份文档最多 ${MAX_DOCUMENT_IMAGES} 张图、图片原始字节总计 ≤ ${formatByteSize(MAX_DOCUMENT_IMAGE_PNG_BYTES)}、整份 .odesign ≤ ${formatByteSize(MAX_DOCUMENT_BYTES)}；单份候选图片总计 ≤ ${formatByteSize(MAX_CANDIDATE_IMAGE_PNG_BYTES)}、整份候选 ≤ ${formatByteSize(MAX_CANDIDATE_BYTES)}。`,
    '  - 静态 PNG 校验边界：入口均校验 PNG 签名、chunk CRC-32、IHDR 与非隔行/≤8-bit 约束、拒绝 APNG 与 zTXt/iTXt，并经平台原生 DecompressionStream("deflate") 流式验证 IDAT（及可选 iCCP）压缩流完整、Adler-32 结尾、解压字节数与 IHDR 扫描行一致且每行 filter 字节合法（0..4），不申请整张位图内存。',
    '  - 兼容性：无 image 节点的 v1 / v2 老稿打开、保存、对比与导出语义不变；含 image 节点的 v2 稿在不支持 image 的旧版编辑器中会以纯文本错误安全拒绝（invalid_kind），不会静默丢图或写坏原稿。',
    `  - 可选安全图标（icon）：${ICON_GLYPHS.join(', ')}。`,
    `- 稳定 ID 必须匹配 ${ID_PATTERN.source}，画板 ID 与节点 ID 全局唯一；只有 button / nav-item 可声明 targetScreenId，目标画板必须存在，否则视为悬空跳转并拒绝。`,
    '- 严禁任意 HTML、CSS、style 字段、外链图片/字体、路径协议、非 PNG 格式或脚本。',
    '',
    `### schemaVersion ${SCHEMA_VERSION}（旧版线框兼容）`,
    `- schemaVersion 必须是 ${SCHEMA_VERSION}；screen 含 id, name, layout (${SCREEN_LAYOUTS.join(' / ')} 可选), elements。`,
    `- element 含 id, kind (${ELEMENT_KINDS.join(' / ')}), text, targetScreenId（仅 button）, column（${ELEMENT_COLUMNS.join(' / ')}，仅 two-column 需要）。`
  ].join('\n')
}

export function buildGenerationRequest(briefing: string): string {
  const brief = briefing.trim()
  const sample = serializeDesignDocument(threeScreenDocument()).trimEnd()
  return [
    '请根据设计简报生成一份 Orca Design 原型文档。',
    '',
    '## 输出要求',
    '- 只返回一份合法的 .odesign 文档 JSON（推荐使用 schemaVersion 2 高保真可组合结构）。',
    '- 不要返回解释、Markdown、HTML、JavaScript，也不要要求运行任何代码。',
    '- 不要执行模型输出中的脚本；本插件只会解析 JSON 并用内置渲染器预览。',
    '',
    '## 设计简报',
    brief,
    '',
    `## 当前受支持的 .odesign 合同（schemaVersion ${SCHEMA_VERSION} / ${SCHEMA_VERSION_V2}）`,
    designContractText(),
    '',
    `## 样例流程（合成数据，不是真实 agent 输出）`,
    SAMPLE_FLOW,
    '旧版 v1 最小结构示例：',
    sample,
    ''
  ].join('\n')
}
