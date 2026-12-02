import type { DesignDocumentV1 } from './document'
import { SCHEMA_VERSION } from './document'

/** Synthetic list → detail v1 prototype used by tests, preview, and the retained two-screen fixture. Not the new-file template. */
export function twoScreenDocument(): DesignDocumentV1 {
  return {
    schemaVersion: SCHEMA_VERSION,
    documentId: 'proto-projects',
    name: 'Projects',
    entryScreenId: 'screen-list',
    screens: [
      {
        id: 'screen-list',
        name: '项目列表',
        elements: [
          { id: 'list-title', kind: 'heading', text: '项目列表' },
          { id: 'list-subtitle', kind: 'text', text: '选择一个项目查看详情' },
          { id: 'list-open-alpha', kind: 'button', text: '打开 Alpha', targetScreenId: 'screen-detail' }
        ]
      },
      {
        id: 'screen-detail',
        name: '项目详情',
        elements: [
          { id: 'detail-title', kind: 'heading', text: '项目 Alpha' },
          { id: 'detail-body', kind: 'text', text: 'Alpha 是合成样例项目。' },
          { id: 'detail-back', kind: 'button', text: '返回列表', targetScreenId: 'screen-list' }
        ]
      }
    ]
  }
}

/** Synthetic list → detail → edit prototype. Not a real agent transcript. */
export function threeScreenDocument(): DesignDocumentV1 {
  return {
    schemaVersion: SCHEMA_VERSION,
    documentId: 'proto-projects-edit',
    name: 'Projects',
    entryScreenId: 'screen-list',
    screens: [
      {
        id: 'screen-list',
        name: '项目列表',
        elements: [
          { id: 'list-title', kind: 'heading', text: '项目列表' },
          { id: 'list-subtitle', kind: 'text', text: '选择一个项目查看详情' },
          { id: 'list-open-alpha', kind: 'button', text: '打开 Alpha', targetScreenId: 'screen-detail' }
        ]
      },
      {
        id: 'screen-detail',
        name: '项目详情',
        elements: [
          { id: 'detail-title', kind: 'heading', text: '项目 Alpha' },
          { id: 'detail-body', kind: 'text', text: 'Alpha 是合成样例项目。' },
          { id: 'detail-edit', kind: 'button', text: '编辑项目', targetScreenId: 'screen-edit' },
          { id: 'detail-back', kind: 'button', text: '返回列表', targetScreenId: 'screen-list' }
        ]
      },
      {
        id: 'screen-edit',
        name: '编辑项目',
        elements: [
          { id: 'edit-title', kind: 'heading', text: '编辑 Alpha' },
          { id: 'edit-body', kind: 'text', text: '修改项目名称后返回详情。' },
          { id: 'edit-back', kind: 'button', text: '返回详情', targetScreenId: 'screen-detail' }
        ]
      }
    ]
  }
}
