import { assert, test } from 'orca/testing'
import { buildGenerationRequest, SAMPLE_FLOW } from './brief'
import { SCHEMA_VERSION, serializeDesignDocument } from './document'
import { threeScreenDocument } from './fixture'

test('generation request carries the live contract, briefing, and synthetic sample flow', () => {
  const briefing = '做一个可点击的项目管理原型'
  const request = buildGenerationRequest(briefing)
  assert.match(request, /做一个可点击的项目管理原型/)
  assert.match(request, new RegExp(`schemaVersion ${SCHEMA_VERSION}`))
  assert.match(request, /只返回一份合法的 \.odesign 文档 JSON/)
  assert.match(request, /不要要求运行任何代码/)
  assert.match(request, /稳定 ID/)
  assert.match(request, /悬空跳转/)
  assert.match(request, new RegExp(SAMPLE_FLOW))
  assert.match(request, /不是真实 agent 输出/)
  const sample = serializeDesignDocument(threeScreenDocument())
  assert.equal(request.includes(sample.trimEnd()), true)
  assert.equal(sample.includes('"id": "screen-edit"'), true)
})

test('empty briefing is not silently filled with a fake prompt', () => {
  const request = buildGenerationRequest('   ')
  assert.equal(request.includes('做一个可点击的项目管理原型'), false)
  const briefBlock = request.split('## 设计简报')[1]?.split('## 当前受支持')[0]?.trim()
  assert.equal(briefBlock, '')
})
