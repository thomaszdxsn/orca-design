import { assert, test } from 'orca/testing'
import { createSavedVersionCompare } from './compare-ui'
import { parseDesignDocument, serializeDesignDocument, type DesignDocument } from './document'
import { threeScreenDocument } from './fixture'

function clone(document: DesignDocument): DesignDocument {
  return parseDesignDocument(serializeDesignDocument(document))
}

function file(name: string, document: DesignDocument | string, delay?: Promise<void>) {
  const payload = typeof document === 'string' ? document : serializeDesignDocument(document)
  const bytes = new TextEncoder().encode(payload)
  return {
    name,
    async arrayBuffer() {
      if (delay) await delay
      return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength)
    }
  }
}

test('stale reads cannot replace a later pair; cancel keeps it; failed replace and clear drop the report', async () => {
  const session = createSavedVersionCompare()
  const baseline = threeScreenDocument()
  const changed = clone(baseline)
  changed.screens[0].elements[2].text = '查看 Alpha'
  let releaseSlow: () => void = () => {}
  const slow = new Promise<void>((resolve) => {
    releaseSlow = resolve
  })
  const first = session.select('baseline', file('slow.odesign', baseline, slow))
  await session.select('baseline', file('base.odesign', baseline))
  await session.select('compare', file('next.odesign', changed))
  releaseSlow()
  await first
  const ready = session.getState()
  assert.equal(ready.baselineName, 'base.odesign')
  assert.equal(ready.compareName, 'next.odesign')
  assert.equal(ready.report?.identical, false)
  assert.equal(ready.report?.changes[0]?.subject, '元素 list-open-alpha 文案')
  session.cancel()
  assert.deepEqual(session.getState(), ready)
  await session.select('compare', file('notes.txt', changed))
  const failed = session.getState()
  assert.equal(failed.report, null)
  assert.match(failed.status, /无法载入对比稿/)
  assert.equal(failed.compareName, 'next.odesign')
  await session.select('compare', file('bad.odesign', '{'))
  assert.equal(session.getState().report, null)
  assert.match(session.getState().status, /无法载入对比稿/)
  let releaseLate: () => void = () => {}
  const late = new Promise<void>((resolve) => {
    releaseLate = resolve
  })
  const inflight = session.select('baseline', file('late.odesign', baseline, late))
  session.clear()
  releaseLate()
  await inflight
  assert.deepEqual(session.getState(), {
    baselineName: '',
    compareName: '',
    status: '已清除比较。尚未选择两份已保存的设计稿。',
    report: null
  })

  // Valid-container PNG with corrupt IDAT pixel stream is rejected by SavedVersionCompare
  const { buildCorruptIdatPng } = await import('../scripts/synthetic-png')
  const { encodeBytesToBase64 } = await import('./png')
  const badImgDoc = JSON.stringify({
    schemaVersion: 2,
    documentId: 'compare-corrupt-png',
    name: '损坏截图对比测试',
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
              id: 'bad-shot',
              kind: 'image',
              alt: '损坏像素流截图',
              width: 32,
              height: 24,
              pngBase64: encodeBytesToBase64(buildCorruptIdatPng(32, 24))
            }
          ]
        }
      }
    ]
  })
  await session.select('baseline', file('corrupt-idat.odesign', badImgDoc))
  assert.match(session.getState().status, /无法载入基准稿/)
  assert.equal(session.getState().baselineName, '')
})
