// Synthetic v2 .odesign fixtures ONLY for automated tests and isolated Chromium verification.
// NOT imported by runtime editor/CLI code and MUST NOT be misrepresented as real Bot output.
import { SCHEMA_VERSION_V2, type DesignDocumentV2, type DesignNode } from '../editor/document'
import type { CandidatePatchOperation } from '../editor/candidate'

function projectSidebar(prefix: string, active: 'list' | 'detail' | 'edit'): DesignNode {
  return {
    id: `${prefix}-sidebar`,
    kind: 'stack',
    label: '左侧导航栏',
    surface: 'muted',
    padding: 'md',
    gap: 'md',
    justify: 'between',
    children: [
      {
        id: `${prefix}-nav-top`,
        kind: 'stack',
        gap: 'md',
        children: [
          {
            id: `${prefix}-brand`,
            kind: 'stack',
            direction: 'horizontal',
            align: 'center',
            gap: 'sm',
            children: [
              { id: `${prefix}-brand-av`, kind: 'avatar', initials: 'OR', label: '研发交付空间', tone: 'accent', size: 'md' }
            ]
          },
          { id: `${prefix}-nav-div`, kind: 'divider' },
          {
            id: `${prefix}-nav-group`,
            kind: 'stack',
            gap: 'xs',
            children: [
              { id: `${prefix}-nav-list`, kind: 'nav-item', text: '项目总览', icon: 'layers', active: active === 'list', badge: '6', targetScreenId: 'screen-list' },
              { id: `${prefix}-nav-detail`, kind: 'nav-item', text: '重点项目 · Alpha', icon: 'flag', active: active === 'detail', badge: '72%', targetScreenId: 'screen-detail' },
              { id: `${prefix}-nav-edit`, kind: 'nav-item', text: '项目配置草稿', icon: 'sliders', active: active === 'edit', targetScreenId: 'screen-edit' },
              { id: `${prefix}-nav-team`, kind: 'nav-item', text: '成员排期', icon: 'users', badge: '14' },
              { id: `${prefix}-nav-archive`, kind: 'nav-item', text: '已归档项目', icon: 'archive', badge: '19' }
            ]
          }
        ]
      },
      {
        id: `${prefix}-sidebar-foot`,
        kind: 'card',
        label: '周期提示卡',
        density: 'compact',
        surface: 'surface',
        border: 'subtle',
        radius: 'md',
        shadow: 'none',
        children: [
          { id: `${prefix}-foot-k`, kind: 'text', text: '当前迭代周期', size: 'xs', weight: 'semibold', tone: 'muted' },
          { id: `${prefix}-foot-v`, kind: 'text', text: '2026 Q4 · 第 8 周', size: 'sm', weight: 'medium' },
          { id: `${prefix}-foot-p`, kind: 'progress', value: 78, tone: 'accent', size: 'sm' }
        ]
      }
    ]
  }
}

/**
 * Synthetic 3-screen high-fidelity project workspace (Acceptance Brief fixture).
 * Demonstrates modern desktop B2B visual hierarchy purely via .odesign v2 tokens & composable nodes.
 */
export function syntheticProjectWorkspaceV2(): DesignDocumentV2 {
  return {
    schemaVersion: SCHEMA_VERSION_V2,
    documentId: 'hf-project-workspace',
    name: '项目交付工作台（高保真合成验收稿）',
    entryScreenId: 'screen-list',
    tokens: {
      colors: {
        canvas: '#F6F7F9',
        surface: '#FFFFFF',
        surfaceMuted: '#F1F3F6',
        text: '#0F172A',
        textMuted: '#475569',
        textSubtle: '#64748B',
        border: '#E2E8F0',
        borderSubtle: '#EDF0F5',
        accent: '#2563EB',
        onAccent: '#FFFFFF',
        accentSoft: '#EFF6FF',
        success: '#15803D',
        warning: '#B45309',
        danger: '#B91C1C',
        info: '#1D4ED8'
      },
      typography: {
        fontFamily: 'sans',
        scale: 'default',
        baseSize: 14,
        headingWeight: 600,
        headingTracking: 'tight'
      },
      spacing: {
        unit: 4,
        xs: 6,
        sm: 12,
        md: 18,
        lg: 24,
        xl: 32
      },
      radius: {
        sm: 6,
        md: 10,
        lg: 14
      },
      borders: {
        width: 1,
        style: 'solid'
      },
      elevation: 'subtle',
      artboardWidth: 1120
    },
    screens: [
      {
        id: 'screen-list',
        name: '项目列表',
        root: {
          id: 'list-shell',
          kind: 'grid',
          label: '项目列表工作区',
          columns: 'sidebar-main',
          children: [
            projectSidebar('list', 'list'),
            {
              id: 'list-main',
              kind: 'stack',
              label: '项目列表主区',
              padding: 'lg',
              gap: 'md',
              children: [
                {
                  id: 'list-header',
                  kind: 'stack',
                  direction: 'horizontal',
                  justify: 'between',
                  align: 'center',
                  wrap: true,
                  gap: 'sm',
                  children: [
                    {
                      id: 'list-header-copy',
                      kind: 'stack',
                      gap: 'xs',
                      children: [
                        { id: 'list-title', kind: 'heading', text: '项目列表', level: 1 },
                        { id: 'list-subtitle', kind: 'text', text: '汇总当前季度研发主线、里程碑达成率与风险预警', size: 'sm', tone: 'muted' }
                      ]
                    },
                    {
                      id: 'list-header-actions',
                      kind: 'stack',
                      direction: 'horizontal',
                      gap: 'xs',
                      children: [
                        { id: 'list-filter-btn', kind: 'button', text: '按风险筛选', variant: 'outline', size: 'md', icon: 'sliders' },
                        { id: 'list-new-btn', kind: 'button', text: '新建项目', variant: 'primary', size: 'md', icon: 'plus', targetScreenId: 'screen-edit' }
                      ]
                    }
                  ]
                },
                {
                  id: 'list-kpi-grid',
                  kind: 'grid',
                  label: '顶部指标带',
                  columns: '3',
                  gap: 'sm',
                  children: [
                    {
                      id: 'list-kpi-1',
                      kind: 'card',
                      density: 'compact',
                      children: [
                        { id: 'list-m-active', kind: 'metric', label: '进行中项目', value: '6', delta: '+2 本月', deltaTone: 'success', caption: '含 3 条核心平台主线' }
                      ]
                    },
                    {
                      id: 'list-kpi-2',
                      kind: 'card',
                      density: 'compact',
                      children: [
                        { id: 'list-m-ontrack', kind: 'metric', label: '按期交付率', value: '88%', delta: '+4.2%', deltaTone: 'success', caption: '最近 30 天里程碑统计' }
                      ]
                    },
                    {
                      id: 'list-kpi-3',
                      kind: 'card',
                      density: 'compact',
                      children: [
                        { id: 'list-m-risk', kind: 'metric', label: '需关注风险', value: '1', delta: '本周评审', deltaTone: 'warning', caption: 'Gamma 数据迁移依赖' }
                      ]
                    }
                  ]
                },
                {
                  id: 'list-cards-stack',
                  kind: 'stack',
                  label: '项目卡片列表',
                  gap: 'sm',
                  children: [
                    {
                      id: 'proj-alpha-card',
                      kind: 'card',
                      label: '项目 Alpha 卡片',
                      density: 'comfortable',
                      children: [
                        {
                          id: 'alpha-top',
                          kind: 'stack',
                          direction: 'horizontal',
                          justify: 'between',
                          align: 'center',
                          wrap: true,
                          gap: 'sm',
                          children: [
                            {
                              id: 'alpha-title-row',
                              kind: 'stack',
                              direction: 'horizontal',
                              align: 'center',
                              gap: 'xs',
                              wrap: true,
                              children: [
                                { id: 'alpha-heading', kind: 'heading', text: 'Alpha 核心平台重构', level: 2 },
                                { id: 'alpha-status', kind: 'badge', text: '进行中', tone: 'success', variant: 'soft', dot: true },
                                { id: 'alpha-priority', kind: 'badge', text: 'P0 主线', tone: 'accent', variant: 'outline' }
                              ]
                            },
                            {
                              id: 'alpha-actions',
                              kind: 'stack',
                              direction: 'horizontal',
                              gap: 'xs',
                              children: [
                                { id: 'list-edit-alpha', kind: 'button', text: '编辑', variant: 'ghost', size: 'sm', icon: 'edit', targetScreenId: 'screen-edit' },
                                { id: 'list-open-alpha', kind: 'button', text: '查看详情', variant: 'primary', size: 'sm', icon: 'arrow-right', targetScreenId: 'screen-detail' }
                              ]
                            }
                          ]
                        },
                        { id: 'alpha-desc', kind: 'text', text: '统一网关鉴权与多租户权限边界，覆盖 12 个核心服务接口，目标 12 月中旬完成灰度切换。', size: 'sm', tone: 'muted' },
                        { id: 'alpha-progress', kind: 'progress', label: '阶段完成度', value: 72, valueLabel: '72% · 18/25 任务', tone: 'accent', size: 'md' },
                        {
                          id: 'alpha-meta',
                          kind: 'stack',
                          direction: 'horizontal',
                          justify: 'between',
                          align: 'center',
                          wrap: true,
                          gap: 'sm',
                          children: [
                            { id: 'alpha-owner', kind: 'avatar', initials: '林', label: '林知微 · 平台架构', tone: 'accent', size: 'sm' },
                            { id: 'alpha-due', kind: 'text', text: '目标交付：2026-12-15 · 里程碑 M3', size: 'xs', tone: 'subtle' }
                          ]
                        }
                      ]
                    },
                    {
                      id: 'proj-beta-card',
                      kind: 'card',
                      label: '项目 Beta 卡片',
                      density: 'comfortable',
                      children: [
                        {
                          id: 'beta-top',
                          kind: 'stack',
                          direction: 'horizontal',
                          justify: 'between',
                          align: 'center',
                          wrap: true,
                          gap: 'sm',
                          children: [
                            {
                              id: 'beta-title-row',
                              kind: 'stack',
                              direction: 'horizontal',
                              align: 'center',
                              gap: 'xs',
                              wrap: true,
                              children: [
                                { id: 'beta-heading', kind: 'heading', text: 'Beta 计费对账引擎', level: 2 },
                                { id: 'beta-status', kind: 'badge', text: '评审中', tone: 'info', variant: 'soft', dot: true }
                              ]
                            },
                            { id: 'list-open-beta', kind: 'button', text: '查看详情', variant: 'outline', size: 'sm', targetScreenId: 'screen-detail' }
                          ]
                        },
                        { id: 'beta-desc', kind: 'text', text: '支持按量计费账单回溯与日级自动核对，已进入最终财务核验阶段。', size: 'sm', tone: 'muted' },
                        { id: 'beta-progress', kind: 'progress', label: '阶段完成度', value: 91, valueLabel: '91% · 20/22 任务', tone: 'success', size: 'sm' },
                        {
                          id: 'beta-meta',
                          kind: 'stack',
                          direction: 'horizontal',
                          justify: 'between',
                          align: 'center',
                          wrap: true,
                          gap: 'sm',
                          children: [
                            { id: 'beta-owner', kind: 'avatar', initials: '陈', label: '陈屿 · 商业化基础', tone: 'success', size: 'sm' },
                            { id: 'beta-due', kind: 'text', text: '目标交付：2026-12-04 · 验收封板', size: 'xs', tone: 'subtle' }
                          ]
                        }
                      ]
                    },
                    {
                      id: 'proj-gamma-card',
                      kind: 'card',
                      label: '项目 Gamma 卡片',
                      density: 'comfortable',
                      children: [
                        {
                          id: 'gamma-top',
                          kind: 'stack',
                          direction: 'horizontal',
                          justify: 'between',
                          align: 'center',
                          wrap: true,
                          gap: 'sm',
                          children: [
                            {
                              id: 'gamma-title-row',
                              kind: 'stack',
                              direction: 'horizontal',
                              align: 'center',
                              gap: 'xs',
                              wrap: true,
                              children: [
                                { id: 'gamma-heading', kind: 'heading', text: 'Gamma 多区域数据同步', level: 2 },
                                { id: 'gamma-status', kind: 'badge', text: '风险预警', tone: 'warning', variant: 'soft', dot: true }
                              ]
                            },
                            { id: 'list-open-gamma', kind: 'button', text: '查看详情', variant: 'outline', size: 'sm', targetScreenId: 'screen-detail' }
                          ]
                        },
                        { id: 'gamma-desc', kind: 'text', text: '跨区只读副本同步延迟高于目标阈值，等待上游索引改造窗口确认。', size: 'sm', tone: 'muted' },
                        { id: 'gamma-progress', kind: 'progress', label: '阶段完成度', value: 46, valueLabel: '46% · 11/24 任务', tone: 'warning', size: 'sm' },
                        {
                          id: 'gamma-meta',
                          kind: 'stack',
                          direction: 'horizontal',
                          justify: 'between',
                          align: 'center',
                          wrap: true,
                          gap: 'sm',
                          children: [
                            { id: 'gamma-owner', kind: 'avatar', initials: '周', label: '周衡 · 数据基础设施', tone: 'warning', size: 'sm' },
                            { id: 'gamma-due', kind: 'text', text: '目标交付：2026-12-28 · 需重排', size: 'xs', tone: 'warning' }
                          ]
                        }
                      ]
                    }
                  ]
                }
              ]
            }
          ]
        }
      },
      {
        id: 'screen-detail',
        name: '项目详情',
        root: {
          id: 'detail-shell',
          kind: 'grid',
          label: '项目详情工作区',
          columns: 'sidebar-main',
          children: [
            projectSidebar('detail', 'detail'),
            {
              id: 'detail-main',
              kind: 'stack',
              label: '项目详情主区',
              padding: 'lg',
              gap: 'md',
              children: [
                {
                  id: 'detail-topbar',
                  kind: 'stack',
                  direction: 'horizontal',
                  justify: 'between',
                  align: 'center',
                  wrap: true,
                  gap: 'sm',
                  children: [
                    {
                      id: 'detail-title-group',
                      kind: 'stack',
                      gap: 'xs',
                      children: [
                        {
                          id: 'detail-crumb-row',
                          kind: 'stack',
                          direction: 'horizontal',
                          align: 'center',
                          gap: 'xs',
                          children: [
                            { id: 'detail-back', kind: 'button', text: '返回列表', variant: 'ghost', size: 'sm', icon: 'arrow-left', targetScreenId: 'screen-list' },
                            { id: 'detail-crumb-sep', kind: 'text', text: '/ Alpha 核心平台重构', size: 'xs', tone: 'subtle' }
                          ]
                        },
                        {
                          id: 'detail-heading-row',
                          kind: 'stack',
                          direction: 'horizontal',
                          align: 'center',
                          wrap: true,
                          gap: 'sm',
                          children: [
                            { id: 'detail-title', kind: 'heading', text: 'Alpha 核心平台重构', level: 1 },
                            { id: 'detail-status-badge', kind: 'badge', text: '进行中', tone: 'success', variant: 'soft', dot: true },
                            { id: 'detail-p0-badge', kind: 'badge', text: 'P0 · 平台主线', tone: 'accent', variant: 'outline' }
                          ]
                        }
                      ]
                    },
                    {
                      id: 'detail-header-actions',
                      kind: 'stack',
                      label: '标题旁操作区',
                      direction: 'horizontal',
                      align: 'center',
                      gap: 'xs',
                      children: [
                        { id: 'detail-history-btn', kind: 'button', text: '变更记录', variant: 'outline', size: 'md', icon: 'clock' }
                      ]
                    }
                  ]
                },
                {
                  id: 'detail-workspace-grid',
                  kind: 'grid',
                  label: '详情主副分栏',
                  columns: 'main-aside',
                  gap: 'md',
                  children: [
                    {
                      id: 'detail-primary-col',
                      kind: 'stack',
                      gap: 'md',
                      children: [
                        {
                          id: 'detail-status-card',
                          kind: 'card',
                          label: '项目状态卡片',
                          density: 'spacious',
                          padding: 'lg',
                          gap: 'md',
                          children: [
                            {
                              id: 'detail-status-head',
                              kind: 'stack',
                              direction: 'horizontal',
                              justify: 'between',
                              align: 'center',
                              wrap: true,
                              gap: 'xs',
                              children: [
                                { id: 'detail-status-title', kind: 'heading', text: '状态与交付进度', level: 2 },
                                { id: 'detail-health-pill', kind: 'badge', text: '按计划推进', tone: 'success', variant: 'soft', dot: true }
                              ]
                            },
                            {
                              id: 'detail-progress',
                              kind: 'progress',
                              label: '整体完成度',
                              value: 72,
                              valueLabel: '72% · 已完成 18 / 25 项',
                              tone: 'accent',
                              size: 'md'
                            },
                            {
                              id: 'detail-metrics-grid',
                              kind: 'grid',
                              columns: '3',
                              gap: 'sm',
                              children: [
                                { id: 'detail-m-left', kind: 'metric', label: '剩余关键任务', value: '7', delta: '-3 本周', deltaTone: 'success' },
                                { id: 'detail-m-due', kind: 'metric', label: '预计交付日期', value: '12月15日', caption: '距封板 19 天' },
                                { id: 'detail-m-burn', kind: 'metric', label: '本周推进幅度', value: '+14%', delta: '稳健', deltaTone: 'success' }
                              ]
                            },
                            { id: 'detail-status-div', kind: 'divider' },
                            {
                              id: 'detail-action-row',
                              kind: 'stack',
                              label: '卡片行动区',
                              direction: 'horizontal',
                              justify: 'between',
                              align: 'center',
                              wrap: true,
                              gap: 'sm',
                              children: [
                                { id: 'detail-action-hint', kind: 'text', text: '当前进入网关灰度阶段，可更新项目排期与状态配置。', size: 'sm', tone: 'muted' },
                                { id: 'detail-edit', kind: 'button', text: '编辑项目', variant: 'primary', size: 'md', icon: 'edit', targetScreenId: 'screen-edit' }
                              ]
                            }
                          ]
                        },
                        {
                          id: 'detail-milestones-card',
                          kind: 'card',
                          label: '里程碑清单卡片',
                          density: 'comfortable',
                          children: [
                            { id: 'detail-ms-title', kind: 'heading', text: '关键里程碑与交付物', level: 2 },
                            { id: 'detail-ms-div-1', kind: 'divider' },
                            {
                              id: 'detail-ms-1',
                              kind: 'stack',
                              direction: 'horizontal',
                              justify: 'between',
                              align: 'center',
                              wrap: true,
                              gap: 'xs',
                              children: [
                                {
                                  id: 'detail-ms-1-copy',
                                  kind: 'stack',
                                  gap: 'xs',
                                  children: [
                                    { id: 'detail-ms-1-t', kind: 'text', text: 'M1 · 租户隔离鉴权协议定稿', size: 'sm', weight: 'semibold' },
                                    { id: 'detail-ms-1-s', kind: 'text', text: '安全评审已签核，兼容存量令牌校验。', size: 'xs', tone: 'muted' }
                                  ]
                                },
                                { id: 'detail-ms-1-b', kind: 'badge', text: '已完成', tone: 'success', variant: 'soft', dot: true }
                              ]
                            },
                            { id: 'detail-ms-div-2', kind: 'divider' },
                            {
                              id: 'detail-ms-2',
                              kind: 'stack',
                              direction: 'horizontal',
                              justify: 'between',
                              align: 'center',
                              wrap: true,
                              gap: 'xs',
                              children: [
                                {
                                  id: 'detail-ms-2-copy',
                                  kind: 'stack',
                                  gap: 'xs',
                                  children: [
                                    { id: 'detail-ms-2-t', kind: 'text', text: 'M2 · 12 个核心接口双轨灰度', size: 'sm', weight: 'semibold' },
                                    { id: 'detail-ms-2-s', kind: 'text', text: '已完成 9 个接口切流，剩余 3 个核心写入接口联调中。', size: 'xs', tone: 'muted' }
                                  ]
                                },
                                { id: 'detail-ms-2-b', kind: 'badge', text: '进行中 · 75%', tone: 'accent', variant: 'soft', dot: true }
                              ]
                            },
                            { id: 'detail-ms-div-3', kind: 'divider' },
                            {
                              id: 'detail-ms-3',
                              kind: 'stack',
                              direction: 'horizontal',
                              justify: 'between',
                              align: 'center',
                              wrap: true,
                              gap: 'xs',
                              children: [
                                {
                                  id: 'detail-ms-3-copy',
                                  kind: 'stack',
                                  gap: 'xs',
                                  children: [
                                    { id: 'detail-ms-3-t', kind: 'text', text: 'M3 · 旧版鉴权路径下线与压测', size: 'sm', weight: 'semibold' },
                                    { id: 'detail-ms-3-s', kind: 'text', text: '计划 12 月 10 日启动全链路回归演练。', size: 'xs', tone: 'muted' }
                                  ]
                                },
                                { id: 'detail-ms-3-b', kind: 'badge', text: '待启动', tone: 'neutral', variant: 'soft' }
                              ]
                            }
                          ]
                        }
                      ]
                    },
                    {
                      id: 'detail-aside-col',
                      kind: 'stack',
                      gap: 'md',
                      children: [
                        {
                          id: 'detail-meta-card',
                          kind: 'card',
                          label: '项目属性面板',
                          density: 'comfortable',
                          children: [
                            { id: 'detail-meta-title', kind: 'heading', text: '项目信息', level: 3 },
                            { id: 'detail-meta-owner', kind: 'avatar', initials: '林', label: '林知微（负责人）', tone: 'accent', size: 'md' },
                            { id: 'detail-meta-div', kind: 'divider' },
                            { id: 'detail-kv-team', kind: 'kv', label: '所属团队', value: '平台架构组' },
                            { id: 'detail-kv-cycle', kind: 'kv', label: '目标周期', value: '2026 Q4' },
                            { id: 'detail-kv-risk', kind: 'kv', label: '风险等级', value: '低风险', badgeTone: 'success' },
                            { id: 'detail-kv-review', kind: 'kv', label: '下次评审', value: '周五 15:00' }
                          ]
                        },
                        {
                          id: 'detail-notes-card',
                          kind: 'card',
                          label: '评审备注卡片',
                          density: 'compact',
                          surface: 'muted',
                          border: 'subtle',
                          shadow: 'none',
                          children: [
                            { id: 'detail-notes-h', kind: 'heading', text: '设计评审备注', level: 4, tone: 'muted' },
                            { id: 'detail-notes-p', kind: 'text', text: '确认关键操作路径清晰，详情页指标与里程碑层级分明，不堆砌无关统计图。', size: 'xs', tone: 'muted' }
                          ]
                        }
                      ]
                    }
                  ]
                }
              ]
            }
          ]
        }
      },
      {
        id: 'screen-edit',
        name: '编辑项目',
        root: {
          id: 'edit-shell',
          kind: 'grid',
          label: '编辑项目工作区',
          columns: 'sidebar-main',
          children: [
            projectSidebar('edit', 'edit'),
            {
              id: 'edit-main',
              kind: 'stack',
              label: '编辑项目主区',
              padding: 'lg',
              gap: 'md',
              children: [
                {
                  id: 'edit-header',
                  kind: 'stack',
                  direction: 'horizontal',
                  justify: 'between',
                  align: 'center',
                  wrap: true,
                  gap: 'sm',
                  children: [
                    {
                      id: 'edit-header-left',
                      kind: 'stack',
                      gap: 'xs',
                      children: [
                        { id: 'edit-back', kind: 'button', text: '返回详情', variant: 'ghost', size: 'sm', icon: 'arrow-left', targetScreenId: 'screen-detail' },
                        { id: 'edit-title', kind: 'heading', text: '编辑项目 · Alpha 核心平台重构', level: 1 },
                        { id: 'edit-subtitle', kind: 'text', text: '调整项目基础资料、状态标签与交付排期（仅用于设计评审与导航演示）', size: 'sm', tone: 'muted' }
                      ]
                    },
                    { id: 'edit-draft-badge', kind: 'badge', text: '表单视觉稿', tone: 'info', variant: 'soft', dot: true }
                  ]
                },
                {
                  id: 'edit-grid',
                  kind: 'grid',
                  columns: 'main-aside',
                  gap: 'md',
                  children: [
                    {
                      id: 'edit-form-col',
                      kind: 'stack',
                      gap: 'md',
                      children: [
                        {
                          id: 'edit-group-basic',
                          kind: 'card',
                          label: '基础信息分组表单',
                          density: 'comfortable',
                          children: [
                            { id: 'edit-g1-h', kind: 'heading', text: '基础信息', level: 2 },
                            { id: 'edit-g1-s', kind: 'text', text: '用于列表卡片与详情顶栏展示的核心标识信息。', size: 'xs', tone: 'muted' },
                            { id: 'edit-f-name', kind: 'field', label: '项目名称', fieldType: 'text', value: 'Alpha 核心平台重构', required: true, helper: '建议控制在 20 字以内，便于列表与面包屑完整展示' },
                            { id: 'edit-f-desc', kind: 'field', label: '项目目标与交付范围', fieldType: 'textarea', value: '统一网关鉴权与多租户权限边界，覆盖 12 个核心服务接口，目标 12 月中旬完成灰度切换。', required: true },
                            {
                              id: 'edit-g1-row',
                              kind: 'grid',
                              columns: '2',
                              gap: 'sm',
                              children: [
                                { id: 'edit-f-status', kind: 'field', label: '当前状态', fieldType: 'select', value: '进行中', required: true, options: ['进行中', '评审中', '风险预警', '已归档'] },
                                { id: 'edit-f-priority', kind: 'field', label: '优先级', fieldType: 'select', value: 'P0 · 平台主线', options: ['P0 · 平台主线', 'P1 · 重点交付', 'P2 · 常规优化'] }
                              ]
                            }
                          ]
                        },
                        {
                          id: 'edit-group-schedule',
                          kind: 'card',
                          label: '排期与责任人分组表单',
                          density: 'comfortable',
                          children: [
                            { id: 'edit-g2-h', kind: 'heading', text: '排期与负责人', level: 2 },
                            {
                              id: 'edit-g2-row',
                              kind: 'grid',
                              columns: '2',
                              gap: 'sm',
                              children: [
                                { id: 'edit-f-owner', kind: 'field', label: '项目负责人', fieldType: 'select', value: '林知微 · 平台架构', required: true },
                                { id: 'edit-f-due', kind: 'field', label: '目标交付日期', fieldType: 'date', value: '2026-12-15', required: true }
                              ]
                            },
                            { id: 'edit-f-alert', kind: 'field', label: '启用里程碑延期自动标记', fieldType: 'toggle', checked: true, helper: '当核心任务晚于计划 2 天时，在列表卡片显示预警标签' }
                          ]
                        },
                        {
                          id: 'edit-footer-card',
                          kind: 'card',
                          label: '表单操作栏',
                          density: 'compact',
                          direction: 'horizontal',
                          justify: 'between',
                          align: 'center',
                          surface: 'muted',
                          border: 'default',
                          shadow: 'none',
                          children: [
                            { id: 'edit-footer-note', kind: 'text', text: '点击主操作将跳回详情页演示流程，不执行真实写入。', size: 'xs', tone: 'muted' },
                            {
                              id: 'edit-footer-actions',
                              kind: 'stack',
                              direction: 'horizontal',
                              gap: 'xs',
                              children: [
                                { id: 'edit-to-list', kind: 'button', text: '返回列表', variant: 'ghost', size: 'md', targetScreenId: 'screen-list' },
                                { id: 'edit-cancel', kind: 'button', text: '取消', variant: 'outline', size: 'md', targetScreenId: 'screen-detail' },
                                { id: 'edit-save', kind: 'button', text: '保存修改', variant: 'primary', size: 'md', icon: 'check', targetScreenId: 'screen-detail' }
                              ]
                            }
                          ]
                        }
                      ]
                    },
                    {
                      id: 'edit-aside-col',
                      kind: 'stack',
                      gap: 'md',
                      children: [
                        {
                          id: 'edit-preview-card',
                          kind: 'card',
                          label: '状态映射预览卡',
                          density: 'comfortable',
                          children: [
                            { id: 'edit-side-h', kind: 'heading', text: '保存后影响范围', level: 3 },
                            { id: 'edit-side-div', kind: 'divider' },
                            { id: 'edit-kv-1', kind: 'kv', label: '列表卡片标签', value: '进行中', badgeTone: 'success' },
                            { id: 'edit-kv-2', kind: 'kv', label: '详情页顶栏', value: 'Alpha 核心平台重构' },
                            { id: 'edit-kv-3', kind: 'kv', label: '预计交付', value: '2026-12-15' },
                            { id: 'edit-side-note', kind: 'text', text: '分组表单保持清晰的标签对齐、字段说明与主/次按钮区分。', size: 'xs', tone: 'muted' }
                          ]
                        }
                      ]
                    }
                  ]
                }
              ]
            }
          ]
        }
      }
    ]
  }
}

/**
 * Round 2 localized visual iteration operations for:
 * "把详情页的状态卡片调得更紧凑，把主要操作移到标题旁"
 */
export function syntheticDetailCompactPatch(): {
  targetScreenId: string
  summary: string
  operations: CandidatePatchOperation[]
} {
  return {
    targetScreenId: 'screen-detail',
    summary: '将详情页状态卡片调为紧凑密度，并把主要操作「编辑项目」移至标题旁',
    operations: [
      {
        op: 'update',
        targetId: 'detail-status-card',
        props: {
          density: 'compact',
          padding: 'sm',
          gap: 'xs'
        }
      },
      {
        op: 'move',
        targetId: 'detail-edit',
        parentId: 'detail-header-actions',
        index: 0
      },
      {
        op: 'remove',
        targetId: 'detail-status-div'
      },
      {
        op: 'remove',
        targetId: 'detail-action-row'
      }
    ]
  }
}

/**
 * Second completely distinct synthetic v2 design (Dark Obsidian + Warm Amber + Sharp Corners + Editorial Heading)
 * used strictly to prove that the renderer is data-driven by in-document tokens and composable primitives,
 * NOT hardcoded to project management or a single light theme.
 */
export function syntheticReleaseReviewV2(): DesignDocumentV2 {
  return {
    schemaVersion: SCHEMA_VERSION_V2,
    documentId: 'hf-release-readiness',
    name: '发布准入评审台（数据驱动对照稿）',
    entryScreenId: 'screen-release',
    tokens: {
      colors: {
        canvas: '#0B1120',
        surface: '#111A2E',
        surfaceMuted: '#17223B',
        text: '#F8FAFC',
        textMuted: '#94A3B8',
        textSubtle: '#64748B',
        border: '#26344F',
        borderSubtle: '#1E293B',
        accent: '#F59E0B',
        onAccent: '#0B1120',
        accentSoft: '#2B2214',
        success: '#34D399',
        warning: '#FBBF24',
        danger: '#F87171',
        info: '#60A5FA'
      },
      typography: {
        fontFamily: 'editorial',
        scale: 'relaxed',
        baseSize: 15,
        headingWeight: 700,
        headingTracking: 'normal'
      },
      spacing: {
        unit: 6,
        xs: 8,
        sm: 14,
        md: 20,
        lg: 28,
        xl: 36
      },
      radius: {
        sm: 2,
        md: 4,
        lg: 6
      },
      borders: {
        width: 2,
        style: 'solid'
      },
      elevation: 'layered',
      artboardWidth: 960
    },
    screens: [
      {
        id: 'screen-release',
        name: '发布准入总览',
        root: {
          id: 'rel-root',
          kind: 'stack',
          padding: 'lg',
          gap: 'md',
          children: [
            {
              id: 'rel-head',
              kind: 'stack',
              direction: 'horizontal',
              justify: 'between',
              align: 'center',
              wrap: true,
              gap: 'sm',
              children: [
                {
                  id: 'rel-title-wrap',
                  kind: 'stack',
                  gap: 'xs',
                  children: [
                    { id: 'rel-tag', kind: 'badge', text: 'PRODUCTION GATE · v4.18', tone: 'accent', variant: 'outline', dot: true },
                    { id: 'rel-title', kind: 'heading', text: '边缘集群 4.18 发布准入检查', level: 1 }
                  ]
                },
                {
                  id: 'rel-actions',
                  kind: 'stack',
                  direction: 'horizontal',
                  gap: 'xs',
                  children: [
                    { id: 'rel-rollback', kind: 'button', text: '回滚预案', variant: 'outline', size: 'md', icon: 'shield' },
                    { id: 'rel-approve', kind: 'button', text: '进入签核清单', variant: 'primary', size: 'md', icon: 'arrow-right', targetScreenId: 'screen-signoff' }
                  ]
                }
              ]
            },
            {
              id: 'rel-kpis',
              kind: 'grid',
              columns: '3',
              gap: 'md',
              children: [
                {
                  id: 'rel-k1',
                  kind: 'card',
                  density: 'comfortable',
                  children: [
                    { id: 'rel-m1', kind: 'metric', label: '金丝雀错误率', value: '0.02%', delta: '低于 0.1% 阈值', deltaTone: 'success' }
                  ]
                },
                {
                  id: 'rel-k2',
                  kind: 'card',
                  density: 'comfortable',
                  children: [
                    { id: 'rel-m2', kind: 'metric', label: 'P99 响应延迟', value: '41ms', delta: '-6ms', deltaTone: 'success' }
                  ]
                },
                {
                  id: 'rel-k3',
                  kind: 'card',
                  density: 'comfortable',
                  children: [
                    { id: 'rel-m3', kind: 'metric', label: '待签核门禁', value: '2 / 5', delta: '安全审计待确认', deltaTone: 'warning' }
                  ]
                }
              ]
            },
            {
              id: 'rel-gate-card',
              kind: 'card',
              density: 'comfortable',
              children: [
                { id: 'rel-gate-h', kind: 'heading', text: '灰度放量进度', level: 2 },
                { id: 'rel-gate-p', kind: 'progress', label: '区域集群覆盖', value: 60, valueLabel: '60% · 3 / 5 区域', tone: 'warning', size: 'md' },
                { id: 'rel-gate-kv1', kind: 'kv', label: '值班发布经理', value: '沈墨 · SRE' },
                { id: 'rel-gate-kv2', kind: 'kv', label: '变更窗口', value: '2026-11-26 22:00 CST', badgeTone: 'accent' }
              ]
            }
          ]
        }
      },
      {
        id: 'screen-signoff',
        name: '发布签核清单',
        root: {
          id: 'sign-root',
          kind: 'stack',
          padding: 'lg',
          gap: 'md',
          children: [
            {
              id: 'sign-head',
              kind: 'stack',
              direction: 'horizontal',
              justify: 'between',
              align: 'center',
              children: [
                { id: 'sign-title', kind: 'heading', text: '发布签核清单', level: 1 },
                { id: 'sign-back', kind: 'button', text: '返回准入总览', variant: 'outline', size: 'md', icon: 'arrow-left', targetScreenId: 'screen-release' }
              ]
            },
            {
              id: 'sign-card',
              kind: 'card',
              density: 'comfortable',
              children: [
                { id: 'sign-f1', kind: 'field', label: '回滚镜像版本', fieldType: 'text', value: 'edge-gateway:4.17.9-lts', required: true },
                { id: 'sign-f2', kind: 'field', label: '开启自动熔断保护', fieldType: 'toggle', checked: true, helper: '5xx 超过 0.5% 时自动暂停放量' }
              ]
            }
          ]
        }
      }
    ]
  }
}
