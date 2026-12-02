import { assert, test } from 'orca/testing'
import { sampleDesignSystem } from './design-system'
import { twoScreenDocument } from './fixture'
import { designSystemOverrideCss, prototypeStyles, renderDesignTokenCss, renderScreenHtml } from './render'

test('list screen renders the jump control without writing markup for missing screens', () => {
  const html = renderScreenHtml(twoScreenDocument(), 'screen-list')
  assert.match(html, /data-screen-id="screen-list"/)
  assert.match(html, /data-element-id="list-open-alpha"/)
  assert.match(html, /data-target-screen="screen-detail"/)
  assert.match(html, /打开 Alpha/)
  assert.equal(html.includes('项目 Alpha'), false)
})

test('detail screen renders the back jump', () => {
  const html = renderScreenHtml(twoScreenDocument(), 'screen-detail', 'detail-back')
  assert.match(html, /data-screen-id="screen-detail"/)
  assert.match(html, /返回列表/)
  assert.match(html, /data-target-screen="screen-list"/)
  assert.match(html, /is-selected/)
})

test('design system CSS only sets stage tokens used by the artboard', () => {
  const css = designSystemOverrideCss(sampleDesignSystem().colors)
  assert.match(css, /\.stage \{/)
  assert.match(css, /--odesign-surface: #F4F4F5/)
  assert.match(css, /--odesign-primary: #2563EB/)
  assert.equal(css.includes('--orca-background'), false)
  const html = renderScreenHtml(twoScreenDocument(), 'screen-list')
  assert.equal(html.includes('#2563EB'), false)
})

test('two-column screen renders distinct left and right columns while legacy screens stay single-column', () => {
  const doc = twoScreenDocument()
  doc.screens[1] = {
    id: 'screen-detail',
    name: '项目详情',
    layout: 'two-column',
    elements: [
      { id: 'detail-title', kind: 'heading', text: '项目 Alpha', column: 'left' },
      { id: 'detail-body', kind: 'text', text: 'Alpha <b>简介</b>', column: 'left' },
      { id: 'detail-back', kind: 'button', text: '返回列表', targetScreenId: 'screen-list', column: 'right' }
    ]
  }
  const listHtml = renderScreenHtml(doc, 'screen-list')
  assert.equal(listHtml.includes('artboard--two-column'), false)
  assert.equal(listHtml.includes('data-column'), false)

  const detailHtml = renderScreenHtml(doc, 'screen-detail')
  assert.match(detailHtml, /artboard--two-column/)
  assert.match(detailHtml, /data-layout="two-column"/)
  assert.match(detailHtml, /data-column="left">[\s\S]*detail-title[\s\S]*detail-body[\s\S]*<\/div><div class="artboard-column" data-column="right">[\s\S]*detail-back/)
  assert.equal(detailHtml.includes('<b>简介</b>'), false)
  assert.equal(detailHtml.includes('&lt;b&gt;简介&lt;/b&gt;'), true)
})

test('v2 renderer emits data-driven token CSS, bounded primitives, escaped copy, and candidate diff highlights', async () => {
  const { syntheticProjectWorkspaceV2, syntheticReleaseReviewV2 } = await import('../scripts/synthetic-high-fidelity')
  const projectDoc = syntheticProjectWorkspaceV2()
  const releaseDoc = syntheticReleaseReviewV2()

  // Legacy v1 emits empty token CSS
  assert.equal(renderDesignTokenCss(twoScreenDocument()), '')

  // Two v2 docs emit distinct token CSS from their own design data
  const projCss = renderDesignTokenCss(projectDoc)
  const relCss = renderDesignTokenCss(releaseDoc)
  assert.match(projCss, /--od-canvas: #F6F7F9/)
  assert.match(projCss, /--od-accent: var\(--odesign-primary, #2563EB\)/)
  assert.match(projCss, /--od-radius-md: 10px/)
  assert.match(relCss, /--od-canvas: #0B1120/)
  assert.match(relCss, /--od-accent: var\(--odesign-primary, #F59E0B\)/)
  assert.match(relCss, /--od-radius-md: 4px/)
  assert.match(relCss, /--od-border-width: 2px/)

  const detailHtml = renderScreenHtml(projectDoc, 'screen-detail', null, false, new Set(['detail-status-card', 'detail-edit']))
  assert.match(detailHtml, /artboard--v2/)
  assert.match(detailHtml, /data-document-id="hf-project-workspace"/)
  assert.match(detailHtml, /od-card is-candidate-changed/)
  assert.match(detailHtml, /od-progress-fill" style="width:72%"/)
  assert.match(detailHtml, /od-badge/)
  assert.match(detailHtml, /od-metric/)

  // Text escaping holds inside v2 nodes
  const xssDoc = syntheticReleaseReviewV2()
  const firstChild = xssDoc.screens[1].root.children[0]
  if (firstChild.kind === 'stack' && firstChild.children[0].kind === 'heading') {
    firstChild.children[0].text = '<script>alert(1)</script>'
  }
  const escaped = renderScreenHtml(xssDoc, 'screen-signoff')
  assert.equal(escaped.includes('<script>'), false)
  assert.equal(escaped.includes('&lt;script&gt;alert(1)&lt;/script&gt;'), true)
})

test('v2 image node renders fixed PNG data URL, escaped alt/caption, and explicit dimensions', async () => {
  const { buildSyntheticPng } = await import('../scripts/synthetic-png')
  const { encodePngBase64 } = await import('./png')
  const { validateDesignDocument } = await import('./document')
  const { pngBase64, info } = encodePngBase64(buildSyntheticPng(32, 20, [37, 99, 235, 255]))

  const doc = validateDesignDocument({
    schemaVersion: 2,
    documentId: 'render-img-test',
    name: '渲染图片',
    entryScreenId: 'screen-main',
    tokens: {
      colors: {
        canvas: '#FFFFFF',
        surface: '#FFFFFF',
        surfaceMuted: '#F3F4F6',
        text: '#111827',
        textMuted: '#6B7280',
        border: '#E5E7EB',
        accent: '#2563EB',
        onAccent: '#FFFFFF'
      }
    },
    screens: [
      {
        id: 'screen-main',
        name: '主画板',
        root: {
          id: 'root',
          kind: 'stack',
          children: [
            {
              id: 'shot-1',
              kind: 'image',
              alt: 'TodoMVC "All" <script>x</script>',
              width: info.width,
              height: info.height,
              pngBase64,
              fit: 'contain',
              maxHeight: 'md',
              caption: '<b>说明</b>'
            }
          ]
        }
      }
    ]
  })
  const html = renderScreenHtml(doc, 'screen-main')
  assert.match(html, /class="od-node od-image"/)
  assert.match(html, new RegExp(`src="data:image/png;base64,${pngBase64.replace(/[+/=]/g, '\\$&')}"`))
  assert.match(html, /width="32" height="20"/)
  assert.equal(html.includes('<script>'), false)
  assert.equal(html.includes('&lt;script&gt;x&lt;/script&gt;'), true)
  assert.equal(html.includes('&lt;b&gt;说明&lt;/b&gt;'), true)
})

test('compact horizontal cards yield copy while narrow artboards still wrap stacks and non-shrinking rows', () => {
  assert.match(
    prototypeStyles,
    /\.od-card\[data-direction="horizontal"\]\[data-density="compact"\] > \.od-text,\n\.od-card\[data-direction="horizontal"\]\[data-density="compact"\] > \.od-heading \{\n  flex: 1 1 0%;\n  min-width: 0;\n\}/
  )
  assert.match(
    prototypeStyles,
    /\.od-card\[data-direction="horizontal"\]\[data-density="compact"\] > \.od-badge/
  )
  assert.match(prototypeStyles, /@container artboard \(max-width: 560px\)/)
  assert.match(prototypeStyles, /\.od-stack\[data-direction="horizontal"\] \{\n    flex-wrap: wrap;\n  \}/)
  assert.match(prototypeStyles, /\.od-card\[data-direction="horizontal"\] \{\n    flex-wrap: wrap;\n  \}/)
})

test('pick mode exposes keyboard semantics for cards and content leaves without nesting buttons or altering preview/review', async () => {
  const { readFile } = await import('node:fs/promises')
  const { parseDesignDocument, validateDesignDocument } = await import('./document')
  const { renderReviewArtboards } = await import('./render')

  const harborText = await readFile(new URL('../examples/todomvc-harbor.odesign', import.meta.url), 'utf8')
  const harbor = parseDesignDocument(harborText)

  const previewHtml = renderScreenHtml(harbor, 'screen-all', null, false)
  assert.equal(previewHtml.includes('tabindex="0"'), false, 'preview mode must not add tabindex="0" to artboard nodes')
  assert.match(previewHtml, /<p class="od-node od-text"\s*data-element-id="all-row-kettle-copy"[^>]*>Rinse the camping kettle<\/p>/)
  assert.equal(previewHtml.includes('role="group"'), false)
  assert.equal(previewHtml.includes('role="button"'), false)
  assert.equal(previewHtml.includes('aria-roledescription='), false)
  assert.equal(previewHtml.includes('aria-description='), false)

  const reviewHtml = renderReviewArtboards(harbor)
  assert.equal(reviewHtml.includes('tabindex="0"'), false, 'review export must not add tabindex="0"')
  assert.match(reviewHtml, /<p class="od-node od-text"\s*data-element-id="all-row-kettle-copy"[^>]*>Rinse the camping kettle<\/p>/)
  assert.equal(reviewHtml.includes('role="group"'), false)
  assert.equal(reviewHtml.includes('role="button"'), false)
  assert.equal(reviewHtml.includes('aria-roledescription='), false)
  assert.equal(reviewHtml.includes('aria-description='), false)

  const pickHtml = renderScreenHtml(harbor, 'screen-all', 'all-row-kettle-copy', true)
  // Task row card is a focusable group with accessible pick hint (never a native <button> or role="button" wrapping interactive children)
  assert.match(
    pickHtml,
    /<div class="od-node od-card"\s*data-element-id="all-row-kettle"[^>]* tabindex="0" role="group" aria-label="卡片 · 任务行 · Rinse the camping kettle" aria-roledescription="可点选卡片" aria-keyshortcuts="Enter Space" aria-description="按 Enter 或空格选中此卡片，按 Tab 进入内部元素">/
  )
  // Row children (toggle field, text copy, Done badge) are distinct focusable leaf buttons with aria-pressed
  assert.match(
    pickHtml,
    /<div class="od-node od-field od-field--toggle"\s*data-element-id="all-row-kettle-check" data-field-type="toggle" tabindex="0" role="button" aria-pressed="false">/
  )
  assert.match(
    pickHtml,
    /<p class="od-node od-text is-selected"\s*data-element-id="all-row-kettle-copy"[^>]* tabindex="0" role="button" aria-pressed="true"><span[^>]*>Rinse the camping kettle<\/span><\/p>/
  )
  assert.match(
    pickHtml,
    /<span class="od-node od-badge"\s*data-element-id="all-row-kettle-mark"[^>]* tabindex="0" role="button" aria-pressed="false">/
  )
  // Layout stacks & dividers stay non-tabbable while heading/nav-item/button stay native buttons
  assert.match(pickHtml, /<div class="od-node od-stack"\s*data-element-id="all-list"[^>]*>/)
  assert.doesNotMatch(pickHtml, /data-element-id="all-list"[^>]*tabindex=/)
  assert.doesNotMatch(pickHtml, /data-element-id="all-list-div"[^>]*tabindex=/)
  assert.match(pickHtml, /<button type="button" class="pick-heading" data-element-id="all-title" aria-pressed="false">todos<\/button>/)
  assert.match(pickHtml, /<button type="button" class="od-node od-nav-item"\s*data-element-id="all-filter-all"[^>]*aria-current="page" aria-pressed="false">/)
  assert.match(pickHtml, /<button type="button" class="od-node od-button"\s*data-element-id="all-clear"[^>]*aria-pressed="false">/)

  // Progress keeps role="progressbar" and card aria-label escapes untrusted text
  const customDoc = validateDesignDocument({
    schemaVersion: 2,
    documentId: 'pick-a11y-check',
    name: 'Pick A11y',
    entryScreenId: 'screen-main',
    tokens: {
      colors: {
        canvas: '#FFFFFF',
        surface: '#FFFFFF',
        surfaceMuted: '#F3F4F6',
        text: '#111827',
        textMuted: '#6B7280',
        border: '#E5E7EB',
        accent: '#2563EB',
        onAccent: '#FFFFFF'
      }
    },
    screens: [
      {
        id: 'screen-main',
        name: 'Main',
        root: {
          id: 'root',
          kind: 'stack',
          children: [
            {
              id: 'card-xss',
              kind: 'card',
              label: 'A "quoted" <script>row</script>',
              children: [{ id: 'prog-1', kind: 'progress', label: '进度', value: 40 }]
            }
          ]
        }
      }
    ]
  })
  const customPick = renderScreenHtml(customDoc, 'screen-main', null, true)
  assert.match(customPick, /aria-label="卡片 · A &quot;quoted&quot; &lt;script&gt;row&lt;\/script&gt;"/)
  assert.match(customPick, /data-element-id="prog-1"[^>]*role="progressbar"[^>]*tabindex="0"/)
  assert.doesNotMatch(customPick, /data-element-id="prog-1"[^>]*role="button"/)

  // Legacy v1 text gets pick attributes only in pick mode
  const v1Preview = renderScreenHtml(twoScreenDocument(), 'screen-list', null, false)
  assert.doesNotMatch(v1Preview, /class="el text"[^>]*tabindex=/)
  const v1Pick = renderScreenHtml(twoScreenDocument(), 'screen-list', 'list-subtitle', true)
  assert.match(v1Pick, /<p class="el text is-selected" data-element-id="list-subtitle" tabindex="0" role="button" aria-pressed="true">/)
})
