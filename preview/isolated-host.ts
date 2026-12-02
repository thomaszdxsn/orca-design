// Thin isolated-frame host for local browser preview / Chromium checks.
// Reuses the existing sandbox="allow-scripts" + window.orca.document/files bridge.
// Not a generic Electron/Orca emulator. Does not touch plugin protocol, manifest, or disk drafts.
import { createHash } from 'node:crypto'
import { constants } from 'node:fs'
import { open } from 'node:fs/promises'
import { basename, extname, join, resolve } from 'node:path'
import { CHANGE_REQUEST_SUFFIX } from '../editor/change-request'
import { MAX_DOCUMENT_BYTES } from '../editor/document'

export const TODOMVC_SHA256 = '2e5af1b98ca21b6612416886808b11cb036e49e001364a09822faeb1c288144b'
export const TODOMVC_RELATIVE_PATH = 'examples/todomvc-harbor.odesign'
export const UNSUPPORTED_MESSAGE = '不在本模拟范围'

export type NamedViewportPreset = {
  id: 'narrow-split' | 'medium-split' | 'desktop'
  widthKey: '520' | '680' | 'wide'
  label: '窄分栏' | '中分栏' | '桌面'
  expectedWidth: 520 | 680 | 1440
}

export const NAMED_VIEWPORT_PRESETS: readonly NamedViewportPreset[] = [
  { id: 'narrow-split', widthKey: '520', label: '窄分栏', expectedWidth: 520 },
  { id: 'medium-split', widthKey: '680', label: '中分栏', expectedWidth: 680 },
  { id: 'desktop', widthKey: 'wide', label: '桌面', expectedWidth: 1440 }
] as const

export type IsolatedPreviewServer = {
  server: Bun.Server<undefined>
  url: string
  originalText: string
  fixturePath: string
  fixtureSha256: string
  sourceKind: 'fixture' | 'file'
  savedText(): string
  stop(): void
}

export async function loadTodoMvcFixture(repoRoot: string): Promise<{
  text: string
  sha256: string
  path: string
}> {
  const path = join(repoRoot, TODOMVC_RELATIVE_PATH)
  const bytes = Buffer.from(await Bun.file(path).arrayBuffer())
  const sha256 = createHash('sha256').update(bytes).digest('hex')
  if (sha256 !== TODOMVC_SHA256) {
    throw new Error(`TodoMVC fixture SHA-256 mismatch: ${sha256}`)
  }
  return { text: bytes.toString('utf8'), sha256, path }
}

export async function loadDesignSnapshot(
  designPath: string,
  cwd = process.cwd()
): Promise<{
  text: string
  sha256: string
  path: string
}> {
  if (!designPath.trim()) {
    throw new Error('请指定 .odesign 文件路径（--design <local.odesign>）')
  }
  const resolvedPath = resolve(cwd, designPath)
  let file: Awaited<ReturnType<typeof open>>
  try {
    file = await open(resolvedPath, constants.O_RDONLY | constants.O_NONBLOCK)
  } catch (error) {
    const code = error && typeof error === 'object' && 'code' in error ? String(error.code) : undefined
    if (code === 'EISDIR') {
      throw new Error(`目标路径是目录，请指定 .odesign 文件: ${designPath}`)
    }
    if (extname(resolvedPath) !== '.odesign') {
      throw new Error(`仅支持 .odesign 文件（且无法读取路径）: ${designPath}`)
    }
    const detail = code ?? (error instanceof Error ? error.message : String(error))
    throw new Error(`无法读取设计稿文件（${detail}）: ${designPath}`)
  }

  try {
    const info = await file.stat()
    if (info.isDirectory()) {
      throw new Error(`目标路径是目录，请指定 .odesign 文件: ${designPath}`)
    }
    if (!info.isFile()) {
      throw new Error(`目标路径不是普通文件，请指定 .odesign 文件: ${designPath}`)
    }
    if (extname(resolvedPath) !== '.odesign') {
      throw new Error(`仅支持 .odesign 文件: ${designPath}`)
    }
    if (info.size > MAX_DOCUMENT_BYTES) {
      throw new Error(`设计稿超过大小上限（${MAX_DOCUMENT_BYTES} bytes）: ${designPath}`)
    }
    const chunkSize = 64 * 1024
    const chunks: Buffer[] = []
    let total = 0
    const limit = MAX_DOCUMENT_BYTES + 1
    while (total < limit) {
      const buf = Buffer.allocUnsafe(Math.min(chunkSize, limit - total))
      const { bytesRead } = await file.read(buf, 0, buf.length, null)
      if (bytesRead === 0) break
      total += bytesRead
      if (total > MAX_DOCUMENT_BYTES) {
        throw new Error(`设计稿超过大小上限（${MAX_DOCUMENT_BYTES} bytes）: ${designPath}`)
      }
      chunks.push(bytesRead === buf.length ? buf : buf.subarray(0, bytesRead))
    }
    const bytes = chunks.length === 1 ? chunks[0] : Buffer.concat(chunks, total)
    const sha256 = createHash('sha256').update(bytes).digest('hex')
    return { text: bytes.toString('utf8'), sha256, path: resolvedPath }
  } finally {
    await file.close()
  }
}

export async function bundleEditor(repoRoot: string): Promise<Blob> {
  const bundle = await Bun.build({
    entrypoints: [join(repoRoot, 'editor/main.ts')],
    target: 'browser'
  })
  if (!bundle.success) {
    throw new Error(bundle.logs.join('\n'))
  }
  return bundle.outputs[0]
}

export function sha256Text(text: string): string {
  return createHash('sha256').update(text).digest('hex')
}

function safeInlineScriptJson(value: unknown): string {
  return JSON.stringify(value)
    .replace(/</g, '\\u003c')
    .replace(/>/g, '\\u003e')
    .replace(/\u2028/g, '\\u2028')
    .replace(/\u2029/g, '\\u2029')
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
}

export function externalUpdateText(text: string): string {
  const marker = '"name": "'
  const start = text.indexOf(marker)
  if (start < 0) throw new Error('could not stamp external name on fixture')
  const valueEnd = text.indexOf('"', start + marker.length)
  if (valueEnd < 0) throw new Error('could not stamp external name on fixture')
  return `${text.slice(0, valueEnd)} · external${text.slice(valueEnd)}`
}

function isExplicitCrossOrigin(request: Request, expectedOrigin: string): boolean {
  const origin = request.headers.get('origin')
  if (origin !== null && origin !== expectedOrigin) return true
  const fetchSite = request.headers.get('sec-fetch-site')
  if (fetchSite !== null && fetchSite !== 'same-origin' && fetchSite !== 'none') return true
  return false
}

function makeFrameHtml(hostText: string, hostVersion: number, parentOrigin: string): string {
  return `<!doctype html><meta charset="utf-8"><script>
      const UNSUPPORTED = ${safeInlineScriptJson(UNSUPPORTED_MESSAGE)};
      const PARENT_ORIGIN = ${safeInlineScriptJson(parentOrigin)};
      const send = (message) => parent.postMessage(message, PARENT_ORIGIN);
      function unsupported(name) {
        const err = new Error(name + ' ' + UNSUPPORTED);
        err.code = 'unsupported';
        throw err;
      }
      let state = {
        content: { kind: 'text', text: ${safeInlineScriptJson(hostText)} },
        version: ${hostVersion},
        readOnly: false
      };
      const listeners = new Set();
      function snapshot() {
        return { content: state.content, version: state.version, readOnly: state.readOnly };
      }
      function notify() {
        for (const listener of listeners) listener(snapshot());
      }
      let deferNextSaveAsCount = 0;
      const pendingSaveAs = [];
      let deferNextGetCount = 0;
      const pendingGets = [];
      window.__simHost = {
        pushExternal(text, options) {
          const nextReadOnly = options && typeof options.readOnly === 'boolean' ? options.readOnly : state.readOnly;
          state = { content: { kind: 'text', text }, version: state.version + 1, readOnly: nextReadOnly };
          notify();
          send({ type: 'status', version: state.version, text: state.content.text, readOnly: state.readOnly, reason: 'external' });
        },
        setReadOnly(readOnly) {
          state = { ...state, readOnly: Boolean(readOnly) };
          notify();
          send({ type: 'status', version: state.version, text: state.content.text, readOnly: state.readOnly, reason: 'readonly' });
        },
        replaceHostWithoutNotify(text, options) {
          const nextReadOnly = options && typeof options.readOnly === 'boolean' ? options.readOnly : state.readOnly;
          const bumpVersion = !options || options.bumpVersion !== false;
          state = {
            content: typeof text === 'string' ? { kind: 'text', text } : state.content,
            version: bumpVersion ? state.version + 1 : state.version,
            readOnly: nextReadOnly
          };
        },
        deferGet(count = 1) {
          deferNextGetCount = Math.max(0, Number(count) || 0);
        },
        pendingGetCount() {
          return pendingGets.length;
        },
        resolveNextGet() {
          const finish = pendingGets.shift();
          if (!finish) return false;
          finish();
          return true;
        },
        getState() { return snapshot(); },
        deferSaveAs(count = 1) {
          deferNextSaveAsCount = Math.max(0, Number(count) || 0);
        },
        pendingSaveAsCount() {
          return pendingSaveAs.length;
        },
        resolveNextSaveAs(result = { status: 'saved' }) {
          const entry = pendingSaveAs.shift();
          if (!entry) return false;
          entry.finish(result);
          return true;
        }
      };
      addEventListener('message', (event) => {
        if (event.source !== parent || event.origin !== PARENT_ORIGIN) return;
        const msg = event.data;
        if (!msg || typeof msg !== 'object') return;
        if (msg.type === 'sim-external' && typeof msg.text === 'string') {
          window.__simHost.pushExternal(msg.text);
        }
      });
      const documentApi = {
        session: async ({ decode }) => { decode(state.content); return { dispose() {} }; },
        get: async () => {
          const captured = snapshot();
          if (deferNextGetCount > 0) {
            deferNextGetCount -= 1;
            send({ type: 'get-pending', version: captured.version, readOnly: captured.readOnly });
            return await new Promise((resolve) => {
              pendingGets.push(() => resolve(captured));
            });
          }
          return captured;
        },
        onDidChange: (listener) => {
          listeners.add(listener);
          listener(snapshot());
          return () => listeners.delete(listener);
        },
        applyEdit: async (edit) => {
          if (!edit || edit.content?.kind !== 'text' || typeof edit.content.text !== 'string') {
            const err = new Error('invalid edit');
            err.code = 'invalid';
            send({ type: 'edit-refused', code: 'invalid', baseVersion: edit?.baseVersion });
            throw err;
          }
          if (state.readOnly) {
            const err = new Error('read only');
            err.code = 'not_permitted';
            send({ type: 'edit-refused', code: 'not_permitted', baseVersion: edit.baseVersion });
            throw err;
          }
          if (edit.baseVersion !== state.version) {
            const err = new Error('conflict');
            err.code = 'conflict';
            send({ type: 'edit-refused', code: 'conflict', baseVersion: edit.baseVersion, version: state.version });
            throw err;
          }
          state = { ...state, content: edit.content };
          send({ type: 'edit', baseVersion: edit.baseVersion, text: edit.content.text, version: state.version });
          return null;
        }
      };
      const filesApi = {
        saveAs: async (file) => {
          if (!navigator.userActivation.isActive) throw new Error('Missing save gesture');
          const payload = {
            suggestedName: file?.suggestedName,
            mimeType: file?.mimeType,
            data: String(file?.data ?? '')
          };
          if (deferNextSaveAsCount > 0) {
            deferNextSaveAsCount -= 1;
            send({ type: 'save-as-pending', suggestedName: payload.suggestedName });
            return await new Promise((resolve, reject) => {
              pendingSaveAs.push({
                finish(outcome) {
                  if (outcome && outcome.reject) {
                    reject(new Error(String(outcome.reject)));
                    return;
                  }
                  const normalized = outcome && typeof outcome === 'object' ? outcome : { status: 'saved' };
                  if (normalized.status === 'saved') {
                    send({ type: 'save-as', ...payload });
                  }
                  resolve(normalized);
                }
              });
            });
          }
          send({ type: 'save-as', ...payload });
          return { status: 'saved' };
        }
      };
      window.orca = new Proxy({
        document: documentApi,
        files: new Proxy(filesApi, {
          get(target, prop) {
            if (prop in target) return target[prop];
            return () => unsupported('orca.files.' + String(prop));
          }
        })
      }, {
        get(target, prop) {
          if (prop in target) return target[prop];
          return () => unsupported('orca.' + String(prop));
        }
      });
      send({ type: 'ready', version: state.version, text: state.content.text });
    </script><script type="module" src="/editor.js"></script>`
}

function makeParentHtml(originalText: string, sourceLabel?: string): string {
  const hostNote = sourceLabel
    ? `模拟宿主 · 非 Orca 桌面 · 快照 ${escapeHtml(sourceLabel)} · 进程内会话 · 不写源文件`
    : '模拟宿主 · 非 Orca 桌面 · 进程内会话 · 默认不写磁盘'
  const viewportButtonsHtml = NAMED_VIEWPORT_PRESETS.map((preset) => {
    const pressed = preset.widthKey === 'wide' ? 'true' : 'false'
    return `<button type="button" data-width="${preset.widthKey}" data-viewport-preset="${preset.id}" aria-pressed="${pressed}" title="${preset.label}（${preset.expectedWidth}px）">${preset.label} ${preset.expectedWidth}</button>`
  }).join('\n      ')
  return `<!doctype html>
<html lang="zh-CN">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>Design · 独立预览（模拟宿主）</title>
  <style>
    :root { color-scheme: light; }
    html, body { margin: 0; height: 100%; background: #e4e4e7; color: #18181b; font: 13px/1.4 ui-sans-serif, system-ui, sans-serif; }
    body { display: flex; flex-direction: column; height: 100vh; }
    #chrome {
      flex: 0 0 auto;
      display: flex; flex-wrap: wrap; gap: 8px 12px; align-items: center;
      padding: 8px 12px; background: #111; color: #fafafa;
    }
    #chrome strong { font-size: 13px; }
    #chrome .note { color: #a1a1aa; }
    #chrome .viewport-presets {
      display: inline-flex; gap: 4px; align-items: center;
      padding: 2px; border-radius: 8px; background: #18181b; border: 1px solid #27272a;
    }
    #chrome button {
      border: 0; border-radius: 6px; padding: 4px 10px; cursor: pointer;
      background: #27272a; color: #fafafa;
    }
    #chrome button[aria-pressed="true"] { background: #fafafa; color: #111; }
    #chrome [data-host="status"] { color: #d4d4d8; font-variant-numeric: tabular-nums; }
    #handoff {
      flex: 0 0 auto;
      display: none; padding: 8px 12px; background: #1c1917; color: #fafafa;
      border-top: 1px solid #3f3f46;
    }
    #handoff[data-ready="true"] { display: block; }
    #handoff strong { font-size: 13px; }
    #handoff .note { color: #a8a29e; margin: 4px 0 8px; }
    #handoff .files { color: #d6d3d1; font-variant-numeric: tabular-nums; margin: 0 0 8px; }
    #handoff button {
      border: 0; border-radius: 6px; padding: 4px 10px; cursor: pointer;
      background: #44403c; color: #fafafa; margin-right: 8px;
    }
    #handoff button:disabled { opacity: 0.45; cursor: not-allowed; }
    #stage { flex: 1 1 auto; min-height: 0; display: flex; justify-content: center; background: #d4d4d8; }
    iframe { height: 100%; border: 0; display: block; background: #fff; width: 100%; }
    body[data-width="520"] iframe { width: min(520px, 100%); }
    body[data-width="680"] iframe { width: min(680px, 100%); }
    body[data-width="wide"] iframe { width: min(1440px, 100%); }
  </style>
</head>
<body data-width="wide">
  <div id="chrome">
    <strong>Design 独立预览</strong>
    <span class="note" data-host="note">${hostNote}</span>
    <div class="viewport-presets" role="group" aria-label="预览视口">
      ${viewportButtonsHtml}
    </div>
    <button type="button" data-host="save">Save</button>
    <button type="button" data-host="reopen">重开</button>
    <button type="button" data-host="reset">重置</button>
    <button type="button" data-host="external">外部更新</button>
    <span data-host="status">加载中…</span>
  </div>
  <section id="handoff" data-host="handoff" hidden>
    <strong>修改单待下载</strong>
    <p class="note">仅在点击后开始下载，未发送给 Bot。仅现有修改单合同；需显式分别下载。</p>
    <p class="files" data-host="handoff-files"></p>
    <button type="button" data-host="download-request" disabled>下载修改单</button>
    <button type="button" data-host="download-design" disabled>下载对应 .odesign 副本</button>
  </section>
  <div id="stage">
    <iframe data-role="preview-frame" sandbox="allow-scripts" src="/frame" title="Design editor"></iframe>
  </div>
  <script>
    window.evidence = [];
    const CHANGE_REQUEST_SUFFIX = ${safeInlineScriptJson(CHANGE_REQUEST_SUFFIX)};
    const SHA256_HEX = /^[a-f0-9]{64}$/;
    const originalText = ${safeInlineScriptJson(originalText)};
    const frame = document.querySelector('[data-role="preview-frame"]');
    const statusEl = document.querySelector('[data-host="status"]');
    const widthButtons = document.querySelectorAll('#chrome button[data-width]');
    const VALID_WIDTHS = new Set(${safeInlineScriptJson(NAMED_VIEWPORT_PRESETS.map((p) => p.widthKey))});
    let frameReloadSeq = 0;
    let hostTouched = false;
    const host = {
      originalText,
      savedText: originalText,
      bufferText: originalText,
      version: 1,
      lastEdit: 'none',
      lastRefused: null
    };
    window.__previewHost = host;
    async function digest(text) {
      const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
      return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
    }
    async function paintStatus() {
      const bufferSha = (await digest(host.bufferText)).slice(0, 12);
      const savedSha = (await digest(host.savedText)).slice(0, 12);
      const dirty = host.bufferText !== host.savedText;
      statusEl.textContent =
        'v' + host.version +
        ' 缓冲 ' + bufferSha +
        (dirty ? ' ≠ ' : ' = ') +
        '已保存 ' + savedSha +
        ' · applyEdit ' + host.lastEdit;
    }
    function setWidth(width) {
      if (!VALID_WIDTHS.has(width)) return;
      document.body.dataset.width = width;
      for (const btn of widthButtons) {
        btn.setAttribute('aria-pressed', btn.getAttribute('data-width') === width ? 'true' : 'false');
      }
    }
    function reloadFrame() {
      frameReloadSeq += 1;
      frame.src = '/frame?t=' + Date.now() + '-' + frameReloadSeq;
    }
    async function postSaved(text) {
      const response = await fetch('/host/save', {
        method: 'POST',
        headers: { 'content-type': 'text/plain;charset=utf-8' },
        body: text
      });
      if (!response.ok) throw new Error('host save failed');
    }
    const handoffEl = document.querySelector('[data-host="handoff"]');
    const handoffFilesEl = document.querySelector('[data-host="handoff-files"]');
    const downloadRequestBtn = document.querySelector('[data-host="download-request"]');
    const downloadDesignBtn = document.querySelector('[data-host="download-design"]');
    let handoffEpoch = 0;
    let frozenHandoff = null;
    function revokeUrl(url) {
      if (url) URL.revokeObjectURL(url);
    }
    function safeDownloadName(name, fallback) {
      const raw = String(name || '');
      const base = raw.split(/[/\\\\]/).pop() || '';
      if (!base || base === '.' || base === '..' || base.includes('..')) return fallback;
      if (/[\\x00-\\x1f\\x7f<>:"|?*]/.test(base)) return fallback;
      return base;
    }
    function parseRequestBaseSha(data) {
      if (typeof data !== 'string' || !data) return null;
      let parsed;
      try { parsed = JSON.parse(data); } catch { return null; }
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null;
      const sha = parsed.baseSha256;
      if (typeof sha !== 'string' || !SHA256_HEX.test(sha)) return null;
      return sha;
    }
    function clearHandoff() {
      handoffEpoch += 1;
      if (frozenHandoff) {
        revokeUrl(frozenHandoff.requestUrl);
        revokeUrl(frozenHandoff.designUrl);
      }
      frozenHandoff = null;
      handoffEl.hidden = true;
      handoffEl.removeAttribute('data-ready');
      document.body.removeAttribute('data-handoff');
      downloadRequestBtn.disabled = true;
      downloadDesignBtn.disabled = true;
      handoffFilesEl.textContent = '';
    }
    function setSavedText(next) {
      const changed = next !== host.savedText;
      host.savedText = next;
      if (changed) clearHandoff();
    }
    function showHandoff(pair) {
      frozenHandoff = pair;
      handoffEl.hidden = false;
      handoffEl.setAttribute('data-ready', 'true');
      document.body.dataset.handoff = 'ready';
      downloadRequestBtn.disabled = false;
      downloadDesignBtn.disabled = false;
      handoffFilesEl.textContent = pair.requestName + '  ·  ' + pair.designName;
    }
    function triggerBlobDownload(filename, text, mime, urlKey) {
      if (!frozenHandoff) return;
      revokeUrl(frozenHandoff[urlKey]);
      const blob = new Blob([text], { type: mime });
      const url = URL.createObjectURL(blob);
      frozenHandoff[urlKey] = url;
      const a = document.createElement('a');
      a.href = url;
      a.download = filename;
      a.rel = 'noopener';
      document.body.appendChild(a);
      a.click();
      a.remove();
    }
    async function considerChangeRequestSaveAs(msg) {
      const suggested = typeof msg.suggestedName === 'string' ? msg.suggestedName : '';
      const data = typeof msg.data === 'string' ? msg.data : '';
      if (!suggested.endsWith(CHANGE_REQUEST_SUFFIX) || suggested === CHANGE_REQUEST_SUFFIX) return;
      clearHandoff();
      const epoch = handoffEpoch;
      const requestName = safeDownloadName(suggested, '');
      if (!requestName.endsWith(CHANGE_REQUEST_SUFFIX) || requestName === CHANGE_REQUEST_SUFFIX) return;
      const baseSha = parseRequestBaseSha(data);
      if (!baseSha) return;
      const savedSnapshot = host.savedText;
      const requestSnapshot = data;
      const savedSha = await digest(savedSnapshot);
      if (epoch !== handoffEpoch) return;
      if (baseSha !== savedSha) return;
      const designName = requestName.slice(0, -CHANGE_REQUEST_SUFFIX.length) + '.odesign';
      showHandoff({
        requestName,
        designName,
        requestText: requestSnapshot,
        designText: savedSnapshot,
        requestUrl: null,
        designUrl: null
      });
    }
    downloadRequestBtn.addEventListener('click', () => {
      if (!frozenHandoff) return;
      triggerBlobDownload(frozenHandoff.requestName, frozenHandoff.requestText, 'application/json', 'requestUrl');
    });
    downloadDesignBtn.addEventListener('click', () => {
      if (!frozenHandoff) return;
      triggerBlobDownload(frozenHandoff.designName, frozenHandoff.designText, 'application/json', 'designUrl');
    });
    addEventListener('message', (event) => {
      if (event.source !== frame.contentWindow || event.origin !== 'null') return;
      window.evidence.push(event.data);
      const msg = event.data;
      if (!msg || typeof msg !== 'object') return;
      if (msg.type === 'ready' || msg.type === 'status') {
        host.bufferText = msg.text;
        host.version = msg.version;
        if (msg.reason === 'external') {
          setSavedText(msg.text);
          host.lastEdit = 'external';
        } else if (msg.type === 'ready') {
          host.lastEdit = 'none';
          host.lastRefused = null;
        }
        void paintStatus();
      } else if (msg.type === 'edit') {
        host.bufferText = msg.text;
        host.version = msg.version;
        host.lastEdit = 'applied';
        host.lastRefused = null;
        void paintStatus();
      } else if (msg.type === 'edit-refused') {
        host.lastEdit = msg.code || 'refused';
        host.lastRefused = msg;
        void paintStatus();
      } else if (msg.type === 'save-as') {
        void considerChangeRequestSaveAs(msg);
      }
    });
    for (const btn of widthButtons) {
      btn.addEventListener('click', () => setWidth(btn.getAttribute('data-width')));
    }
    document.querySelector('[data-host="save"]').addEventListener('click', async () => {
      hostTouched = true;
      setSavedText(host.bufferText);
      clearHandoff();
      await postSaved(host.savedText);
      host.lastEdit = host.lastEdit === 'applied' ? 'saved' : host.lastEdit;
      void paintStatus();
    });
    document.querySelector('[data-host="reopen"]').addEventListener('click', async () => {
      hostTouched = true;
      await postSaved(host.savedText);
      host.bufferText = host.savedText;
      reloadFrame();
    });
    document.querySelector('[data-host="reset"]').addEventListener('click', async () => {
      hostTouched = true;
      const response = await fetch('/host/reset', { method: 'POST' });
      if (!response.ok) throw new Error('host reset failed');
      setSavedText(host.originalText);
      host.bufferText = host.originalText;
      host.version = 1;
      host.lastEdit = 'none';
      host.lastRefused = null;
      clearHandoff();
      reloadFrame();
      void paintStatus();
    });
    document.querySelector('[data-host="external"]').addEventListener('click', async () => {
      hostTouched = true;
      const next = (() => {
        const marker = '"name": "';
        const start = host.savedText.indexOf(marker);
        if (start < 0) throw new Error('could not stamp external name');
        const valueEnd = host.savedText.indexOf('"', start + marker.length);
        if (valueEnd < 0) throw new Error('could not stamp external name');
        return host.savedText.slice(0, valueEnd) + ' · external' + host.savedText.slice(valueEnd);
      })();
      setSavedText(next);
      await postSaved(next);
      frame.contentWindow.postMessage({ type: 'sim-external', text: next }, '*');
    });
    fetch('/host/saved').then((response) => response.text()).then((text) => {
      if (hostTouched) return;
      setSavedText(text);
      void paintStatus();
    });
    setWidth('wide');
    void paintStatus();
  </script>
</body>
</html>`
}

export async function startIsolatedPreview(options: {
  repoRoot: string
  designPath?: string
  cwd?: string
  hostname?: string
  port?: number
}): Promise<IsolatedPreviewServer> {
  const hostname = options.hostname ?? '127.0.0.1'
  const sourceKind: 'fixture' | 'file' = options.designPath !== undefined ? 'file' : 'fixture'
  if (sourceKind === 'file' && hostname !== '127.0.0.1') {
    throw new Error(`显式 --design 预览只允许绑定 127.0.0.1，拒绝: ${hostname}`)
  }
  const fixture =
    options.designPath !== undefined
      ? await loadDesignSnapshot(options.designPath, options.cwd)
      : await loadTodoMvcFixture(options.repoRoot)
  const editorJs = await bundleEditor(options.repoRoot)
  const originalText = fixture.text
  const sourceLabel = sourceKind === 'file' ? basename(fixture.path) : undefined
  let savedText = originalText

  const server = Bun.serve({
    hostname,
    port: options.port ?? 0,
    async fetch(request, srv) {
      const boundHostname = srv.hostname ?? hostname
      const boundPort = srv.port
      const expectedHost = `${boundHostname}:${boundPort}`
      const expectedOrigin = `http://${expectedHost}`
      const requestHost = request.headers.get('host')
      if (requestHost !== expectedHost && !(boundPort === 80 && requestHost === boundHostname)) {
        return new Response('Forbidden host', { status: 403, headers: { 'Cache-Control': 'no-store' } })
      }

      const { pathname } = new URL(request.url, expectedOrigin)
      switch (pathname) {
        case '/':
          return new Response(makeParentHtml(originalText, sourceLabel), {
            headers: {
              'Content-Type': 'text/html; charset=utf-8',
              'Cache-Control': 'no-store',
              'Content-Security-Policy': "frame-ancestors 'none'",
              'Cross-Origin-Resource-Policy': 'same-origin'
            }
          })
        case '/frame':
          return new Response(makeFrameHtml(savedText, 1, expectedOrigin), {
            headers: {
              'Content-Type': 'text/html; charset=utf-8',
              'Cache-Control': 'no-store',
              'Content-Security-Policy': "frame-ancestors 'self'",
              'Cross-Origin-Resource-Policy': 'same-origin'
            }
          })
        case '/editor.js':
          return new Response(editorJs, {
            headers: {
              'Content-Type': 'text/javascript',
              'Access-Control-Allow-Origin': '*',
              'Cache-Control': 'no-store'
            }
          })
        case '/fixture':
          if (isExplicitCrossOrigin(request, expectedOrigin)) {
            return new Response('Forbidden origin', { status: 403, headers: { 'Cache-Control': 'no-store' } })
          }
          return new Response(originalText, {
            headers: {
              'Content-Type': 'application/json; charset=utf-8',
              'Cache-Control': 'no-store',
              'Cross-Origin-Resource-Policy': 'same-origin'
            }
          })
        case '/host/save': {
          if (request.method !== 'POST') {
            return new Response(null, { status: 405, headers: { 'Cache-Control': 'no-store' } })
          }
          if (isExplicitCrossOrigin(request, expectedOrigin)) {
            return new Response('Forbidden origin', { status: 403, headers: { 'Cache-Control': 'no-store' } })
          }
          savedText = await request.text()
          return new Response('ok', { headers: { 'Cache-Control': 'no-store' } })
        }
        case '/host/saved':
          if (isExplicitCrossOrigin(request, expectedOrigin)) {
            return new Response('Forbidden origin', { status: 403, headers: { 'Cache-Control': 'no-store' } })
          }
          return new Response(savedText, {
            headers: {
              'Content-Type': 'text/plain; charset=utf-8',
              'Cache-Control': 'no-store',
              'Cross-Origin-Resource-Policy': 'same-origin'
            }
          })
        case '/host/reset': {
          if (request.method !== 'POST') {
            return new Response(null, { status: 405, headers: { 'Cache-Control': 'no-store' } })
          }
          if (isExplicitCrossOrigin(request, expectedOrigin)) {
            return new Response('Forbidden origin', { status: 403, headers: { 'Cache-Control': 'no-store' } })
          }
          savedText = originalText
          return new Response('ok', { headers: { 'Cache-Control': 'no-store' } })
        }
        default:
          return new Response(null, { status: 404, headers: { 'Cache-Control': 'no-store' } })
      }
    }
  })

  return {
    server,
    url: server.url.href,
    originalText,
    fixturePath: fixture.path,
    fixtureSha256: fixture.sha256,
    sourceKind,
    savedText() {
      return savedText
    },
    stop() {
      server.stop(true)
    }
  }
}
