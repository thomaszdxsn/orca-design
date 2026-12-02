import { assert, test } from 'orca/testing'
import { serializeDesignDocument } from './document'
import { sampleDesignSystem, serializeDesignSystem } from './design-system'
import { buildDesignExport, sha256Hex } from './export'
import { threeScreenDocument, twoScreenDocument } from './fixture'
import { designSystemOverrideCss, renderDesignTokenCss } from './render'

test('export without a design system keeps the v1 handoff shape', async () => {
  const bytes = new TextEncoder().encode(serializeDesignDocument(twoScreenDocument()))
  const { html, handoff } = await buildDesignExport(bytes)
  const payload = JSON.parse(handoff) as {
    handoffVersion: number
    source: { sha256: string }
    document: unknown
    notProvided: string[]
    designTokens?: unknown
    designSystem?: unknown
    componentMapping?: unknown
    handoffNotes?: unknown
    requirements?: unknown
    interactionStates?: unknown
  }
  assert.equal(payload.handoffVersion, 1)
  assert.equal(payload.source.sha256, await sha256Hex(bytes))
  assert.deepEqual(payload.document, twoScreenDocument())
  assert.deepEqual(payload.notProvided, ['designTokens', 'interactionStates', 'requirements'])
  assert.equal('designTokens' in payload, false)
  assert.equal('designSystem' in payload, false)
  assert.equal('componentMapping' in payload, false)
  assert.equal('handoffNotes' in payload, false)
  assert.equal('requirements' in payload, false)
  assert.equal('interactionStates' in payload, false)
  assert.match(html, new RegExp(`odesign-source-sha256" content="${payload.source.sha256}"`))
  assert.equal(html.includes('odesign-system-sha256'), false)
  assert.equal(html.includes('--odesign-surface:'), false)
})

test('export with a design system binds tokens and a separate source digest', async () => {
  const documentBytes = new TextEncoder().encode(serializeDesignDocument(threeScreenDocument()))
  const systemBytes = new TextEncoder().encode(serializeDesignSystem(sampleDesignSystem()))
  const { html, handoff } = await buildDesignExport(documentBytes, systemBytes)
  const payload = JSON.parse(handoff) as {
    source: { sha256: string }
    designTokens: { colors: Record<string, string> }
    designSystem: { source: { sha256: string } }
    notProvided: string[]
  }
  assert.equal(payload.source.sha256, await sha256Hex(documentBytes))
  assert.equal(payload.designSystem.source.sha256, await sha256Hex(systemBytes))
  assert.notEqual(payload.source.sha256, payload.designSystem.source.sha256)
  assert.deepEqual(payload.designTokens.colors, sampleDesignSystem().colors)
  assert.deepEqual(payload.notProvided, ['interactionStates', 'requirements'])
  assert.match(html, new RegExp(`odesign-system-sha256" content="${payload.designSystem.source.sha256}"`))
  assert.equal(html.includes(designSystemOverrideCss(sampleDesignSystem().colors).trim()), true)
  assert.equal(html.includes(sampleDesignSystem().colors.primary), true)
})

test('the same design system colors apply to two different documents', async () => {
  const systemBytes = new TextEncoder().encode(serializeDesignSystem(sampleDesignSystem()))
  const first = await buildDesignExport(new TextEncoder().encode(serializeDesignDocument(twoScreenDocument())), systemBytes)
  const second = await buildDesignExport(new TextEncoder().encode(serializeDesignDocument(threeScreenDocument())), systemBytes)
  const firstHandoff = JSON.parse(first.handoff) as { designTokens: { colors: unknown }; document: { documentId: string } }
  const secondHandoff = JSON.parse(second.handoff) as { designTokens: { colors: unknown }; document: { documentId: string } }
  assert.deepEqual(firstHandoff.designTokens, secondHandoff.designTokens)
  assert.notEqual(firstHandoff.document.documentId, secondHandoff.document.documentId)
  assert.equal(first.html.includes('proto-projects-edit'), false)
  assert.equal(second.html.includes('screen-edit'), true)
})

test('invalid design system does not produce export artifacts', async () => {
  const documentBytes = new TextEncoder().encode(serializeDesignDocument(twoScreenDocument()))
  await assert.rejects(
    () => buildDesignExport(documentBytes, new TextEncoder().encode('{"schemaVersion":1,"colors":{}}')),
    /required/
  )
})

const encode = (text: string) => new TextEncoder().encode(text)
const savedThreeScreenSha256 = '488094c9fba6daa3037b6a265319ae32a03217b25dbf51d49dd1ff7727e2deb1'
const documentId = 'proto-projects-edit'
const detail = { screenId: 'screen-detail', requirements: ['返回时恢复筛选：保留 “Alpha” <文本>。'] }
const notesRoot = { schemaVersion: 1, documentId, sha256: savedThreeScreenSha256 }

test('export includes only explicit categories; attachment bytes never affect HTML or source identity', async () => {
  const saved = encode(serializeDesignDocument(threeScreenDocument()))
  const baseline = await buildDesignExport(saved)
  const states = { screenId: 'screen-detail', interactionStates: ['读取失败：留在详情，可以重试。'] }
  for (const [category, missing, expected, entry] of [
    ['requirements', 'interactionStates', detail.requirements[0], detail],
    ['interactionStates', 'requirements', states.interactionStates[0], states]
  ] as const) {
    const notes = encode(` \n${JSON.stringify({ ...notesRoot, screens: [entry] })}\n`)
    const { html, handoff } = await buildDesignExport(saved, undefined, undefined, notes)
    const result = JSON.parse(handoff)
    assert.equal(html, baseline.html)
    assert.equal(result.source.sha256, savedThreeScreenSha256)
    assert.equal(result.handoffNotes.source.sha256, await sha256Hex(notes))
    assert.deepEqual(result[category], [{ screenId: 'screen-detail', text: expected }])
    assert.equal(Object.hasOwn(result, missing), false)
    assert.deepEqual(result.notProvided, ['designTokens', missing])
  }
})

test('export refuses invalid, ambiguous or misbound declarations, including byte-only changes', async () => {
  const saved = serializeDesignDocument(threeScreenDocument())
  const valid = JSON.stringify({ ...notesRoot, screens: [detail] })
  const withScreens = (screens: unknown) => JSON.stringify({ ...notesRoot, screens })
  const invalid: readonly [string, RegExp][] = [
    ['\uFEFF' + valid, /UTF-8 JSON/],
    [valid.replace('"schemaVersion":1', '"schemaVersion":2'), /schemaVersion/],
    [valid.replace(documentId, 'proto-projects'), /documentId/],
    [valid.replace('"screenId":', '"screen\\u0049d":"screen-edit","screenId":'), /重复字段/],
    [valid.replace('"schemaVersion":1', '"schemaVersion":2,"schemaVersion":1'), /重复字段/],
    [withScreens([{ ...detail, screenId: 'detail-title' }]), /画板不存在/],
    [withScreens([detail, detail]), /重复画板/],
    [withScreens([{ ...detail, requirements: ['A', ' A '] }]), /重复条目/],
    [withScreens([{ screenId: detail.screenId }]), /必须提供/],
    [withScreens([{ ...detail, interactionStates: [] }]), /非空数组/],
    [withScreens([{ ...detail, requirements: null }]), /非空数组/],
    [withScreens([{ ...detail, requirements: [' \n'] }]), /纯文本/],
    [withScreens([{ ...detail, interactionStates: [{ action: 'retry' }] }]), /纯文本/],
    [withScreens([{ ...detail, interactionStates: ['x'.repeat(2001)] }]), /2000/],
    [withScreens([{ ...detail, elementId: 'detail-title' }]), /未知字段/],
    [withScreens([]), /非空数组/],
    [valid + ' '.repeat(65536), /64 KiB/]
  ]
  for (const [notes, message] of invalid) {
    await assert.rejects(() => buildDesignExport(encode(saved), undefined, undefined, encode(notes)), message)
  }
  await assert.rejects(() => buildDesignExport(encode(` ${saved}`), undefined, undefined, encode(valid)), /原始字节摘要不同/)
})

test('export preserves two-column layout in both review HTML and handoff JSON', async () => {
  const doc = threeScreenDocument()
  doc.screens[1] = {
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
  const bytes = encode(serializeDesignDocument(doc))
  const { html, handoff } = await buildDesignExport(bytes)
  const payload = JSON.parse(handoff) as {
    handoffVersion: number
    source: { sha256: string }
    document: { screens: { id: string; layout?: string; elements: { id: string; column?: string }[] }[] }
  }
  assert.equal(payload.handoffVersion, 1)
  assert.equal(payload.source.sha256, await sha256Hex(bytes))
  assert.equal(payload.document.screens[0].layout, undefined)
  assert.equal(payload.document.screens[1].layout, 'two-column')
  assert.equal(payload.document.screens[1].elements[0].column, 'left')
  assert.equal(payload.document.screens[1].elements[2].column, 'right')
  assert.match(html, /artboard--two-column/)
  assert.match(html, /data-layout="two-column"/)
  assert.match(html, /data-column="left"/)
  assert.match(html, /data-column="right"/)
})

test('export reuses the exact v2 pure renderer and design token CSS in review HTML and preserves tokens in handoff JSON', async () => {
  const { syntheticProjectWorkspaceV2 } = await import('../scripts/synthetic-high-fidelity')
  const doc = syntheticProjectWorkspaceV2()
  const bytes = encode(serializeDesignDocument(doc))
  const { html, handoff } = await buildDesignExport(bytes)
  const payload = JSON.parse(handoff) as {
    handoffVersion: number
    source: { sha256: string }
    document: { schemaVersion: number; tokens: { colors: { accent: string } } }
    designTokens: { tokens: unknown; source: { kind: string }; colors?: unknown }
    designSystem?: unknown
    notProvided: string[]
  }
  assert.equal(payload.handoffVersion, 1)
  assert.equal(payload.source.sha256, await sha256Hex(bytes))
  assert.equal(payload.document.schemaVersion, 2)
  assert.equal(payload.document.tokens.colors.accent, '#2563EB')
  assert.deepEqual(payload.designTokens.tokens, doc.tokens)
  assert.deepEqual(payload.designTokens.source, { kind: 'document' })
  assert.equal('colors' in payload.designTokens, false)
  assert.equal('designSystem' in payload, false)
  assert.deepEqual(payload.notProvided, ['interactionStates', 'requirements'])
  assert.match(html, /artboard--v2/)
  assert.match(html, /--od-canvas: #F6F7F9/)
  assert.equal(html.includes(renderDesignTokenCss(doc).trim()), true)
  assert.equal(html.includes('--odesign-primary:'), false)
  assert.match(html, /href="#screen-detail"/)
  assert.match(html, /href="#screen-edit"/)
  assert.match(html, /Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'"/)
  assert.match(html, /\.od-card\[data-direction="horizontal"\]\[data-density="compact"\] > \.od-text/)
  assert.match(html, /flex: 1 1 0%/)
  assert.match(html, /\.od-card\[data-direction="horizontal"\] \{\s*flex-wrap: wrap;/)
})

test('v2 document tokens and an external 4-color overlay are both delivered, matching review HTML', async () => {
  const { syntheticProjectWorkspaceV2 } = await import('../scripts/synthetic-high-fidelity')
  const doc = syntheticProjectWorkspaceV2()
  const overlay = {
    schemaVersion: 1 as const,
    colors: {
      surface: '#111111',
      onSurface: '#EEEEEE',
      primary: '#AA5500',
      onPrimary: '#00FF00'
    }
  }
  const documentBytes = encode(serializeDesignDocument(doc))
  const systemBytes = encode(serializeDesignSystem(overlay))
  const { html, handoff } = await buildDesignExport(documentBytes, systemBytes)
  const payload = JSON.parse(handoff) as {
    source: { sha256: string }
    designTokens: {
      tokens: { colors: { accent: string; canvas: string } }
      colors: { primary: string; surface: string }
      source: { kind: string }
    }
    designSystem: { source: { sha256: string } }
    notProvided: string[]
  }
  assert.equal(payload.source.sha256, await sha256Hex(documentBytes))
  assert.equal(payload.designSystem.source.sha256, await sha256Hex(systemBytes))
  assert.notEqual(payload.source.sha256, payload.designSystem.source.sha256)
  assert.deepEqual(payload.designTokens.tokens, doc.tokens)
  assert.equal(payload.designTokens.tokens.colors.accent, '#2563EB')
  assert.equal(payload.designTokens.tokens.colors.canvas, '#F6F7F9')
  assert.deepEqual(payload.designTokens.colors, overlay.colors)
  assert.equal(payload.designTokens.colors.primary, '#AA5500')
  assert.deepEqual(payload.designTokens.source, { kind: 'document' })
  assert.deepEqual(payload.notProvided, ['interactionStates', 'requirements'])
  assert.equal(html.includes(renderDesignTokenCss(doc).trim()), true)
  assert.equal(html.includes(designSystemOverrideCss(overlay.colors).trim()), true)
  assert.match(html, /--od-canvas: #F6F7F9/)
  assert.match(html, /--odesign-primary: #AA5500/)
  assert.match(html, new RegExp(`odesign-system-sha256" content="${payload.designSystem.source.sha256}"`))
})

test('review HTML adds hash nav and escaped titles without changing handoff or fragments', async () => {
  const doc = twoScreenDocument()
  doc.name = 'Projects <script>alert(1)</script> & "x"'
  doc.screens[0].name = '</a><img src=x onerror=alert(1)>'
  const bytes = encode(serializeDesignDocument(doc))
  const { html, handoff } = await buildDesignExport(bytes)
  const payload = JSON.parse(handoff) as {
    source: { sha256: string }
    document: unknown
    notProvided: string[]
  }
  assert.equal(payload.source.sha256, await sha256Hex(bytes))
  assert.deepEqual(payload.document, doc)
  assert.deepEqual(payload.notProvided, ['designTokens', 'interactionStates', 'requirements'])
  assert.match(html, /<title>Projects &lt;script&gt;alert\(1\)&lt;\/script&gt; &amp; &quot;x&quot; — Offline Review<\/title>/)
  assert.match(html, /<h1 class="review-title">Projects &lt;script&gt;alert\(1\)&lt;\/script&gt; &amp; &quot;x&quot;<\/h1>/)
  assert.match(html, /<nav class="review-nav" aria-label="画板"><a href="#screen-list">&lt;\/a&gt;&lt;img src=x onerror=alert\(1\)&gt;<\/a><a href="#screen-detail">项目详情<\/a><\/nav>/)
  assert.match(html, /id="screen-list"/)
  assert.match(html, /id="screen-detail"/)
  assert.match(html, /class="artboard is-entry"/)
  assert.match(html, /\.artboard:not\(:target\):not\(\.is-entry\), \.stage:has\(> \.artboard:target\) > \.is-entry:not\(:target\)/)
  assert.match(html, /href="#screen-detail"/)
  assert.equal(/<nav class="review-nav"[^>]*>[\s\S]*?<\/nav>/.exec(html)?.[0].includes('aria-current') ?? true, false)
  assert.equal(/<script[\s>/]/i.test(html), false)
  assert.equal(html.includes('http://'), false)
  assert.equal(html.includes('https://'), false)
  const stageAt = html.indexOf('<main class="stage">')
  const chromeAt = html.indexOf('class="review-chrome"')
  assert.equal(chromeAt !== -1 && stageAt !== -1 && chromeAt < stageAt, true)
  assert.equal(html.slice(stageAt).includes('review-nav'), false)
})

test('v1 two-column review HTML keeps layout fragments and still exposes board nav', async () => {
  const doc = threeScreenDocument()
  doc.screens[1] = {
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
  const { html, handoff } = await buildDesignExport(encode(serializeDesignDocument(doc)))
  const payload = JSON.parse(handoff) as { document: { screens: { layout?: string }[] } }
  assert.equal(payload.document.screens[1].layout, 'two-column')
  assert.match(html, /<a href="#screen-list">项目列表<\/a>/)
  assert.match(html, /<a href="#screen-detail">项目详情<\/a>/)
  assert.match(html, /<a href="#screen-edit">编辑项目<\/a>/)
  assert.match(html, /artboard--two-column/)
  assert.match(html, /id="screen-detail"/)
})


test('export embeds real PNG in offline review HTML with data-only img-src CSP and summarizes verifiable PNG metadata in handoff JSON without base64 bloat', async () => {
  const { buildSyntheticPng } = await import('../scripts/synthetic-png')
  const { encodePngBase64 } = await import('./png')
  const { validateDesignDocument } = await import('./document')
  const pngBytes = buildSyntheticPng(44, 28, [63, 111, 106, 255])
  const { pngBase64, info } = encodePngBase64(pngBytes)
  const expectedPngSha = await sha256Hex(pngBytes)

  const doc = validateDesignDocument({
    schemaVersion: 2,
    documentId: 'export-img-test',
    name: '导出截图测试',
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
        name: '主画板',
        root: {
          id: 'main-root',
          kind: 'stack',
          children: [
            {
              id: 'shot-main',
              kind: 'image',
              alt: 'TodoMVC 实景截图',
              width: info.width,
              height: info.height,
              pngBase64
            }
          ]
        }
      }
    ]
  })
  const bytes = encode(serializeDesignDocument(doc))
  const { html, handoff } = await buildDesignExport(bytes)

  // Offline review HTML allows only inline data: images and embeds exact PNG
  assert.match(
    html,
    /Content-Security-Policy" content="default-src 'none'; img-src data:; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'"/
  )
  assert.equal(html.includes(`src="data:image/png;base64,${pngBase64}"`), true)
  assert.equal(html.includes('alt="TodoMVC 实景截图"'), true)
  assert.match(html, /<h1 class="review-title">导出截图测试<\/h1>/)
  assert.match(html, /<nav class="review-nav" aria-label="画板"><a href="#screen-main">主画板<\/a><\/nav>/)
  assert.equal(/<script[\s>/]/i.test(html), false)


  // Handoff JSON omits raw base64 bytes and includes verifiable SHA-256 + dimensions + alt
  assert.equal(handoff.includes(pngBase64), false)
  const payload = JSON.parse(handoff) as {
    source: { sha256: string }
    embeddedImages: {
      bytesIncluded: boolean
      sourceNote: string
      items: {
        screenId: string
        nodeId: string
        alt: string
        width: number
        height: number
        mimeType: string
        pngBytes: number
        pngSha256: string
        bytesIncluded: boolean
      }[]
    }
    document: { screens: { root: { children: Record<string, unknown>[] } }[] }
  }
  assert.equal(payload.source.sha256, await sha256Hex(bytes))
  assert.equal(payload.embeddedImages.bytesIncluded, false)
  assert.equal(payload.embeddedImages.items.length, 1)
  assert.deepEqual(payload.embeddedImages.items[0], {
    screenId: 'screen-main',
    nodeId: 'shot-main',
    alt: 'TodoMVC 实景截图',
    width: 44,
    height: 28,
    mimeType: 'image/png',
    pngBytes: pngBytes.byteLength,
    pngSha256: expectedPngSha,
    bytesIncluded: false
  })
  const redactedNode = payload.document.screens[0].root.children[0]
  assert.equal('pngBase64' in redactedNode, false)
  assert.equal(redactedNode.pngSha256, expectedPngSha)
  assert.equal(redactedNode.bytesIncluded, false)

  // Export rejects valid-container PNG whose IDAT pixel stream is corrupted
  const { buildCorruptIdatPng } = await import('../scripts/synthetic-png')
  const { encodeBytesToBase64 } = await import('./png')
  const corruptRaw = JSON.parse(serializeDesignDocument(doc))
  corruptRaw.screens[0].root.children[0].width = 32
  corruptRaw.screens[0].root.children[0].height = 24
  corruptRaw.screens[0].root.children[0].pngBase64 = encodeBytesToBase64(buildCorruptIdatPng(32, 24))
  await assert.rejects(
    () => buildDesignExport(encode(JSON.stringify(corruptRaw))),
    /corrupt or truncated/
  )
})

test('legacy plain and requirements-only exports omit provenance; explicit decisions emit compact provenance without inferring approval', async () => {
  const saved = encode(serializeDesignDocument(threeScreenDocument()))
  const baseline = await buildDesignExport(saved)
  const baselinePayload = JSON.parse(baseline.handoff) as Record<string, unknown>
  assert.equal('provenance' in baselinePayload, false)

  // Legacy requirements-only notes stay byte-compatible and emit NO provenance
  const legacyNotes = encode(JSON.stringify({ ...notesRoot, screens: [detail] }))
  const legacyExport = await buildDesignExport(saved, undefined, undefined, legacyNotes)
  const legacyPayload = JSON.parse(legacyExport.handoff) as Record<string, unknown>
  assert.equal('provenance' in legacyPayload, false)
  assert.equal(legacyExport.html, baseline.html)

  // Explicit per-screen decisions without a design guide -> provenance.designGuide is not-provided
  const decisionNotes = encode(
    JSON.stringify({
      ...notesRoot,
      screens: [
        {
          screenId: 'screen-detail',
          decision: { status: 'approved', note: '详情页信息结构已按本轮讨论确认，可交付编码。' }
        },
        {
          screenId: 'screen-edit',
          decision: { status: 'not-covered', note: '编辑页表单校验留待下一轮确认。' }
        }
      ]
    })
  )
  const withDecisions = await buildDesignExport(saved, undefined, undefined, decisionNotes)
  const payload = JSON.parse(withDecisions.handoff) as {
    source: { sha256: string }
    handoffNotes: { schemaVersion: number; source: { sha256: string } }
    notProvided: string[]
    provenance: {
      decisions: { source: string; screens: { screenId: string; decision: string; note?: string }[] }
      designGuide: { status: string; sha256?: string; declaredSha256?: string }
      verificationBoundary: {
        authorOrApprovalVerified: boolean
        generatorGuideReadVerified: boolean
        guideComplianceVerified: boolean
      }
      nextStepCommand: string
    }
  }
  const notesSha = await sha256Hex(decisionNotes)
  assert.equal(withDecisions.html, baseline.html)
  assert.equal(withDecisions.html.includes('可交付编码'), false)
  assert.equal(withDecisions.handoff.includes('--exec'), false)
  assert.equal(payload.source.sha256, savedThreeScreenSha256)
  assert.equal(payload.handoffNotes.source.sha256, notesSha)
  assert.deepEqual(payload.notProvided, ['designTokens', 'interactionStates', 'requirements'])
  assert.deepEqual(payload.provenance, {
    decisions: {
      source: 'user-declared',
      screens: [
        { screenId: 'screen-list', decision: 'not-declared' },
        { screenId: 'screen-detail', decision: 'approved', note: '详情页信息结构已按本轮讨论确认，可交付编码。' },
        { screenId: 'screen-edit', decision: 'not-covered', note: '编辑页表单校验留待下一轮确认。' }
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
})

test('export provenance distinguishes bytes-recorded, declared-only, and declaration-matched design guides and rejects contradictions', async () => {
  const saved = encode(serializeDesignDocument(threeScreenDocument()))
  const baseline = await buildDesignExport(saved)
  const guideText = 'Harbor 视觉约束：使用克制暖灰画布与单一强调色，不做装饰渐变。\nSECRET_GUIDE_BODY_MARKER'
  const guideBytes = encode(guideText)
  const guideSha = await sha256Hex(guideBytes)

  // 1. Declared-only (notes declares designGuide.sha256 without reading guide file)
  const declaredNotes = encode(
    JSON.stringify({
      ...notesRoot,
      designGuide: { sha256: guideSha },
      screens: [{ screenId: 'screen-detail', decision: { status: 'approved' } }]
    })
  )
  const declaredOnly = await buildDesignExport(saved, undefined, undefined, declaredNotes)
  const declaredPayload = JSON.parse(declaredOnly.handoff)
  assert.equal(declaredOnly.html, baseline.html)
  assert.equal(declaredOnly.designGuideStatus, 'declared-only')
  assert.deepEqual(declaredPayload.provenance.designGuide, {
    status: 'declared-only',
    declaredSha256: guideSha
  })

  // 2. Guide file read at export ONLY without user declaration -> bytes-recorded (NOT declaration-matched / verified)
  const recordedOnly = await buildDesignExport(saved, undefined, undefined, undefined, {
    bytes: guideBytes,
    fileName: '/Users/alice/private-dir/project-guide.txt'
  })
  const recordedOnlyPayload = JSON.parse(recordedOnly.handoff)
  assert.equal(recordedOnly.html, baseline.html)
  assert.equal(recordedOnly.designGuideStatus, 'bytes-recorded')
  assert.equal(recordedOnly.handoff.includes('SECRET_GUIDE_BODY_MARKER'), false)
  assert.equal(recordedOnly.handoff.includes('/Users/alice'), false)
  assert.equal(recordedOnly.handoff.includes('private-dir'), false)
  assert.equal(recordedOnly.handoff.includes('project-guide.txt'), false)
  assert.deepEqual(recordedOnlyPayload.provenance, {
    decisions: {
      source: 'not-provided',
      screens: [
        { screenId: 'screen-list', decision: 'not-declared' },
        { screenId: 'screen-detail', decision: 'not-declared' },
        { screenId: 'screen-edit', decision: 'not-declared' }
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

  // 3. Guide file matching notes declaration -> declaration-matched
  const bothMatched = await buildDesignExport(saved, undefined, undefined, declaredNotes, {
    bytes: guideBytes,
    fileName: 'guide.txt'
  })
  const bothPayload = JSON.parse(bothMatched.handoff)
  assert.equal(bothMatched.html, baseline.html)
  assert.equal(bothMatched.designGuideStatus, 'declaration-matched')
  assert.equal(bothPayload.source.sha256, savedThreeScreenSha256)
  assert.deepEqual(bothPayload.provenance.designGuide, {
    status: 'declaration-matched',
    sha256: guideSha
  })

  // 4. Contradictory digest (even whitespace-only guide change) MUST reject
  await assert.rejects(
    () => buildDesignExport(saved, undefined, undefined, declaredNotes, encode(`${guideText}\n`)),
    /原始字节摘要不符/
  )

  // 5. Invalid guide material or extension rejected
  await assert.rejects(
    () => buildDesignExport(saved, undefined, undefined, undefined, { bytes: guideBytes, fileName: 'bad.html' }),
    /不能是 HTML\/CSS 或 \.odesign 文档/
  )
  await assert.rejects(
    () => buildDesignExport(saved, undefined, undefined, undefined, encode('文本 <script>alert(1)</script>')),
    /不能是 HTML\/CSS 或脚本/
  )
  await assert.rejects(
    () => buildDesignExport(saved, undefined, undefined, undefined, encode('   \n')),
    /不能为空/
  )
  await assert.rejects(
    () => buildDesignExport(saved, undefined, undefined, undefined, encode('x'.repeat(16385))),
    /超过 16384 字节/
  )
})

test('export rejects malformed decision or designGuide declarations and duplicate keys in handoff notes', async () => {
  const saved = encode(serializeDesignDocument(threeScreenDocument()))
  const validGuideSha = 'a'.repeat(64)
  const make = (obj: unknown) => encode(JSON.stringify(obj))
  const invalidCases: readonly [Uint8Array, RegExp][] = [
    [make({ ...notesRoot, designGuide: null, screens: [detail] }), /JSON 对象/],
    [make({ ...notesRoot, designGuide: {}, screens: [detail] }), /designGuide\.sha256 无效/],
    [make({ ...notesRoot, designGuide: { sha256: validGuideSha, path: '/tmp/g.txt' }, screens: [detail] }), /未知字段/],
    [make({ ...notesRoot, designGuide: { sha256: 'A'.repeat(64) }, screens: [detail] }), /designGuide\.sha256 无效/],
    [make({ ...notesRoot, screens: [{ screenId: 'screen-detail', decision: null }] }), /JSON 对象/],
    [make({ ...notesRoot, screens: [{ screenId: 'screen-detail', decision: { status: 'rejected' } }] }), /approved 或 not-covered/],
    [make({ ...notesRoot, screens: [{ screenId: 'screen-detail', decision: { status: 'approved', author: 'bob' } }] }), /未知字段/],
    [make({ ...notesRoot, screens: [{ screenId: 'screen-detail', decision: { status: 'approved', note: '   ' } }] }), /纯文本/],
    [make({ ...notesRoot, screens: [{ screenId: 'screen-detail', decision: { status: 'approved', note: 'x'.repeat(2001) } }] }), /2000/],
    [
      encode(
        `{"schemaVersion":1,"documentId":"${documentId}","sha256":"${savedThreeScreenSha256}","designGuide":{"sha256":"${validGuideSha}","sha256":"${validGuideSha}"},"screens":[{"screenId":"screen-detail","decision":{"status":"approved"}}]}`
      ),
      /重复字段/
    ],
    [
      encode(
        `{"schemaVersion":1,"documentId":"${documentId}","sha256":"${savedThreeScreenSha256}","screens":[{"screenId":"screen-detail","decision":{"stat\\u0075s":"not-covered","status":"approved"}}]}`
      ),
      /重复字段/
    ]
  ]
  for (const [notes, pattern] of invalidCases) {
    await assert.rejects(() => buildDesignExport(saved, undefined, undefined, notes), pattern)
  }
})
