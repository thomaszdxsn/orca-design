import { resolveAbSelectionScope } from './ab-review'
import { mountAbCandidateReview, type AbReviewControls } from './ab-review-ui'
import { buildGenerationRequest } from './brief'
import { mountCandidateApply, type CandidateApplyControls } from './candidate-ui'
import { mountSavedVersionCompare } from './compare-ui'
import { mountComponentMappingPicker, type ComponentMappingSource } from './component-mapping-ui'
import { mountDesignSystemPicker, designSystemStyleText } from './design-system-ui'
import {
  applyBadgeAppearanceEdit,
  applyCardLayoutEdit,
  applyCopyEdit,
  applyTextAppearanceEdit,
  describeSelectionTarget,
  findElement,
  findScreen,
  hasImageNodes,
  navigate,
  serializeDesignDocument,
  verifyDesignDocumentImages,
  type DesignDocument
} from './document'
import { sha256Hex } from './export'
import { mountSavedDesignExport } from './export-ui'
import { mountReviewFeedback } from './feedback-ui'
import { parseAndVerifyImportText, saveImportedPrototype } from './import'
import {
  assessInlineDraftRecovery,
  badgePatchFromDraft,
  cardPatchFromDraft,
  inlineDraftTargetId,
  isInlineDraftModified,
  mountSelectionInspector,
  rebaseInlineDraftForRecovery,
  textPatchFromDraft,
  type InlineDraft,
  type InlineDraftRecoveryStatus
} from './inspector-ui'
import { prototypeStyles, renderDesignTokenCss, renderScreenHtml } from './render'
import { CopySuggestions, type CopyPreview } from './suggestion'
import {
  commitBadgeAppearanceEdit,
  commitCardLayoutEdit,
  commitCopyEdit,
  commitTextAppearanceEdit,
  decodeAndVerifyBuffer,
  decodeBuffer,
  errorCode,
  start,
  type CopyBuffer
} from './sync'

document.body.style.margin = '0'
const style = document.createElement('style')
style.textContent = `${prototypeStyles}
/* --- Canvas-First Studio Chrome & Responsive Layout (0.12.0) --- */
:root {
  --od-ui-bg: var(--orca-background, #ffffff);
  --od-ui-card: var(--orca-card, #ffffff);
  --od-ui-fg: var(--orca-foreground, #0f172a);
  --od-ui-muted: var(--orca-muted-foreground, #64748b);
  --od-ui-border: var(--orca-border, #e2e8f0);
  --od-ui-input: var(--orca-input, #cbd5e1);
  --od-ui-primary: var(--orca-primary, #2563eb);
  --od-ui-primary-fg: var(--orca-primary-foreground, #ffffff);
  --od-ui-ring: var(--orca-ring, #2563eb);
  --od-ui-destructive: var(--orca-destructive, #b91c1c);
  --od-ui-destructive-fg: var(--orca-destructive-foreground, #ffffff);
}
@media (prefers-color-scheme: dark) {
  :root {
    --od-ui-bg: var(--orca-background, #0f172a);
    --od-ui-card: var(--orca-card, #111827);
    --od-ui-fg: var(--orca-foreground, #f8fafc);
    --od-ui-muted: var(--orca-muted-foreground, #94a3b8);
    --od-ui-border: var(--orca-border, #334155);
    --od-ui-input: var(--orca-input, #475569);
    --od-ui-primary: var(--orca-primary, #3b82f6);
    --od-ui-primary-fg: var(--orca-primary-foreground, #ffffff);
    --od-ui-ring: var(--orca-ring, #60a5fa);
  }
}
html, body {
  height: 100%;
  overflow: hidden;
  color: var(--od-ui-fg);
  background: var(--od-ui-bg);
}
input, select, textarea, button.commit {
  border-color: var(--od-ui-input);
  background: var(--od-ui-bg);
  color: var(--od-ui-fg);
}
button.commit {
  background: color-mix(in srgb, var(--od-ui-fg) 5%, var(--od-ui-bg));
  border-color: var(--od-ui-border);
}
button.commit[aria-pressed="true"] {
  background: var(--od-ui-primary);
  color: var(--od-ui-primary-fg);
  border-color: transparent;
}
.shell {
  height: 100vh;
  min-height: 100%;
  display: flex;
  flex-direction: column;
  overflow: hidden;
  background: color-mix(in srgb, var(--od-ui-fg) 3.5%, var(--od-ui-bg));
}
.chrome {
  flex-shrink: 0;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px 12px;
  flex-wrap: wrap;
  padding: 8px 16px;
  min-height: 48px;
  background: var(--od-ui-card);
  border-bottom: 1px solid var(--od-ui-border);
  z-index: 20;
  box-sizing: border-box;
}
.chrome-lead {
  display: flex;
  align-items: center;
  gap: 8px;
  flex: 1 1 200px;
  min-width: 0;
  max-width: 100%;
  flex-wrap: nowrap;
}
.chrome-doc-name {
  display: block;
  font-size: 13.5px;
  font-weight: 600;
  letter-spacing: -0.01em;
  min-width: 0;
  max-width: 100%;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.chrome-tabs {
  display: flex;
  align-items: center;
  gap: 4px;
  padding: 2px;
  border-radius: 8px;
  background: color-mix(in srgb, var(--od-ui-fg) 5%, transparent);
  flex: 0 0 auto;
  max-width: 100%;
  flex-wrap: wrap;
}
.chrome-tab {
  font: inherit;
  font-size: 12.5px;
  font-weight: 500;
  padding: 4px 10px;
  border: 1px solid transparent;
  border-radius: 6px;
  background: transparent;
  color: var(--od-ui-muted);
  cursor: pointer;
}
.chrome-tab:hover {
  color: var(--od-ui-fg);
}
.chrome-tab[aria-current="page"] {
  font-weight: 600;
  background: var(--od-ui-bg);
  color: var(--od-ui-fg);
  border-color: color-mix(in srgb, var(--od-ui-fg) 34%, var(--od-ui-border));
  box-shadow: 0 1px 2px color-mix(in srgb, var(--od-ui-fg) 12%, transparent);
}
.chrome-tab:focus-visible {
  outline: 2px solid var(--od-ui-ring);
  outline-offset: 1px;
}
.chrome-actions {
  display: flex;
  align-items: center;
  gap: 8px;
  flex: 0 0 auto;
  max-width: 100%;
  flex-wrap: wrap;
}
.mode-switch {
  display: inline-flex;
  align-items: center;
  padding: 2px;
  gap: 2px;
  border-radius: 8px;
  border: 1px solid var(--od-ui-border);
  background: color-mix(in srgb, var(--od-ui-fg) 4.5%, transparent);
}
.mode-btn {
  font: inherit;
  font-size: 12.5px;
  font-weight: 500;
  padding: 4px 10px;
  border: 0;
  border-radius: 6px;
  background: transparent;
  color: var(--od-ui-muted);
  cursor: pointer;
}
.mode-btn[aria-pressed="true"] {
  background: var(--od-ui-primary);
  color: var(--od-ui-primary-fg);
  box-shadow: 0 1px 2px rgba(15, 23, 42, 0.12);
}
.mode-btn:disabled {
  opacity: 0.5;
  cursor: not-allowed;
}
.toolbar-btn {
  font: inherit;
  font-size: 12.5px;
  font-weight: 500;
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 5px 11px;
  border-radius: 7px;
  border: 1px solid var(--od-ui-border);
  background: var(--od-ui-bg);
  color: var(--od-ui-fg);
  cursor: pointer;
}
.toolbar-btn:hover:not(:disabled) {
  background: color-mix(in srgb, var(--od-ui-fg) 5%, var(--od-ui-bg));
}
.toolbar-btn[aria-expanded="true"] {
  background: color-mix(in srgb, var(--od-ui-primary) 12%, var(--od-ui-bg));
  border-color: color-mix(in srgb, var(--od-ui-primary) 50%, var(--od-ui-border));
  color: var(--od-ui-fg);
}
.toolbar-btn:disabled {
  opacity: 0.5;
  cursor: not-allowed;
}
.toolbar-dot {
  width: 7px;
  height: 7px;
  border-radius: 999px;
  background: var(--od-ui-primary);
}
.toolbar-dot[hidden] {
  display: none;
}

/* Global Banner */
.banner-bar {
  flex-shrink: 0;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  flex-wrap: wrap;
  padding: 8px 16px;
  background: var(--od-ui-destructive);
  color: var(--od-ui-destructive-fg);
  font-size: 13px;
}
.banner-bar[data-tone="info"] {
  background: color-mix(in srgb, var(--od-ui-primary) 10%, var(--od-ui-card));
  color: var(--od-ui-fg);
  border-bottom: 1px solid color-mix(in srgb, var(--od-ui-primary) 26%, var(--od-ui-border));
}
.banner-bar[hidden] {
  display: none;
}
.banner-bar p {
  margin: 0;
}
.banner-actions {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
}
.stage [data-role="open-error"] {
  margin: 24px;
  max-width: 42em;
  font-size: 13px;
  line-height: 1.5;
  color: var(--od-ui-fg);
  white-space: pre-wrap;
}

/* Workspace: Canvas + In-Place Inspector + On-Demand Overlay Sheets */
.workspace {
  flex: 1;
  min-height: 0;
  display: flex;
  position: relative;
  overflow: hidden;
}
.stage-wrap {
  flex: 1;
  min-width: 0;
  min-height: 0;
  display: flex;
  flex-direction: column;
  overflow: hidden;
  position: relative;
}
.pick-tip {
  flex-shrink: 0;
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 8px;
  padding: 6px 16px;
  font-size: 12.5px;
  background: color-mix(in srgb, var(--od-ui-primary) 9%, var(--od-ui-card));
  color: var(--od-ui-fg);
  border-bottom: 1px solid color-mix(in srgb, var(--od-ui-primary) 24%, var(--od-ui-border));
}
.pick-tip[hidden] {
  display: none;
}
main.stage {
  flex: 1;
  min-height: 0;
  padding: 24px;
  display: grid;
  place-items: start center;
  overflow: auto;
  box-sizing: border-box;
}
main.stage[data-mode="pick"] .artboard--v2 .is-pick-hover:not(.is-selected),
main.stage[data-mode="pick"] .artboard:not(.artboard--v2) .is-pick-hover:not(.is-selected) {
  outline: 1.5px dashed color-mix(in srgb, var(--od-ui-ring) 72%, transparent);
  outline-offset: 2px;
}
main.stage[data-mode="pick"] .artboard--v2 .is-selected,
main.stage[data-mode="pick"] .artboard:not(.artboard--v2) .is-selected {
  outline: 2px solid var(--od-ui-ring);
  outline-offset: 2px;
}
main.stage[data-mode="pick"] .artboard--v2 > .od-node.is-pick-hover:not(.is-selected),
main.stage[data-mode="pick"] .artboard--v2 > .od-node.is-selected {
  outline-offset: -2px;
}
main.stage[data-mode="pick"] .artboard--v2 [data-element-id]:focus-visible,
main.stage[data-mode="pick"] .artboard:not(.artboard--v2) [data-element-id]:focus-visible {
  outline: 2px solid var(--od-ui-ring);
  outline-offset: 2px;
  box-shadow: 0 0 0 4px color-mix(in srgb, var(--od-ui-ring) 22%, transparent);
}
main.stage[data-mode="pick"] .od-text > [data-pick-text] {
  padding-block: 0.25em;
}

/* In-Place Inspector (Docked right on desktop, fixed bottom sheet on narrow windows) */
.inspector {
  width: 332px;
  flex-shrink: 0;
  display: flex;
  flex-direction: column;
  background: var(--od-ui-card);
  color: var(--od-ui-fg);
  border-inline-start: 1px solid var(--od-ui-border);
  box-shadow: -4px 0 18px rgba(15, 23, 42, 0.06);
  z-index: 30;
  min-height: 0;
}
.inspector[hidden] {
  display: none;
}
.opinion-layer {
  position: absolute;
  inset: 0;
  pointer-events: none;
  z-index: 25;
}
.opinion-layer[hidden] {
  display: none;
}
.opinion-trigger,
.opinion-popup {
  pointer-events: auto;
  position: absolute;
}
.opinion-trigger {
  font: inherit;
  font-size: 12px;
  font-weight: 600;
  line-height: 1.2;
  padding: 4px 8px;
  border-radius: 999px;
  border: 1px solid var(--od-ui-border);
  background: var(--od-ui-card);
  color: var(--od-ui-fg);
  box-shadow: 0 1px 4px rgba(15, 23, 42, 0.12);
  cursor: pointer;
}
.opinion-trigger[hidden] {
  display: none;
}
.opinion-trigger:hover,
.opinion-trigger:focus-visible {
  outline: 2px solid var(--od-ui-ring);
  outline-offset: 1px;
}
.opinion-popup {
  width: min(280px, calc(100% - 16px));
  max-height: min(360px, 70%);
  display: flex;
  flex-direction: column;
  overflow: hidden;
  box-sizing: border-box;
  padding: 8px 10px;
  border-radius: 10px;
  border: 1px solid var(--od-ui-border);
  background: var(--od-ui-card);
  color: var(--od-ui-fg);
  box-shadow: 0 10px 28px rgba(15, 23, 42, 0.16);
}
.opinion-popup[hidden] {
  display: none;
}
.opinion-popup-head {
  flex-shrink: 0;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  margin: 0 0 4px;
  padding: 0 0 6px;
  border-bottom: 1px solid color-mix(in srgb, var(--od-ui-border) 70%, transparent);
}
.opinion-popup-head strong {
  font-size: 13px;
  white-space: nowrap;
}
.opinion-popup-head [data-role="opinion-cancel"] {
  padding: 4px 10px;
  font-size: 12px;
  flex-shrink: 0;
}
.opinion-target {
  flex-shrink: 0;
  margin: 0 0 6px;
  font-size: 11.5px;
  line-height: 1.35;
  color: var(--od-ui-muted, #475569);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.opinion-popup [data-role="opinion-form"] {
  flex: 1 1 auto;
  min-height: 0;
  overflow-y: auto;
  overscroll-behavior: contain;
}
.opinion-popup [data-inspector="request-pane"] {
  display: flex;
  flex-direction: column;
  gap: 6px;
}
.opinion-popup [data-inspector="request-hint"] {
  margin: 0;
  font-size: 11.5px;
  line-height: 1.35;
}
.opinion-popup .inspector-alert {
  padding: 6px 8px;
  gap: 5px;
}
.opinion-popup .inspector-alert-text {
  font-size: 11.5px;
  line-height: 1.35;
}
.opinion-popup .field-block {
  gap: 3px;
}
.opinion-popup .field-label {
  font-size: 11.5px;
  line-height: 1.25;
}
.opinion-popup [data-inspector="request-intent"] {
  min-height: 44px;
  height: 48px;
  padding: 6px 8px;
  font-size: 12.5px;
  line-height: 1.35;
  resize: vertical;
  box-sizing: border-box;
}
.opinion-popup [data-inspector="request-save"] {
  padding: 6px 12px;
  font-size: 12.5px;
}
.opinion-popup [data-inspector="request-status"] {
  font-size: 11.5px;
  line-height: 1.4;
}
.opinion-popup[data-compact="true"] {
  padding: 6px 8px;
}
.opinion-popup[data-compact="true"] .opinion-popup-head {
  margin-bottom: 3px;
  padding-bottom: 4px;
}
.opinion-popup[data-compact="true"] .opinion-target {
  margin-bottom: 4px;
}
.opinion-popup[data-compact="true"] [data-inspector="request-pane"] {
  gap: 4px;
}
.opinion-popup[data-compact="true"] [data-inspector="request-hint"] {
  font-size: 11px;
  line-height: 1.3;
}
.opinion-popup[data-compact="true"] [data-inspector="request-intent"] {
  min-height: 32px;
  height: 34px;
  padding: 5px 8px;
}
.opinion-popup[data-compact="true"] [data-inspector="request-save"] {
  padding: 5px 10px;
  font-size: 12px;
}
.opinion-popup .inspector-section {
  padding: 0;
}
.inspector-head {
  flex-shrink: 0;
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 8px;
  padding: 12px 16px 10px;
  border-bottom: 1px solid var(--od-ui-border);
}
.inspector-title-group {
  display: flex;
  flex-direction: column;
  gap: 2px;
  min-width: 0;
  flex: 1;
  overflow: hidden;
}
.inspector-title {
  font-size: 14px;
  font-weight: 600;
  line-height: 1.3;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.inspector-sub {
  font-size: 12px;
  color: var(--od-ui-muted);
}
.inspector-path {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 2px 4px;
  margin-top: 6px;
  max-width: 100%;
}
.inspector-path[hidden] {
  display: none;
}
.inspector-path-btn {
  font: inherit;
  font-size: 11.5px;
  line-height: 1.3;
  padding: 2px 6px;
  border-radius: 4px;
  border: 1px solid var(--od-ui-border);
  background: color-mix(in srgb, var(--od-ui-fg) 4%, var(--od-ui-bg));
  color: var(--od-ui-fg);
  cursor: pointer;
  max-width: min(100%, 12em);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.inspector-path-btn:hover,
.inspector-path-btn:focus-visible {
  background: color-mix(in srgb, var(--od-ui-primary) 12%, var(--od-ui-bg));
  border-color: color-mix(in srgb, var(--od-ui-primary) 40%, var(--od-ui-border));
}
.inspector-path-sep {
  font-size: 11px;
  color: var(--od-ui-muted);
}
.inspector-path-current {
  font-size: 11.5px;
  font-weight: 600;
  line-height: 1.3;
  max-width: min(100%, 12em);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.inspector-head-actions {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  flex-shrink: 0;
}
.inspector-ab-btn {
  font: inherit;
  font-size: 11.5px;
  font-weight: 500;
  line-height: 1.2;
  padding: 4px 8px;
  border-radius: 6px;
  border: 1px solid var(--od-ui-border);
  background: var(--od-ui-bg);
  color: var(--od-ui-fg);
  cursor: pointer;
  white-space: nowrap;
}
.inspector-ab-btn:hover:not(:disabled) {
  background: color-mix(in srgb, var(--od-ui-primary) 10%, var(--od-ui-bg));
  border-color: color-mix(in srgb, var(--od-ui-primary) 42%, var(--od-ui-border));
}
.inspector-ab-btn:disabled {
  opacity: 0.45;
  cursor: not-allowed;
}
.icon-btn {
  font: inherit;
  font-size: 18px;
  line-height: 1;
  width: 28px;
  height: 28px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  border-radius: 6px;
  border: 1px solid transparent;
  background: transparent;
  color: var(--od-ui-muted);
  cursor: pointer;
  flex-shrink: 0;
}
.icon-btn:hover {
  background: color-mix(in srgb, var(--od-ui-fg) 7%, transparent);
  color: var(--od-ui-fg);
}
.inspector-tabs {
  flex-shrink: 0;
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 4px;
  padding: 8px 16px;
  border-bottom: 1px solid var(--od-ui-border);
  background: color-mix(in srgb, var(--od-ui-fg) 2.5%, var(--od-ui-card));
}
.inspector-tab {
  font: inherit;
  font-size: 12.5px;
  font-weight: 500;
  padding: 6px 10px;
  border: 1px solid transparent;
  border-radius: 6px;
  background: transparent;
  color: var(--od-ui-muted);
  cursor: pointer;
}
.inspector-tab[aria-selected="true"] {
  background: var(--od-ui-bg);
  color: var(--od-ui-fg);
  border-color: var(--od-ui-border);
  box-shadow: 0 1px 2px rgba(15, 23, 42, 0.06);
}
.inspector-body {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  padding: 16px;
}
.inspector-section {
  display: flex;
  flex-direction: column;
  gap: 14px;
}
[data-inspector="request-pane"] {
  display: flex;
  flex-direction: column;
  gap: 10px;
}
[data-inspector="request-hint"] {
  margin: 0;
}
[data-inspector="request-hint"][hidden] {
  display: none;
}
.request-banner [data-inspector="request-status"]:not(:empty) {
  margin-top: 4px;
}
.request-banner [data-inspector="request-hint"][hidden] + [data-inspector="request-status"]:not(:empty) {
  margin-top: 0;
}
.inspector-section[hidden],
.inspector-group[hidden],
.inspector-empty[hidden],
.inspector-footer[hidden],
.inspector-alert[hidden],
.inspector-verify[hidden],
.inspector-path[hidden],
.inspector button[hidden] {
  display: none;
}
.inspector-group {
  display: flex;
  flex-direction: column;
  gap: 12px;
}
.field-block {
  display: flex;
  flex-direction: column;
  gap: 6px;
}
.field-label {
  font-size: 12px;
  font-weight: 500;
  color: var(--od-ui-muted);
}
.field-check {
  display: flex;
  align-items: center;
  gap: 8px;
}
.field-check .field-label {
  margin: 0;
}
.field-check input {
  margin: 0;
}
.seg-group {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 4px;
  padding: 3px;
  border-radius: 8px;
  border: 1px solid var(--od-ui-border);
  background: color-mix(in srgb, var(--od-ui-fg) 4%, transparent);
}
.seg-btn {
  position: relative;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 4px;
  font: inherit;
  font-size: 12.5px;
  font-weight: 400;
  padding: 4px 8px;
  border: 1px solid transparent;
  border-radius: 6px;
  background: transparent;
  color: var(--od-ui-muted);
  cursor: pointer;
}
.seg-btn:hover:not(:disabled):not([aria-pressed="true"]) {
  color: var(--od-ui-fg);
  background: color-mix(in srgb, var(--od-ui-fg) 5%, transparent);
}
.seg-btn[aria-pressed="true"] {
  font-weight: 700;
  background: color-mix(in srgb, var(--od-ui-fg) 13%, var(--od-ui-bg));
  color: var(--od-ui-fg);
  border-color: color-mix(in srgb, var(--od-ui-fg) 56%, var(--od-ui-border));
  box-shadow: 0 1px 2px color-mix(in srgb, var(--od-ui-fg) 14%, transparent);
}
.seg-btn:focus-visible {
  outline: 2px solid var(--od-ui-ring);
  outline-offset: 1px;
  z-index: 1;
}
.seg-btn:disabled {
  opacity: 0.5;
  cursor: not-allowed;
}
.inspector-empty {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 10px;
  padding: 12px;
  border-radius: 8px;
  border: 1px solid var(--od-ui-border);
  background: color-mix(in srgb, var(--od-ui-fg) 3%, transparent);
}
.inspector-footer {
  flex-shrink: 0;
  display: flex;
  flex-direction: column;
  gap: 10px;
  padding: 12px 16px;
  border-top: 1px solid var(--od-ui-border);
  background: var(--od-ui-card);
}
.inspector-actions {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
}
.inspector-status {
  margin: 0;
  font-size: 12.5px;
  line-height: 1.45;
  color: var(--od-ui-muted);
}
.inspector-status[data-tone="danger"] {
  color: var(--od-ui-destructive);
  font-weight: 500;
}
.inspector-status[data-tone="success"] {
  color: #15803d;
}
.inspector-alert {
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding: 10px 12px;
  border-radius: 8px;
  border: 1px solid color-mix(in srgb, #b45309 38%, var(--od-ui-border));
  background: color-mix(in srgb, #b45309 9%, var(--od-ui-card));
}
.inspector-alert-text {
  margin: 0;
  font-size: 12.5px;
  line-height: 1.45;
}
.inspector-verify {
  display: flex;
  flex-direction: column;
  gap: 6px;
}
.file-chip {
  display: flex;
  flex-direction: column;
  gap: 4px;
  font-size: 12px;
  font-weight: 500;
}
.btn-primary,
.btn-secondary {
  font: inherit;
  font-size: 12.5px;
  font-weight: 500;
  padding: 6px 12px;
  border-radius: 7px;
  cursor: pointer;
}
.btn-primary {
  border: 1px solid transparent;
  background: var(--od-ui-primary);
  color: var(--od-ui-primary-fg);
}
.btn-secondary {
  border: 1px solid var(--od-ui-border);
  background: var(--od-ui-bg);
  color: var(--od-ui-fg);
}
.btn-primary:disabled,
.btn-secondary:disabled {
  opacity: 0.45;
  cursor: not-allowed;
}

/* On-Demand Workspace Overlay Sheets (Candidate Apply & More Tools) */
.tool-sheet {
  position: absolute;
  inset: 0;
  z-index: 40;
  display: flex;
  flex-direction: column;
  background: color-mix(in srgb, var(--od-ui-fg) 2.5%, var(--od-ui-bg));
  color: var(--od-ui-fg);
  overflow: hidden;
}
.tool-sheet[hidden] {
  display: none;
}
.sheet-header {
  flex-shrink: 0;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  flex-wrap: wrap;
  padding: 10px 16px;
  background: var(--od-ui-card);
  border-bottom: 1px solid var(--od-ui-border);
}
.sheet-title-row {
  display: flex;
  align-items: center;
  gap: 12px;
  flex-wrap: wrap;
}
.sheet-title {
  margin: 0;
  font-size: 14px;
  font-weight: 600;
}
.sheet-tabs {
  display: flex;
  align-items: center;
  gap: 4px;
  flex-wrap: wrap;
}
.sheet-tab {
  font: inherit;
  font-size: 12.5px;
  font-weight: 500;
  padding: 5px 11px;
  border: 1px solid transparent;
  border-radius: 6px;
  background: transparent;
  color: var(--od-ui-muted);
  cursor: pointer;
}
.sheet-tab[aria-selected="true"] {
  background: var(--od-ui-bg);
  color: var(--od-ui-fg);
  border-color: var(--od-ui-border);
  box-shadow: 0 1px 2px rgba(15, 23, 42, 0.06);
}
.sheet-body {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  padding: 16px;
}
.sheet-panel {
  max-width: 1180px;
  margin-inline: auto;
  display: grid;
  gap: 16px;
}
[data-role="candidate-sheet"] .sheet-body {
  overflow: hidden;
  display: flex;
  flex-direction: column;
}
[data-role="candidate-sheet"] .sheet-panel {
  flex: 1;
  min-height: 0;
  max-width: 1400px;
  width: 100%;
  display: flex;
  flex-direction: column;
}
[data-role="candidate-sheet"] .import-pane > h2:first-child {
  display: none;
}
[data-role="candidate-sheet"] .import-pane {
  flex: 1;
  min-height: 0;
  display: flex;
  flex-direction: column;
  overflow: hidden;
}
[data-role="candidate-sheet"] .candidate-toolbar {
  flex-shrink: 0;
  display: grid;
  gap: 8px;
}
[data-role="candidate-sheet"] .candidate-loaded-file {
  margin: 0;
  font-size: 12.5px;
  font-weight: 500;
  color: var(--od-ui-fg);
}
[data-role="candidate-sheet"] [data-candidate="preview"] {
  flex: 1;
  min-height: 0;
  display: flex;
  flex-direction: column;
  gap: 8px;
  overflow: hidden;
}
[data-role="candidate-sheet"] [data-candidate="preview"][hidden] {
  display: none;
}
[data-role="candidate-sheet"] [data-candidate="preview-scroll"] {
  flex: 1;
  min-height: 0;
  overflow: auto;
}
[data-role="candidate-sheet"] .stage.import-stage {
  padding: 12px;
}
/* Selection-Scoped A/B Candidate Review Sheet */
.sr-only {
  position: absolute;
  width: 1px;
  height: 1px;
  padding: 0;
  margin: -1px;
  overflow: hidden;
  clip: rect(0, 0, 0, 0);
  white-space: nowrap;
  border: 0;
}
[data-role="ab-review-sheet"] .sheet-header {
  padding: 8px 14px;
  gap: 8px;
}
[data-role="ab-review-sheet"] .ab-scope-badge {
  font-size: 12px;
  color: var(--od-ui-muted);
  padding: 2px 9px;
  border-radius: 999px;
  border: 1px solid var(--od-ui-border);
  background: color-mix(in srgb, var(--od-ui-fg) 4%, var(--od-ui-bg));
  max-width: min(56vw, 480px);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
[data-role="ab-review-sheet"] .sheet-body {
  overflow: hidden;
  display: flex;
  flex-direction: column;
  padding: 10px 14px;
}
[data-role="ab-review-sheet"] .sheet-panel {
  flex: 1;
  min-height: 0;
  max-width: 1440px;
  width: 100%;
  display: flex;
  flex-direction: column;
}
.ab-pane {
  flex: 1;
  min-height: 0;
  display: flex;
  flex-direction: column;
  gap: 8px;
  overflow: hidden;
  border: 1px solid var(--od-ui-border);
  border-radius: 10px;
  background: var(--od-ui-card);
}
.ab-toolbar {
  flex-shrink: 0;
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding: 10px 12px 8px;
  border-bottom: 1px solid var(--od-ui-border);
  background: color-mix(in srgb, var(--od-ui-fg) 2%, var(--od-ui-card));
}
.ab-guard {
  padding: 8px 10px;
  border-radius: 8px;
  font-size: 12.5px;
  line-height: 1.45;
  border: 1px solid color-mix(in srgb, #b45309 40%, var(--od-ui-border));
  background: color-mix(in srgb, #b45309 10%, var(--od-ui-card));
  color: var(--od-ui-fg);
}
.ab-guard[hidden] {
  display: none;
}
.ab-loaders {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 8px;
}
.ab-loader-card {
  display: flex;
  flex-direction: column;
  gap: 4px;
  padding: 7px 9px;
  border-radius: 8px;
  border: 1px solid var(--od-ui-border);
  background: var(--od-ui-bg);
  min-width: 0;
}
.ab-loader-head {
  display: flex;
  align-items: center;
  gap: 6px;
  min-width: 0;
}
.ab-slot-tag {
  font-size: 12px;
  font-weight: 600;
  color: var(--od-ui-fg);
  flex-shrink: 0;
}
.ab-loaded-name {
  flex: 1 1 auto;
  font-size: 11.5px;
  color: var(--od-ui-muted);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  min-width: 0;
}
.ab-loaded-name[hidden] {
  display: none;
}
.ab-file-label {
  position: relative;
  display: inline-flex;
  align-items: center;
  flex-shrink: 0;
  margin-left: auto;
  min-width: 0;
  cursor: pointer;
}
.ab-file-input {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  margin: 0;
  padding: 0;
  opacity: 0;
  cursor: pointer;
  font-size: 0;
  color: transparent;
}
.ab-file-action {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  font-size: 12px;
  font-weight: 500;
  line-height: 1.2;
  padding: 4px 9px;
  border-radius: 7px;
  border: 1px solid var(--od-ui-border);
  background: var(--od-ui-card);
  color: var(--od-ui-fg);
  white-space: nowrap;
  pointer-events: none;
}
.ab-file-label:focus-within .ab-file-action {
  outline: 2px solid var(--od-ui-ring);
  outline-offset: 1px;
}
.ab-file-label:has(.ab-file-input:disabled) {
  cursor: not-allowed;
}
.ab-file-input:disabled + .ab-file-action {
  opacity: 0.45;
}
.ab-slot-status {
  margin: 0;
  font-size: 11.5px;
  line-height: 1.35;
  color: var(--od-ui-muted);
  overflow-wrap: anywhere;
}
.ab-slot-status[data-tone="danger"] {
  color: var(--od-ui-destructive);
  font-weight: 500;
}
.ab-slot-status[data-tone="success"] {
  color: #15803d;
}

.ab-checks {
  margin: 0;
  padding: 0;
  list-style: none;
  display: flex;
  flex-wrap: wrap;
  gap: 3px 6px;
}
.ab-checks li {
  font-size: 11px;
  line-height: 1.3;
  color: var(--od-ui-muted);
  padding: 1px 6px;
  border-radius: 999px;
  border: 1px solid var(--od-ui-border);
}
.ab-checks li[data-state="passed"] {
  color: #15803d;
  border-color: color-mix(in srgb, #15803d 35%, var(--od-ui-border));
}
.ab-checks li[data-state="failed"] {
  color: var(--od-ui-destructive);
  font-weight: 500;
  border-color: color-mix(in srgb, var(--od-ui-destructive) 40%, var(--od-ui-border));
}
.ab-evidence-scope {
  margin: 0;
  font-size: 11px;
  line-height: 1.35;
  color: var(--od-ui-muted);
  flex-basis: 100%;
}
.ab-decision-heading {
  font-size: 12px;
  font-weight: 600;
  color: var(--od-ui-fg);
  flex-shrink: 0;
}
.ab-bar-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  flex-wrap: wrap;
}
.ab-view-controls {
  display: inline-flex;
  align-items: center;
  gap: 3px;
  padding: 2px;
  border-radius: 8px;
  border: 1px solid var(--od-ui-border);
  background: color-mix(in srgb, var(--od-ui-fg) 4%, transparent);
}
.ab-seg-btn {
  font: inherit;
  font-size: 12px;
  font-weight: 500;
  padding: 4px 10px;
  border: 0;
  border-radius: 6px;
  background: transparent;
  color: var(--od-ui-muted);
  cursor: pointer;
  white-space: nowrap;
}
.ab-seg-btn[aria-pressed="true"] {
  background: var(--od-ui-primary);
  color: var(--od-ui-primary-fg);
}
.ab-seg-btn[hidden] {
  display: none;
}
.ab-status {
  margin: 0;
  font-size: 12px;
  color: var(--od-ui-muted);
  flex: 1 1 200px;
  min-width: 0;
}
.ab-preview-scroll {
  flex: 1;
  min-height: 0;
  overflow: auto;
  padding: 0 12px 10px;
}
.ab-compare-grid {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: 12px;
}
.ab-compare-grid[data-view="split"]:not([data-narrow="true"]) {
  grid-template-columns: repeat(2, minmax(0, 1fr));
  align-items: start;
}
.ab-compare-col {
  display: flex;
  flex-direction: column;
  gap: 6px;
  min-width: 0;
  padding: 8px;
  border-radius: 9px;
  border: 1px solid var(--od-ui-border);
  background: color-mix(in srgb, var(--od-ui-fg) 2%, var(--od-ui-bg));
}
.ab-compare-col[data-chosen="true"] {
  border-color: var(--od-ui-primary);
  box-shadow: 0 0 0 1px var(--od-ui-primary);
}
.ab-compare-col[hidden] {
  display: none;
}
.ab-col-head {
  position: sticky;
  top: 0;
  z-index: 2;
  display: flex;
  flex-direction: column;
  gap: 4px;
  padding: 6px 8px;
  margin: -8px -8px 2px;
  border-radius: 8px 8px 0 0;
  border-bottom: 1px solid var(--od-ui-border);
  background: var(--od-ui-card);
}
.ab-col-title-row {
  display: flex;
  align-items: center;
  gap: 6px;
  min-width: 0;
}
.ab-col-badge {
  font-size: 12px;
  font-weight: 600;
  color: var(--od-ui-fg);
  flex-shrink: 0;
}
.ab-col-file {
  font-size: 11.5px;
  color: var(--od-ui-muted);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  min-width: 0;
  flex: 1;
}
.ab-chosen-pill {
  font-size: 11px;
  font-weight: 600;
  padding: 1px 7px;
  border-radius: 999px;
  background: var(--od-ui-primary);
  color: var(--od-ui-primary-fg);
  flex-shrink: 0;
}
.ab-chosen-pill[hidden] {
  display: none;
}
.ab-diff-list {
  margin: 0;
  padding-inline-start: 1.2em;
  font-size: 12px;
  line-height: 1.35;
  color: var(--od-ui-muted);
}
.ab-diff-list[hidden] {
  display: none;
}
.ab-stage {
  padding: 10px;
}
.ab-empty-stage {
  margin: 0;
  padding: 28px 16px;
  text-align: center;
  font-size: 12.5px;
  color: var(--od-ui-muted);
  border: 1px dashed var(--od-ui-border);
  border-radius: 8px;
  width: 100%;
  box-sizing: border-box;
}
.ab-footer {
  flex-shrink: 0;
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding: 10px 12px;
  border-top: 1px solid var(--od-ui-border);
  background: var(--od-ui-card);
}
.ab-decision-row {
  display: flex;
  align-items: center;
  gap: 10px;
  flex-wrap: wrap;
}
.ab-decision-fieldset {
  margin: 0;
  padding: 0;
  border: 0;
  display: inline-flex;
  align-items: center;
  gap: 6px;
  flex-shrink: 0;
}
.ab-choice-option {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  padding: 4px 10px;
  border-radius: 7px;
  border: 1px solid var(--od-ui-border);
  background: var(--od-ui-bg);
  font-size: 12.5px;
  font-weight: 500;
  cursor: pointer;
  user-select: none;
}
.ab-choice-option:has(input:checked) {
  border-color: var(--od-ui-primary);
  background: color-mix(in srgb, var(--od-ui-primary) 12%, var(--od-ui-bg));
  color: var(--od-ui-fg);
}
.ab-choice-option:has(input:disabled) {
  opacity: 0.5;
  cursor: not-allowed;
}
.ab-choice-option:has(input:focus-visible) {
  outline: 2px solid var(--od-ui-ring);
  outline-offset: 1px;
}
.ab-choice-option input {
  margin: 0;
}
.ab-rationale-wrap {
  display: flex;
  align-items: center;
  gap: 6px;
  flex: 1 1 220px;
  min-width: 0;
}
.ab-rationale-label {
  font-size: 12px;
  font-weight: 500;
  color: var(--od-ui-muted);
  white-space: nowrap;
  flex-shrink: 0;
}
.ab-rationale-input {
  flex: 1 1 auto;
  min-width: 0;
  font: inherit;
  font-size: 12.5px;
  padding: 4px 8px;
  border-radius: 6px;
  border: 1px solid var(--od-ui-input);
  background: var(--od-ui-bg);
  color: var(--od-ui-fg);
}
.ab-action-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  flex-wrap: wrap;
}
.ab-decision-summary {
  margin: 0;
  font-size: 12px;
  line-height: 1.4;
  color: var(--od-ui-muted);
  flex: 1 1 200px;
  min-width: 0;
  overflow-wrap: anywhere;
}
.ab-action-btns {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  flex-shrink: 0;
}
@media (max-width: 700px) {
  [data-role="ab-review-sheet"] .sheet-body {
    padding: 6px 8px;
  }
  .ab-toolbar {
    padding: 7px 9px 6px;
    gap: 6px;
  }
  .ab-loader-card {
    padding: 5px 7px;
  }
  .ab-preview-scroll {
    padding: 0 8px 8px;
  }
  .ab-footer {
    padding: 7px 9px;
    gap: 6px;
  }
  .ab-rationale-wrap {
    flex-basis: 100%;
  }
}
.chrome[data-candidate-open="true"] .chrome-tabs,
.chrome[data-candidate-open="true"] .mode-switch {
  opacity: 0.45;
}
.sheet-panel[hidden] {
  display: none;
}
.sheet-panel .import-pane {
  border: 1px solid var(--od-ui-border);
  border-radius: 10px;
  padding: 16px;
  gap: 10px;
  background: var(--od-ui-card);
}

.pick-heading {
  border: 0;
  padding: 0;
  color: inherit;
  background: transparent;
  font: inherit;
  text-align: start;
  cursor: pointer;
}
.pick-heading.is-selected { outline: 2px solid var(--od-ui-ring); outline-offset: 2px; }
.copy-preview { margin: 0; }
.copy-preview dd {
  margin: 0 0 8px;
  padding: 6px 8px;
  border-inline-start: 2px solid var(--od-ui-border);
  white-space: pre-wrap;
  overflow-wrap: anywhere;
}
.compare-report {
  margin: 0;
  padding-inline-start: 1.2em;
  white-space: pre-wrap;
  overflow-wrap: anywhere;
}

/* Narrow viewport: canvas and inspector share column space; inspector is in-flow, not an overlay */
@media (max-width: 859px) {
  .chrome {
    padding: 8px 12px;
    gap: 8px;
  }
  main.stage {
    padding: 16px 12px;
  }
  .workspace {
    flex-direction: column;
  }
    .inspector {
      width: auto;
      max-height: 54vh;
      overflow: hidden;
      border-inline-start: 0;
      border-top: 1px solid var(--od-ui-border);
      border-radius: 14px 14px 0 0;
      box-shadow: 0 -10px 28px rgba(15, 23, 42, 0.16);
    }
    .banner-bar[data-tone="danger"]:not([hidden]):has([data-role="resume"]:not([hidden])) ~ .workspace .inspector[data-stale="true"] [data-inspector="props-footer"] .inspector-actions,
    .banner-bar[data-tone="danger"]:not([hidden]):has([data-role="resume"]:not([hidden])) ~ .workspace .inspector[data-stale="true"] [data-inspector="props-recover"],
    .banner-bar[data-tone="danger"]:not([hidden]):has([data-role="resume"]:not([hidden])) ~ .workspace .inspector[data-stale="true"] [data-inspector="props-resume"] {
      display: none;
    }
    .opinion-popup {
      width: min(260px, calc(100% - 12px));
      max-height: 42vh;
    }
}
@media (max-height: 460px), (max-width: 859px) and (max-height: 600px) {
  .inspector {
    overflow-x: hidden;
    overflow-y: auto;
  }
  .inspector-body {
    flex: 0 0 auto;
    overflow-y: visible;
  }
}
`
document.head.append(style)
const documentTokenStyle = document.createElement('style')
documentTokenStyle.setAttribute('data-role', 'document-tokens')
document.head.append(documentTokenStyle)
const designSystemStyle = document.createElement('style')
designSystemStyle.setAttribute('data-role', 'design-system-colors')
document.head.append(designSystemStyle)

const root = document.createElement('div')
root.className = 'shell'
root.innerHTML = `
  <header class="chrome">
    <div class="chrome-lead">
      <strong class="chrome-doc-name" data-role="doc-name"></strong>
    </div>
    <div class="chrome-tabs" data-role="screen-tabs" role="tablist" aria-label="画板切换"></div>
    <div class="chrome-actions">
      <div class="mode-switch" role="group" aria-label="交互模式">
        <button type="button" class="mode-btn" data-role="mode-preview" aria-pressed="true" disabled>预览</button>
        <button type="button" class="mode-btn" data-role="mode-pick" aria-pressed="false" disabled>点选</button>
      </div>
      <button type="button" class="toolbar-btn" data-role="open-candidate" aria-expanded="false" disabled>
        <span>应用候选</span>
        <span class="toolbar-dot" data-role="candidate-dot" hidden></span>
      </button>
      <button type="button" class="toolbar-btn" data-role="open-tools" aria-expanded="false">更多工具</button>
    </div>
  </header>
  <div class="banner-bar" data-role="banner-bar" hidden>
    <p data-role="banner"></p>
    <div class="banner-actions">
      <button type="button" class="btn-secondary" data-role="recover" hidden>基于最新版恢复草稿</button>
      <button type="button" class="btn-secondary" data-role="resume" hidden>从最新版重新开始编辑</button>
    </div>
  </div>
  <div class="workspace" data-role="workspace" data-inspector-open="false">
    <div class="stage-wrap" data-role="stage-wrap">
      <div class="pick-tip" data-role="pick-tip" hidden>
        <span>点选模式：点击，或按 Tab 聚焦并用 Enter/空格选中卡片、文案或按钮（已暂停跳转）</span>
      </div>
      <main class="stage" data-role="stage" data-mode="preview"></main>
      <div class="opinion-layer" data-role="opinion-layer" hidden>
        <button type="button" class="opinion-trigger" data-role="opinion-trigger" aria-expanded="false">提修改</button>
        <div class="opinion-popup" data-role="opinion-popup" role="dialog" aria-modal="true" aria-labelledby="opinion-popup-title" hidden>
          <div class="opinion-popup-head">
            <strong id="opinion-popup-title">提修改</strong>
            <button type="button" class="btn-secondary" data-role="opinion-cancel">取消</button>
          </div>
          <p class="opinion-target" data-role="opinion-target"></p>
          <div data-role="opinion-form"></div>
        </div>
      </div>
    </div>
    <section class="tool-sheet" data-role="candidate-sheet" aria-label="应用设计候选" hidden>
      <div class="sheet-header">
        <h2 class="sheet-title">应用设计候选</h2>
        <button type="button" class="btn-secondary" data-role="close-candidate">返回画布</button>
      </div>
      <div class="sheet-body">
        <div class="sheet-panel" data-role="candidate-container"></div>
      </div>
    </section>
    <section class="tool-sheet" data-role="ab-review-sheet" aria-label="A/B 候选评审" hidden>
      <div class="sheet-header">
        <div class="sheet-title-row">
          <h2 class="sheet-title">A/B 候选评审</h2>
          <span class="ab-scope-badge" data-ab="scope-badge" hidden></span>
        </div>
        <button type="button" class="btn-secondary" data-role="close-ab-review">返回画布</button>
      </div>
      <div class="sheet-body">
        <div class="sheet-panel" data-role="ab-review-container"></div>
      </div>
    </section>
    <section class="tool-sheet" data-role="tools-sheet" aria-label="更多工具" hidden>
      <div class="sheet-header">
        <div class="sheet-title-row">
          <h2 class="sheet-title">更多工具</h2>
          <div class="sheet-tabs" role="tablist" aria-label="工具分类">
            <button type="button" class="sheet-tab" role="tab" data-tools-tab="export" aria-selected="true">导出</button>
            <button type="button" class="sheet-tab" role="tab" data-tools-tab="compare" aria-selected="false">版本对比</button>
            <button type="button" class="sheet-tab" role="tab" data-tools-tab="feedback" aria-selected="false">评审反馈</button>
            <button type="button" class="sheet-tab" role="tab" data-tools-tab="system" aria-selected="false">配色与映射</button>
            <button type="button" class="sheet-tab" role="tab" data-tools-tab="advanced" aria-selected="false">高级</button>
          </div>
        </div>
        <button type="button" class="btn-secondary" data-role="close-tools">返回画布</button>
      </div>
      <div class="sheet-body">
        <div class="sheet-panel" data-tools-panel="export"></div>
        <div class="sheet-panel" data-tools-panel="compare" hidden></div>
        <div class="sheet-panel" data-tools-panel="feedback" hidden></div>
        <div class="sheet-panel" data-tools-panel="system" hidden></div>
        <div class="sheet-panel" data-tools-panel="advanced" hidden>
          <section class="import-pane" aria-labelledby="suggestion-heading">
            <h2 id="suggestion-heading">旧版手递文案建议（高级备用）</h2>
            <p class="hint">仅在不使用本地修改单或对话候选文件时作为备用：在画布点选标题或按钮后，手动复制最小请求给 agent 并粘贴严格 JSON。</p>
            <p class="hint" data-role="picked">在画布开启「点选」并选中标题或按钮后，可在此生成手递文案请求。</p>
            <label>
              修改意图
              <textarea data-role="intent" rows="2"></textarea>
            </label>
            <div class="import-actions">
              <button type="button" class="commit" data-role="suggest-request" disabled>生成文案请求</button>
              <button type="button" class="commit" data-role="suggest-copy" disabled>选中请求文本</button>
            </div>
            <label>
              手动复制到现有 agent（不会自动发送）
              <textarea data-role="suggest-out" rows="5" readonly></textarea>
            </label>
            <label>
              粘贴文案结果
              <textarea data-role="suggest-in" rows="4" placeholder="只粘贴一个 JSON 对象，不带代码围栏"></textarea>
            </label>
            <p class="import-status" data-role="suggest-status" role="status"></p>
            <dl class="copy-preview" data-role="copy-preview" hidden>
              <dt>原文</dt><dd data-role="before"></dd>
              <dt>建议文案</dt><dd data-role="after"></dd>
            </dl>
            <div class="import-actions">
              <button type="button" class="commit" data-role="suggest-preview" disabled>预览文案</button>
              <button type="button" class="commit" data-role="suggest-cancel" disabled>取消建议</button>
              <button type="button" class="commit" data-role="suggest-apply" disabled>应用文案</button>
              <button type="button" class="commit" data-role="suggest-undo" disabled>撤销最近 AI 文案</button>
            </div>
          </section>
          <section class="import-pane">
            <h2>从简报生成新原型（高级备用）</h2>
            <p class="hint">旧版手递入口（推荐直接在 Orca agent 会话用自然语言生成 .odesign）：把生成请求复制给你现有的 agent。本插件不发送任务、不读对话、不自动回传。另存为新文件，不会改当前稿。</p>
            <label>
              设计简报
              <textarea data-role="briefing" rows="4" placeholder="描述要生成的可点击原型"></textarea>
            </label>
            <div class="import-actions">
              <button type="button" class="commit" data-role="make-request">生成请求</button>
              <button type="button" class="commit" data-role="copy-request">复制请求</button>
            </div>
            <label>
              可复制的生成请求
              <textarea data-role="request" rows="8" readonly></textarea>
            </label>
            <label>
              粘贴结构化输出
              <textarea data-role="paste" rows="8" placeholder="只粘贴 .odesign JSON"></textarea>
            </label>
            <div class="import-actions">
              <button type="button" class="commit" data-role="preview-import">预览导入</button>
              <button type="button" class="commit" data-role="save-import" disabled>另存为新原型</button>
            </div>
            <p class="import-status" data-role="import-status" hidden></p>
            <p class="hint" data-role="import-screen" hidden></p>
            <div class="stage import-stage" data-role="import-stage" hidden></div>
          </section>
        </div>
      </div>
    </section>
  </div>
`
document.body.append(root)

const workspace = root.querySelector<HTMLElement>('[data-role="workspace"]')!
const bannerBar = root.querySelector<HTMLElement>('[data-role="banner-bar"]')!
const banner = root.querySelector<HTMLParagraphElement>('[data-role="banner"]')!
const recoverButton = root.querySelector<HTMLButtonElement>('[data-role="recover"]')!
const resumeButton = root.querySelector<HTMLButtonElement>('[data-role="resume"]')!
const docName = root.querySelector<HTMLElement>('[data-role="doc-name"]')!
const chromeBar = root.querySelector<HTMLElement>('header.chrome')!
const modeSwitch = root.querySelector<HTMLElement>('.mode-switch')!
const screenTabs = root.querySelector<HTMLElement>('[data-role="screen-tabs"]')!
const modePreviewButton = root.querySelector<HTMLButtonElement>('[data-role="mode-preview"]')!
const modePickButton = root.querySelector<HTMLButtonElement>('[data-role="mode-pick"]')!
const openCandidateButton = root.querySelector<HTMLButtonElement>('[data-role="open-candidate"]')!
const candidateDot = root.querySelector<HTMLElement>('[data-role="candidate-dot"]')!
const openToolsButton = root.querySelector<HTMLButtonElement>('[data-role="open-tools"]')!
const pickTip = root.querySelector<HTMLElement>('[data-role="pick-tip"]')!
const stageWrap = root.querySelector<HTMLElement>('[data-role="stage-wrap"]')!
const stage = root.querySelector<HTMLElement>('[data-role="stage"]')!
const opinionLayer = root.querySelector<HTMLElement>('[data-role="opinion-layer"]')!
const opinionTrigger = root.querySelector<HTMLButtonElement>('[data-role="opinion-trigger"]')!
const opinionPopup = root.querySelector<HTMLElement>('[data-role="opinion-popup"]')!
const opinionPopupTitle = root.querySelector<HTMLElement>('#opinion-popup-title')!
const opinionTarget = root.querySelector<HTMLElement>('[data-role="opinion-target"]')!
const opinionForm = root.querySelector<HTMLElement>('[data-role="opinion-form"]')!
const opinionCancel = root.querySelector<HTMLButtonElement>('[data-role="opinion-cancel"]')!

const candidateSheet = root.querySelector<HTMLElement>('[data-role="candidate-sheet"]')!
const closeCandidateButton = root.querySelector<HTMLButtonElement>('[data-role="close-candidate"]')!
const candidateContainer = root.querySelector<HTMLElement>('[data-role="candidate-container"]')!

const abReviewSheet = root.querySelector<HTMLElement>('[data-role="ab-review-sheet"]')!
const abScopeBadge = root.querySelector<HTMLElement>('[data-ab="scope-badge"]')!
const closeAbReviewButton = root.querySelector<HTMLButtonElement>('[data-role="close-ab-review"]')!
const abReviewContainer = root.querySelector<HTMLElement>('[data-role="ab-review-container"]')!

const toolsSheet = root.querySelector<HTMLElement>('[data-role="tools-sheet"]')!
const closeToolsButton = root.querySelector<HTMLButtonElement>('[data-role="close-tools"]')!
const toolsTabButtons = Array.from(root.querySelectorAll<HTMLButtonElement>('[data-tools-tab]'))
const toolsPanels = Array.from(root.querySelectorAll<HTMLElement>('[data-tools-panel]'))

const exportPanel = root.querySelector<HTMLElement>('[data-tools-panel="export"]')!
const comparePanel = root.querySelector<HTMLElement>('[data-tools-panel="compare"]')!
const feedbackPanel = root.querySelector<HTMLElement>('[data-tools-panel="feedback"]')!
const systemPanel = root.querySelector<HTMLElement>('[data-tools-panel="system"]')!

// Legacy M1-A / M1-B advanced controls
const picked = root.querySelector<HTMLElement>('[data-role="picked"]')!
const intentField = root.querySelector<HTMLTextAreaElement>('[data-role="intent"]')!
const suggestionRequestButton = root.querySelector<HTMLButtonElement>('[data-role="suggest-request"]')!
const suggestionCopyButton = root.querySelector<HTMLButtonElement>('[data-role="suggest-copy"]')!
const suggestionOut = root.querySelector<HTMLTextAreaElement>('[data-role="suggest-out"]')!
const suggestionIn = root.querySelector<HTMLTextAreaElement>('[data-role="suggest-in"]')!
const suggestionStatus = root.querySelector<HTMLElement>('[data-role="suggest-status"]')!
const suggestionPreviewButton = root.querySelector<HTMLButtonElement>('[data-role="suggest-preview"]')!
const suggestionCancelButton = root.querySelector<HTMLButtonElement>('[data-role="suggest-cancel"]')!
const suggestionApplyButton = root.querySelector<HTMLButtonElement>('[data-role="suggest-apply"]')!
const suggestionUndoButton = root.querySelector<HTMLButtonElement>('[data-role="suggest-undo"]')!
const copyPreview = root.querySelector<HTMLElement>('[data-role="copy-preview"]')!
const previewBefore = root.querySelector<HTMLElement>('[data-role="before"]')!
const previewAfter = root.querySelector<HTMLElement>('[data-role="after"]')!
const briefingField = root.querySelector<HTMLTextAreaElement>('[data-role="briefing"]')!
const requestField = root.querySelector<HTMLTextAreaElement>('[data-role="request"]')!
const pasteField = root.querySelector<HTMLTextAreaElement>('[data-role="paste"]')!
const makeRequestButton = root.querySelector<HTMLButtonElement>('[data-role="make-request"]')!
const copyRequestButton = root.querySelector<HTMLButtonElement>('[data-role="copy-request"]')!
const previewImportButton = root.querySelector<HTMLButtonElement>('[data-role="preview-import"]')!
const saveImportButton = root.querySelector<HTMLButtonElement>('[data-role="save-import"]')!
const importStatus = root.querySelector<HTMLParagraphElement>('[data-role="import-status"]')!
const importScreenName = root.querySelector<HTMLParagraphElement>('[data-role="import-screen"]')!
const importStage = root.querySelector<HTMLElement>('[data-role="import-stage"]')!

let designSystemSource: { bytes: ArrayBuffer; fileName: string } | null = null
let componentMappingSource: ComponentMappingSource | null = null
let exportControls: { refresh(): Promise<void> }

mountDesignSystemPicker(systemPanel, {
  onChange(applied) {
    designSystemSource = applied ? { bytes: applied.bytes, fileName: applied.fileName } : null
    designSystemStyle.textContent = designSystemStyleText(applied)
    void exportControls.refresh()
  }
})
const componentMappingPicker = mountComponentMappingPicker(systemPanel, (source) => {
  componentMappingSource = source
  void exportControls.refresh()
})
exportControls = mountSavedDesignExport(exportPanel, orca.files, {
  designSystem: () => designSystemSource,
  componentMapping: () => componentMappingSource
})
mountSavedVersionCompare(comparePanel)
mountReviewFeedback(feedbackPanel, orca.files)

let documentModel: DesignDocument | null = null
let currentScreenId = ''
let documentVersion = -1
let documentValid = false
let readOnly = false
let busy = false
let picking = false
let pickedElementId = ''
let pendingDraft: InlineDraft | null = null
let stale = false
let bufferDirtySinceLoad = false
let cleanSha256: string | null = null
let currentBufferSha256: string | null = null
let cryptoUnavailable = false
let hashRevision = 0
let loadVerifyRevision = 0
let readOnlyRevision = 0
let importPreviewRevision = 0
let importCandidate: DesignDocument | null = null
let importScreenId = ''
let activeOverlay: 'none' | 'candidate' | 'ab-review' | 'tools' = 'none'
let activeToolsTab = 'export'
let savedStageScroll = { top: 0, left: 0 }
let revealPickedFrame = 0
let opinionMode: 'closed' | 'popup' | 'docked' = 'closed'
let opinionOpenToken = 0
let opinionFocusFrame = 0
let opinionLayoutFrame = 0
let opinionLayoutRunning = false
let lastOpinionWrapW = 0
let lastOpinionWrapH = 0
let observedRequestPane: Element | null = null

const documentApi = orca.document
if (!documentApi) {
  throw new Error('this file runs as a custom editor')
}
const suggestions = new CopySuggestions(documentApi)
let candidateApply: CandidateApplyControls | null = null
let abReview: AbReviewControls | null = null

function isCopyEditableKind(kind: string): boolean {
  return kind === 'heading' || kind === 'button'
}

function currentPicked() {
  if (!documentModel || !pickedElementId) return undefined
  const found = findElement(documentModel, pickedElementId)
  if (!found || found.screen.id !== currentScreenId) return undefined
  return found
}

function hasUnconfirmedDraft(): boolean {
  return isInlineDraftModified(pendingDraft)
}

function computePreviewDocument(): DesignDocument | null {
  if (!documentModel) return null
  if (stale || !pendingDraft || !isInlineDraftModified(pendingDraft)) return documentModel
  if (pendingDraft.documentId !== documentModel.documentId || pendingDraft.screenId !== currentScreenId) {
    return documentModel
  }
  try {
    if (pendingDraft.kind === 'copy') {
      return applyCopyEdit(documentModel, pendingDraft.elementId, pendingDraft.text)
    }
    if (pendingDraft.kind === 'badge') {
      return applyBadgeAppearanceEdit(documentModel, pendingDraft.badgeId, badgePatchFromDraft(pendingDraft))
    }
    if (pendingDraft.kind === 'text') {
      return applyTextAppearanceEdit(documentModel, pendingDraft.textId, textPatchFromDraft(pendingDraft))
    }
    return applyCardLayoutEdit(documentModel, pendingDraft.cardId, cardPatchFromDraft(pendingDraft))
  } catch {
    return documentModel
  }
}

function refreshBufferHash(rawText: string, markClean: boolean) {
  const seq = ++hashRevision
  if (markClean) {
    bufferDirtySinceLoad = false
    cleanSha256 = null
  } else {
    bufferDirtySinceLoad = true
    cleanSha256 = null
  }
  currentBufferSha256 = null
  void sha256Hex(new TextEncoder().encode(rawText)).then(
    (digest) => {
      if (seq !== hashRevision) return
      cryptoUnavailable = false
      currentBufferSha256 = digest
      if (markClean && !bufferDirtySinceLoad) {
        cleanSha256 = digest
      }
      syncInspector()
      abReview?.updateAvailability()
    },
    () => {
      if (seq !== hashRevision) return
      cryptoUnavailable = true
      currentBufferSha256 = null
      cleanSha256 = null
      syncInspector()
      abReview?.updateAvailability()
    }
  )
}

function setOverlay(next: 'none' | 'candidate' | 'ab-review' | 'tools', restoreFocus = false) {
  const previous = activeOverlay
  if (previous === 'none' && next !== 'none') {
    savedStageScroll = { top: stage.scrollTop, left: stage.scrollLeft }
  }
  if (previous === 'ab-review' && next !== 'ab-review') {
    abReview?.reset()
  }
  activeOverlay = next
  if (next !== 'none') {
    clearPickHover()
    closeOpinionPopup()
  }
  const lockChrome = next === 'candidate' || next === 'ab-review'
  chromeBar.dataset.candidateOpen = String(lockChrome)
  screenTabs.inert = lockChrome
  modeSwitch.inert = lockChrome
  stageWrap.inert = lockChrome
  const inspectorEl = workspace.querySelector<HTMLElement>('[data-role="inspector"]')
  if (inspectorEl) {
    inspectorEl.inert = next !== 'none'
  }
  candidateSheet.hidden = next !== 'candidate'
  abReviewSheet.hidden = next !== 'ab-review'
  toolsSheet.hidden = next !== 'tools'
  openCandidateButton.setAttribute('aria-expanded', String(next === 'candidate'))
  openToolsButton.setAttribute('aria-expanded', String(next === 'tools'))
  if (next === 'candidate') {
    candidateSheet.querySelector<HTMLElement>('[data-candidate="file"]')?.focus()
  } else if (next === 'ab-review') {
    abReview?.focusPrimary()
  } else if (next === 'tools') {
    toolsSheet.querySelector<HTMLElement>(`[data-tools-tab="${activeToolsTab}"]`)?.focus()
  } else if (previous !== 'none') {
    stage.scrollTop = savedStageScroll.top
    stage.scrollLeft = savedStageScroll.left
    if (restoreFocus) {
      if (previous === 'candidate') {
        openCandidateButton.focus()
      } else if (previous === 'ab-review') {
        const abTrigger = workspace.querySelector<HTMLButtonElement>('[data-inspector="open-ab-review"]')
        if (inspector.isOpen() && abTrigger && !abTrigger.disabled) {
          abTrigger.focus()
        } else {
          modePickButton.focus()
        }
      } else if (previous === 'tools') {
        openToolsButton.focus()
      }
    }
  }
  updateControls()
}

function setToolsTab(tabId: string) {
  activeToolsTab = tabId
  for (const btn of toolsTabButtons) {
    btn.setAttribute('aria-selected', String(btn.dataset.toolsTab === tabId))
  }
  for (const panel of toolsPanels) {
    panel.hidden = panel.dataset.toolsPanel !== tabId
  }
}

function currentDraftRecovery(): InlineDraftRecoveryStatus | null {
  if (!stale || !pendingDraft || !isInlineDraftModified(pendingDraft)) {
    return null
  }
  return assessInlineDraftRecovery(pendingDraft, {
    document: documentModel,
    version: documentVersion,
    valid: documentValid,
    readOnly
  })
}

function showBanner(
  message: string | null,
  tone: 'danger' | 'info' = 'danger',
  options: { canRecover?: boolean } = {}
) {
  if (!message) {
    bannerBar.hidden = true
    banner.textContent = ''
    recoverButton.hidden = true
    resumeButton.hidden = true
    return
  }
  bannerBar.hidden = false
  bannerBar.dataset.tone = tone
  banner.textContent = message
  const canRecover = tone === 'danger' && documentValid && stale && !readOnly && options.canRecover === true
  recoverButton.hidden = !canRecover
  const canRetry = tone === 'danger' && (!documentValid || stale)
  resumeButton.hidden = !canRetry
  resumeButton.textContent = !documentValid ? '重新读取文件' : '从最新版重新开始编辑'
}

function syncStaleBanner(prefix = '') {
  if (!stale) return
  if (!documentValid) {
    recoverButton.hidden = true
    return
  }
  const assessment = currentDraftRecovery()
  if (!assessment) {
    recoverButton.hidden = true
    return
  }
  if (assessment.status === 'recoverable') {
    showBanner(
      `${prefix}文档已被外部更新，未改动你正在调整的属性。未确认预览不会覆盖外部版本，可点「基于最新版恢复草稿」重新预览，或放弃草稿。`,
      'danger',
      { canRecover: true }
    )
    return
  }
  showBanner(
    `${prefix}文档已被外部更新：${assessment.message}未确认的属性预览不会覆盖外部版本，请放弃草稿或从最新版重新开始编辑。`,
    'danger',
    { canRecover: false }
  )
}

function discardDraftForNavigation() {
  pendingDraft = null
  if (stale) {
    stale = false
    if (documentValid) {
      showBanner(null)
    }
  }
}

function showImportStatus(message: string | null) {
  if (!message) {
    importStatus.hidden = true
    importStatus.textContent = ''
    return
  }
  importStatus.hidden = false
  importStatus.textContent = message
}

function syncDocumentTokens() {
  const parts: string[] = []
  if (documentModel) {
    const css = renderDesignTokenCss(documentModel)
    if (css) parts.push(css)
  }
  if (importCandidate) {
    const css = renderDesignTokenCss(importCandidate)
    if (css && !parts.includes(css)) parts.push(css)
  }
  documentTokenStyle.textContent = parts.join('\n')
}

const inspector = mountSelectionInspector(workspace, {
  files: orca.files,
  onDraftChange(next) {
    pendingDraft = next
    if (pendingDraft?.kind === 'copy' && pendingDraft.elementId === pickedElementId) {
      invalidateSuggestion()
    }
    paintStage()
    syncInspector()
    updateControls()
    revealPickedInStage()
  },
  onCancelDraft() {
    const activeEl = globalThis.document.activeElement
    const cancelWasFocused =
      activeEl instanceof HTMLElement && activeEl.getAttribute('data-inspector') === 'props-cancel'
    pendingDraft = null
    if (stale) {
      void resumeFromLatest()
      return
    }
    showBanner(null)
    paintStage()
    syncInspector()
    updateControls()
    revealPickedInStage()
    if (cancelWasFocused && opinionPopup.hidden) {
      inspector.focusPrimary()
    }
  },
  onConfirmDraft() {
    void confirmInlineDraft()
  },
  onRecoverDraft() {
    void recoverStaleDraft()
  },
  onResumeLatest() {
    void resumeFromLatest()
  },
  onClose() {
    discardDraftForNavigation()
    pickedElementId = ''
    closeOpinionPopup()
    invalidateSuggestion()
    paint()
    updateControls()
    modePickButton.focus()
  },
  onSelectElement(elementId) {
    selectPickedElement(elementId)
  },
  onOpenAbReview() {
    if (!documentValid || !documentModel || busy || !picking || !pickedElementId) return
    const scope = resolveAbSelectionScope(documentModel, currentScreenId, pickedElementId)
    if (!scope) return
    abReview?.openForSelection(scope, documentVersion, cleanSha256)
    setOverlay('ab-review')
  },
  onVerifiedSavedSha256(sha256) {
    bufferDirtySinceLoad = false
    cleanSha256 = sha256
    syncInspector()
    abReview?.updateAvailability()
  }
})

const OPINION_GAP = 8
const OPINION_MAX_POPUP_H = 420

function clampNumber(value: number, min: number, max: number): number {
  if (max < min) return min
  return Math.min(Math.max(value, min), max)
}

function setStylePxIfChanged(el: HTMLElement, prop: 'left' | 'top' | 'width' | 'maxHeight', value: number) {
  const rounded = Math.round(value * 10) / 10
  const current = Number.parseFloat(el.style[prop])
  if (!Number.isFinite(current) || Math.abs(current - rounded) >= 0.5) {
    el.style[prop] = `${rounded}px`
  }
}

function boxesOverlap(
  aLeft: number,
  aTop: number,
  aRight: number,
  aBottom: number,
  bLeft: number,
  bTop: number,
  bRight: number,
  bBottom: number
): boolean {
  const eps = 0.5
  return aLeft < bRight - eps && aRight > bLeft + eps && aTop < bBottom - eps && aBottom > bTop + eps
}

function cancelPendingOpinionFocus() {
  opinionOpenToken += 1
  if (opinionFocusFrame) {
    cancelAnimationFrame(opinionFocusFrame)
    opinionFocusFrame = 0
  }
}

function focusOpinionPopupEntry(): boolean {
  if (
    opinionMode !== 'popup' ||
    opinionLayer.hidden ||
    opinionPopup.hidden ||
    !inspector.isRequestPaneIn(opinionForm)
  ) {
    return false
  }
  if (inspector.focusRequestIntent()) {
    return true
  }
  if (!opinionCancel.hidden && !opinionCancel.disabled && opinionCancel.isConnected && opinionCancel.offsetParent !== null) {
    opinionCancel.focus({ preventScroll: true })
    return document.activeElement === opinionCancel
  }
  return false
}

function dockOpinionToInspector(focusRequest: boolean) {
  cancelPendingOpinionFocus()
  const focusWasInPopup = opinionPopup.contains(document.activeElement)
  opinionMode = 'docked'
  opinionPopup.hidden = true
  delete opinionPopup.dataset.compact
  opinionTrigger.setAttribute('aria-expanded', 'false')
  opinionLayer.dataset.opinionPlacement = 'docked'
  inspector.openRequestTab({ focus: focusRequest || focusWasInPopup })
}

function closeOpinionPopup(options: { restoreFocus?: boolean } = {}) {
  cancelPendingOpinionFocus()
  const wasPopup = opinionMode === 'popup' || !opinionPopup.hidden
  opinionMode = 'closed'
  opinionPopup.hidden = true
  delete opinionPopup.dataset.compact
  opinionTrigger.setAttribute('aria-expanded', 'false')
  delete opinionLayer.dataset.opinionPlacement
  inspector.dockRequestPane()
  if (!options.restoreFocus) return

  layoutOpinionChrome()
  const stillValidSelection = picking && activeOverlay === 'none' && currentPicked() !== undefined && inspector.isOpen()
  if (
    stillValidSelection &&
    !opinionLayer.hidden &&
    !opinionTrigger.hidden &&
    !opinionTrigger.disabled &&
    opinionTrigger.isConnected &&
    opinionTrigger.offsetParent !== null
  ) {
    opinionTrigger.focus({ preventScroll: true })
    return
  }
  if (stillValidSelection && inspector.isOpen()) {
    inspector.focusPrimary()
    return
  }
  if (wasPopup && activeOverlay === 'none') {
    const active = document.activeElement
    const activeStillUsable =
      active instanceof HTMLElement &&
      active !== document.body &&
      active.isConnected &&
      active.offsetParent !== null &&
      !active.hasAttribute('disabled')
    if (!activeStillUsable && !modePickButton.disabled) {
      modePickButton.focus({ preventScroll: true })
    }
  }
}

type OpinionSlotSide = 'above' | 'below' | 'right' | 'left'
type OpinionSlot = {
  side: OpinionSlotSide
  availW: number
  availH: number
}
type OpinionMeasuredCandidate = {
  side: OpinionSlotSide
  availW: number
  availH: number
  targetW: number
  compact: boolean
  requiredH: number
  naturalH: number
}

function measureOpinionPopupForWidth(targetW: number, compact: boolean): {
  requiredMinW: number
  requiredH: number
  naturalH: number
} {
  if (compact) {
    opinionPopup.dataset.compact = 'true'
  } else {
    delete opinionPopup.dataset.compact
  }
  setStylePxIfChanged(opinionPopup, 'width', targetW)

  const popupStyle = getComputedStyle(opinionPopup)
  const padX =
    (Number.parseFloat(popupStyle.paddingLeft) || 0) +
    (Number.parseFloat(popupStyle.paddingRight) || 0) +
    (Number.parseFloat(popupStyle.borderLeftWidth) || 0) +
    (Number.parseFloat(popupStyle.borderRightWidth) || 0)
  const padBottom =
    (Number.parseFloat(popupStyle.paddingBottom) || 0) + (Number.parseFloat(popupStyle.borderBottomWidth) || 0)

  const popupRect = opinionPopup.getBoundingClientRect()
  const formRect = opinionForm.getBoundingClientRect()
  const fixedOuterH = Math.max(0, formRect.top - popupRect.top) + padBottom

  const saveBtn = opinionForm.querySelector<HTMLElement>('[data-inspector="request-save"]')
  const intentEl = opinionForm.querySelector<HTMLElement>('[data-inspector="request-intent"]')
  const contentTop = formRect.top - opinionForm.scrollTop
  const saveBottom = saveBtn ? saveBtn.getBoundingClientRect().bottom - contentTop : 0
  const intentBottom = intentEl ? intentEl.getBoundingClientRect().bottom - contentTop : 0
  const requiredFormH = Math.ceil(Math.max(saveBottom, intentBottom))

  const headMinW = opinionPopupTitle.scrollWidth + opinionCancel.offsetWidth + 24 + padX
  const saveW = saveBtn ? saveBtn.offsetWidth : 0
  const formMinW = saveW + padX + 80
  const requiredMinW = Math.ceil(Math.max(headMinW, formMinW))
  const requiredH = Math.ceil(fixedOuterH + requiredFormH + 2)
  const naturalH = Math.ceil(fixedOuterH + opinionForm.scrollHeight)

  return { requiredMinW, requiredH, naturalH }
}

function pickOpinionPopupCandidate(
  viewLeft: number,
  viewTop: number,
  viewRight: number,
  viewBottom: number,
  visLeft: number,
  visTop: number,
  visRight: number,
  visBottom: number,
  preferredW: number
): OpinionMeasuredCandidate | null {
  const fullW = Math.floor(viewRight - viewLeft - OPINION_GAP * 2)
  const fullH = Math.floor(viewBottom - viewTop - OPINION_GAP * 2)
  const slots: OpinionSlot[] = [
    { side: 'above', availW: fullW, availH: Math.floor(visTop - viewTop - OPINION_GAP * 2) },
    { side: 'below', availW: fullW, availH: Math.floor(viewBottom - visBottom - OPINION_GAP * 2) },
    { side: 'right', availW: Math.floor(viewRight - visRight - OPINION_GAP * 2), availH: fullH },
    { side: 'left', availW: Math.floor(visLeft - viewLeft - OPINION_GAP * 2), availH: fullH }
  ]

  let fallback: OpinionMeasuredCandidate | null = null
  for (const compact of [false, true]) {
    const measuredByWidth = new Map<number, ReturnType<typeof measureOpinionPopupForWidth>>()
    const getMeasurement = (width: number) => {
      let cached = measuredByWidth.get(width)
      if (!cached) {
        cached = measureOpinionPopupForWidth(width, compact)
        measuredByWidth.set(width, cached)
      }
      return cached
    }

    const valid: OpinionMeasuredCandidate[] = []
    for (const slot of slots) {
      if (slot.availW <= 0 || slot.availH <= 0) continue
      const targetW = Math.min(preferredW, slot.availW)
      if (targetW <= 0) continue
      const measured = getMeasurement(targetW)
      if (slot.availW < measured.requiredMinW || slot.availH < measured.requiredH) continue
      valid.push({
        side: slot.side,
        availW: slot.availW,
        availH: slot.availH,
        targetW,
        compact,
        requiredH: measured.requiredH,
        naturalH: measured.naturalH
      })
    }

    if (valid.length === 0) continue

    const vertical = valid.filter((cand) => cand.side === 'above' || cand.side === 'below')
    const horizontal = valid.filter((cand) => cand.side === 'right' || cand.side === 'left')

    const bestVertical =
      vertical.length > 0
        ? vertical.reduce((best, cand) => {
            if (cand.availH > best.availH) return cand
            if (cand.availH === best.availH && cand.side === 'above') return cand
            return best
          })
        : null

    const bestHorizontal =
      horizontal.length > 0
        ? horizontal.reduce((best, cand) => {
            if (cand.availW > best.availW) return cand
            if (cand.availW === best.availW && cand.availH > best.availH) return cand
            return best
          })
        : null

    if (bestVertical && bestVertical.availH >= bestVertical.naturalH) {
      return bestVertical
    }
    if (
      bestHorizontal &&
      bestHorizontal.targetW >= preferredW &&
      bestHorizontal.availH >= bestHorizontal.naturalH &&
      (!bestVertical || bestHorizontal.availH > bestVertical.availH + 40)
    ) {
      return bestHorizontal
    }
    const candidate = bestVertical ?? bestHorizontal
    if (candidate && (!fallback || candidate.naturalH - candidate.availH < fallback.naturalH - fallback.availH)) {
      fallback = candidate
    }
  }

  return fallback
}

function layoutOpinionChrome() {
  if (opinionLayoutRunning) return
  opinionLayoutRunning = true
  try {
    const selected =
      picking && pickedElementId
        ? stage.querySelector<HTMLElement>(`[data-element-id="${CSS.escape(pickedElementId)}"]`)
        : null
    if (!selected || !inspector.isOpen() || activeOverlay !== 'none') {
      closeOpinionPopup()
      opinionLayer.hidden = true
      opinionTrigger.hidden = true
      delete opinionLayer.dataset.opinionElementId
      return
    }
    if (opinionMode === 'popup' && !inspector.isRequestPaneIn(opinionForm)) {
      cancelPendingOpinionFocus()
      opinionMode = 'closed'
      opinionPopup.hidden = true
      opinionTrigger.setAttribute('aria-expanded', 'false')
      delete opinionLayer.dataset.opinionPlacement
    }

    opinionLayer.hidden = false
    const screen = documentModel ? findScreen(documentModel, currentScreenId) : undefined
    const described = documentModel
      ? describeSelectionTarget(documentModel, currentScreenId, pickedElementId)
      : undefined
    const targetLabel = `${screen?.name ?? ''} · ${described?.displayLabel ?? '当前选区'}`
    if (opinionTarget.textContent !== targetLabel) {
      opinionTarget.textContent = targetLabel
    }
    opinionLayer.dataset.opinionElementId = pickedElementId
    opinionTrigger.setAttribute('aria-label', `提修改：${targetLabel}`)

    const wrap = stageWrap.getBoundingClientRect()
    const wrapResized =
      lastOpinionWrapW > 0 &&
      lastOpinionWrapH > 0 &&
      (Math.abs(wrap.width - lastOpinionWrapW) >= 1 || Math.abs(wrap.height - lastOpinionWrapH) >= 1)
    lastOpinionWrapW = wrap.width
    lastOpinionWrapH = wrap.height

    const stageRect = stage.getBoundingClientRect()
    const viewLeft = Math.max(0, stageRect.left - wrap.left)
    const viewTop = Math.max(0, stageRect.top - wrap.top)
    const viewRight = Math.min(wrap.width, stageRect.left - wrap.left + stage.clientWidth)
    const viewBottom = Math.min(wrap.height, stageRect.top - wrap.top + stage.clientHeight)
    const viewW = viewRight - viewLeft
    const viewH = viewBottom - viewTop

    let sel = selected.getBoundingClientRect()
    let selLeft = sel.left - wrap.left
    let selTop = sel.top - wrap.top
    let selRight = sel.right - wrap.left
    let selBottom = sel.bottom - wrap.top

    let visLeft = Math.max(selLeft, viewLeft)
    let visTop = Math.max(selTop, viewTop)
    let visRight = Math.min(selRight, viewRight)
    let visBottom = Math.min(selBottom, viewBottom)
    let inView = viewW > 2 && viewH > 2 && visRight - visLeft > 1 && visBottom - visTop > 1

    // If a live popup's target was pushed out of the stage solely because the container resized
    // (e.g. 1440 -> 520/680 split), scroll the target back into the resized stage viewport once.
    if (!inView && wrapResized && opinionMode === 'popup' && viewW > 2 && viewH > 2) {
      let dy = 0
      let dx = 0
      if (selBottom > viewBottom - OPINION_GAP) {
        dy = selTop - (viewTop + OPINION_GAP)
      } else if (selTop < viewTop + OPINION_GAP) {
        dy = selTop - (viewTop + OPINION_GAP)
      }
      if (selRight > viewRight - OPINION_GAP) {
        dx = selLeft - (viewLeft + OPINION_GAP)
      } else if (selLeft < viewLeft + OPINION_GAP) {
        dx = selLeft - (viewLeft + OPINION_GAP)
      }
      if (dy) stage.scrollTop += dy
      if (dx) stage.scrollLeft += dx
      sel = selected.getBoundingClientRect()
      selLeft = sel.left - wrap.left
      selTop = sel.top - wrap.top
      selRight = sel.right - wrap.left
      selBottom = sel.bottom - wrap.top
      visLeft = Math.max(selLeft, viewLeft)
      visTop = Math.max(selTop, viewTop)
      visRight = Math.min(selRight, viewRight)
      visBottom = Math.min(selBottom, viewBottom)
      inView = visRight - visLeft > 1 && visBottom - visTop > 1
    }

    if (!inView) {
      opinionTrigger.hidden = true
      opinionTrigger.setAttribute('aria-expanded', 'false')
      if (opinionMode === 'popup') {
        dockOpinionToInspector(false)
      } else if (opinionMode === 'closed') {
        opinionLayer.dataset.opinionPlacement = 'offscreen'
      }
      return
    }

    opinionTrigger.hidden = false
    let popupBox: { left: number; top: number; right: number; bottom: number } | null = null

    if (opinionMode === 'popup' && !opinionPopup.hidden) {
      const preferredW = wrap.width < 860 ? 260 : 280
      const chosen = pickOpinionPopupCandidate(
        viewLeft,
        viewTop,
        viewRight,
        viewBottom,
        visLeft,
        visTop,
        visRight,
        visBottom,
        preferredW
      )
      if (!chosen) {
        dockOpinionToInspector(false)
      } else {
        if (chosen.compact) {
          opinionPopup.dataset.compact = 'true'
        } else {
          delete opinionPopup.dataset.compact
        }
        const maxH = Math.min(chosen.availH, Math.max(OPINION_MAX_POPUP_H, chosen.requiredH))
        setStylePxIfChanged(opinionPopup, 'width', chosen.targetW)
        setStylePxIfChanged(opinionPopup, 'maxHeight', maxH)

        const actualH = Math.min(chosen.naturalH, maxH)
        const actualW = Math.min(opinionPopup.offsetWidth || chosen.targetW, chosen.availW)

        const minPLeft = viewLeft + OPINION_GAP
        const maxPLeft = Math.max(minPLeft, viewRight - OPINION_GAP - actualW)
        const minPTop = viewTop + OPINION_GAP
        const maxPTop = Math.max(minPTop, viewBottom - OPINION_GAP - actualH)

        let pLeft: number
        let pTop: number
        if (chosen.side === 'above') {
          pLeft = clampNumber(visLeft, minPLeft, maxPLeft)
          pTop = Math.max(minPTop, visTop - OPINION_GAP - actualH)
        } else if (chosen.side === 'below') {
          pLeft = clampNumber(visLeft, minPLeft, maxPLeft)
          pTop = Math.min(maxPTop, visBottom + OPINION_GAP)
        } else if (chosen.side === 'right') {
          pLeft = Math.min(maxPLeft, visRight + OPINION_GAP)
          pTop = clampNumber(visTop, minPTop, maxPTop)
        } else {
          pLeft = Math.max(minPLeft, visLeft - OPINION_GAP - actualW)
          pTop = clampNumber(visTop, minPTop, maxPTop)
        }

        const fitsViewport =
          pLeft >= viewLeft - 0.5 &&
          pTop >= viewTop - 0.5 &&
          pLeft + actualW <= viewRight + 0.5 &&
          pTop + actualH <= viewBottom + 0.5
        const overlapsSelection = boxesOverlap(
          pLeft,
          pTop,
          pLeft + actualW,
          pTop + actualH,
          visLeft,
          visTop,
          visRight,
          visBottom
        )
        if (!fitsViewport || overlapsSelection || maxH < chosen.requiredH) {
          dockOpinionToInspector(false)
        } else {
          setStylePxIfChanged(opinionPopup, 'left', pLeft)
          setStylePxIfChanged(opinionPopup, 'top', pTop)
          if (wrapResized && opinionForm.scrollTop > 0) {
            opinionForm.scrollTop = 0
          }
          opinionLayer.dataset.opinionPlacement = chosen.side
          opinionTrigger.setAttribute('aria-expanded', 'true')
          popupBox = { left: pLeft, top: pTop, right: pLeft + actualW, bottom: pTop + actualH }
        }
      }
    } else {
      opinionTrigger.setAttribute('aria-expanded', 'false')
      if (opinionMode === 'closed') {
        delete opinionLayer.dataset.opinionPlacement
      }
    }

    const triggerW = Math.max(opinionTrigger.offsetWidth, 56)
    const triggerH = Math.max(opinionTrigger.offsetHeight, 24)
    const minTLeft = viewLeft + OPINION_GAP
    const maxTLeft = Math.max(minTLeft, viewRight - OPINION_GAP - triggerW)
    const minTTop = viewTop + OPINION_GAP
    const maxTTop = Math.max(minTTop, viewBottom - OPINION_GAP - triggerH)

    const triggerCandidates: { left: number; top: number; inside?: boolean }[] = []
    if (visTop - OPINION_GAP - triggerH >= minTTop) {
      triggerCandidates.push({ left: clampNumber(visLeft, minTLeft, maxTLeft), top: visTop - OPINION_GAP - triggerH })
      triggerCandidates.push({
        left: clampNumber(visRight - triggerW, minTLeft, maxTLeft),
        top: visTop - OPINION_GAP - triggerH
      })
    }
    if (visBottom + OPINION_GAP + triggerH <= viewBottom - OPINION_GAP) {
      triggerCandidates.push({ left: clampNumber(visLeft, minTLeft, maxTLeft), top: visBottom + OPINION_GAP })
      triggerCandidates.push({
        left: clampNumber(visRight - triggerW, minTLeft, maxTLeft),
        top: visBottom + OPINION_GAP
      })
    }
    if (visRight + OPINION_GAP + triggerW <= viewRight - OPINION_GAP) {
      triggerCandidates.push({ left: visRight + OPINION_GAP, top: clampNumber(visTop, minTTop, maxTTop) })
    }
    if (visLeft - OPINION_GAP - triggerW >= minTLeft) {
      triggerCandidates.push({ left: visLeft - OPINION_GAP - triggerW, top: clampNumber(visTop, minTTop, maxTTop) })
    }
    triggerCandidates.push({
      left: clampNumber(visRight - triggerW - OPINION_GAP, minTLeft, maxTLeft),
      top: clampNumber(visTop + OPINION_GAP, minTTop, maxTTop),
      inside: true
    })

    const clearTrigger = triggerCandidates.find(
      (cand) =>
        !popupBox ||
        !boxesOverlap(
          cand.left,
          cand.top,
          cand.left + triggerW,
          cand.top + triggerH,
          popupBox.left,
          popupBox.top,
          popupBox.right,
          popupBox.bottom
        )
    )
    const chosenTrigger = clearTrigger ?? triggerCandidates[0]
    setStylePxIfChanged(opinionTrigger, 'left', chosenTrigger.left)
    setStylePxIfChanged(opinionTrigger, 'top', chosenTrigger.top)
  } finally {
    opinionLayoutRunning = false
  }
}

function scheduleOpinionLayout() {
  if (opinionLayoutFrame || (opinionLayer.hidden && opinionMode === 'closed')) return
  opinionLayoutFrame = requestAnimationFrame(() => {
    opinionLayoutFrame = 0
    layoutOpinionChrome()
  })
}

function openOpinionPopup() {
  if (opinionLayer.hidden || !picking || !pickedElementId || !inspector.isOpen() || activeOverlay !== 'none') return
  cancelPendingOpinionFocus()
  const token = ++opinionOpenToken
  const targetScreen = currentScreenId
  const targetElement = pickedElementId
  opinionMode = 'popup'
  inspector.attachRequestPane(opinionForm)
  const attachedPane = opinionForm.firstElementChild
  if (attachedPane && attachedPane !== observedRequestPane) {
    if (observedRequestPane) opinionResizeObserver?.unobserve(observedRequestPane)
    observedRequestPane = attachedPane
    opinionResizeObserver?.observe(attachedPane)
  }
  opinionForm.scrollTop = 0
  opinionPopup.hidden = false
  layoutOpinionChrome()
  if (opinionMode !== 'popup') {
    if (opinionMode === 'docked') {
      inspector.openRequestTab({ focus: true })
    }
    return
  }
  focusOpinionPopupEntry()
  opinionFocusFrame = requestAnimationFrame(() => {
    opinionFocusFrame = 0
    if (
      token !== opinionOpenToken ||
      opinionMode !== 'popup' ||
      !picking ||
      activeOverlay !== 'none' ||
      currentScreenId !== targetScreen ||
      pickedElementId !== targetElement ||
      opinionLayer.hidden ||
      opinionPopup.hidden ||
      !inspector.isRequestPaneIn(opinionForm)
    ) {
      return
    }
    layoutOpinionChrome()
    if (opinionMode !== 'popup') return
    if (!opinionPopup.contains(document.activeElement)) {
      focusOpinionPopupEntry()
    }
  })
}

function syncInspector() {
  inspector.sync({
    picking,
    document: documentValid ? documentModel : null,
    screenId: currentScreenId,
    elementId: pickedElementId,
    version: documentVersion,
    readOnly,
    busy,
    stale,
    draft: pendingDraft,
    draftRecovery: currentDraftRecovery(),
    bufferDirty: bufferDirtySinceLoad,
    cleanSha256,
    currentBufferSha256,
    cryptoUnavailable
  })
  workspace.dataset.inspectorOpen = String(inspector.isOpen())
  pickTip.hidden = !picking || inspector.isOpen()
  layoutOpinionChrome()
}

function updateControls() {
  const unavailable = busy || !documentValid
  const pickedNode = currentPicked()?.element
  stage.inert = unavailable
  stage.dataset.mode = picking ? 'pick' : 'preview'
  const chromeLocked = activeOverlay === 'candidate' || activeOverlay === 'ab-review'
  modePreviewButton.disabled = unavailable || chromeLocked
  modePickButton.disabled = unavailable || chromeLocked
  modePreviewButton.setAttribute('aria-pressed', String(!picking))
  modePickButton.setAttribute('aria-pressed', String(picking))
  openCandidateButton.disabled = unavailable || activeOverlay === 'ab-review'
  openToolsButton.disabled = activeOverlay === 'ab-review'
  recoverButton.disabled = busy || activeOverlay !== 'none'
  resumeButton.disabled = busy
  intentField.disabled = busy
  suggestionIn.disabled = busy
  suggestionRequestButton.disabled = unavailable || !pickedNode || !isCopyEditableKind(pickedNode.kind)
  suggestionCopyButton.disabled = busy || !suggestions.hasRequest
  suggestionPreviewButton.disabled = unavailable || !suggestions.hasRequest
  suggestionCancelButton.disabled = busy || !suggestions.hasRequest
  suggestionApplyButton.disabled = unavailable || readOnly || copyPreview.hidden
  suggestionUndoButton.disabled = unavailable || !suggestions.canUndo
  componentMappingPicker.update(documentValid ? documentModel : null, pickedElementId)
  candidateApply?.updateAvailability()
  abReview?.updateAvailability()
  syncInspector()
}

function paintSuggestion(preview: CopyPreview | null) {
  copyPreview.hidden = preview === null
  previewBefore.textContent = preview ? preview.before || '（空文案）' : ''
  previewAfter.textContent = preview ? preview.after || '（空文案）' : ''
  updateControls()
}

function closeSuggestion(message: string) {
  suggestions.cancel()
  suggestionOut.value = ''
  suggestionIn.value = ''
  suggestionStatus.textContent = message
  paintSuggestion(null)
}

function invalidateSuggestion() {
  if (suggestions.hasRequest) {
    closeSuggestion('文档或选区已改变。请重新发起文案请求。')
  }
}

function showSuggestionError(error: unknown) {
  const code = errorCode(error)
  const message =
    code === 'not_permitted'
      ? '宿主拒绝写入（例如只读）。'
      : code === 'conflict'
        ? '撤销时文档版本已改变，未写入。'
        : error instanceof Error
          ? error.message
          : `操作失败：${code ?? 'action_failed'}`
  if (!suggestions.hasRequest) {
    closeSuggestion(message)
  } else {
    suggestions.discardPreview()
    suggestionStatus.textContent = message
    paintSuggestion(null)
  }
}

function editorAction(action: () => Promise<void>, onError: (error: unknown) => void) {
  return async () => {
    if (busy) {
      return
    }
    busy = true
    updateControls()
    try {
      await action()
    } catch (error) {
      onError(error)
    } finally {
      busy = false
      updateControls()
    }
  }
}

function revealPickedInStage() {
  if (revealPickedFrame) cancelAnimationFrame(revealPickedFrame)
  revealPickedFrame = requestAnimationFrame(() => {
    revealPickedFrame = requestAnimationFrame(() => {
      revealPickedFrame = 0
      if (!picking || !pickedElementId) return
      const selected = stage.querySelector<HTMLElement>(`[data-element-id="${CSS.escape(pickedElementId)}"]`)
      if (!selected) return
      const stageRect = stage.getBoundingClientRect()
      const selectedRect = selected.getBoundingClientRect()
      if (stageRect.height <= 0 || stageRect.width <= 0) return
      const pad = 8
      let dy = 0
      let dx = 0
      if (selectedRect.height >= stageRect.height - pad * 2) {
        dy = selectedRect.top - stageRect.top - pad
      } else if (selectedRect.top < stageRect.top + pad) {
        dy = selectedRect.top - stageRect.top - pad
      } else if (selectedRect.bottom > stageRect.bottom - pad) {
        dy = selectedRect.bottom - stageRect.bottom + pad
      }
      if (selectedRect.width >= stageRect.width - pad * 2) {
        dx = selectedRect.left - stageRect.left - pad
      } else if (selectedRect.left < stageRect.left + pad) {
        dx = selectedRect.left - stageRect.left - pad
      } else if (selectedRect.right > stageRect.right + pad) {
        dx = selectedRect.right - stageRect.right + pad
      }
      if (dy) stage.scrollTop += dy
      if (dx) stage.scrollLeft += dx
      layoutOpinionChrome()
    })
  })
}

function findStageFocusTarget(elementId: string): HTMLElement | null {
  const escaped = CSS.escape(elementId)
  const focusable = stage.querySelector<HTMLElement>(
    `button[data-element-id="${escaped}"], a[data-element-id="${escaped}"], [data-element-id="${escaped}"][tabindex="0"]`
  )
  if (focusable && !focusable.hasAttribute('disabled')) {
    return focusable
  }
  return null
}

function firstStageFocusTarget(): HTMLElement | null {
  return stage.querySelector<HTMLElement>(
    'button[data-element-id]:not([disabled]), a[data-element-id], [data-element-id][tabindex="0"]'
  )
}

let hoveredPickElement: HTMLElement | null = null

function setPickHover(next: HTMLElement | null) {
  if (hoveredPickElement === next) return
  if (hoveredPickElement) {
    hoveredPickElement.classList.remove('is-pick-hover')
  }
  hoveredPickElement = next
  if (hoveredPickElement) {
    hoveredPickElement.classList.add('is-pick-hover')
  }
}

function clearPickHover() {
  setPickHover(null)
}

function paintStage() {
  const previewDoc = computePreviewDocument()
  if (!previewDoc) return
  clearPickHover()
  const activeEl = globalThis.document.activeElement
  const focusedInStage =
    !stage.inert && activeEl instanceof HTMLElement && stage.contains(activeEl)
  const focusedElementId = focusedInStage
    ? activeEl.closest<HTMLElement>('[data-element-id]')?.dataset.elementId ?? null
    : null
  const highlight = picking ? (pickedElementId || null) : null
  stage.innerHTML = renderScreenHtml(previewDoc, currentScreenId, highlight, picking)
  if (focusedInStage) {
    const restoreTarget =
      (focusedElementId ? findStageFocusTarget(focusedElementId) : null) ??
      (picking ? (pickedElementId ? findStageFocusTarget(pickedElementId) : null) ?? firstStageFocusTarget() : null)
    if (restoreTarget) {
      restoreTarget.focus({ preventScroll: true })
    } else if (picking && !modePickButton.disabled) {
      modePickButton.focus({ preventScroll: true })
    }
  }
  layoutOpinionChrome()
}

function updateScreenTab(btn: HTMLButtonElement, name: string, active: boolean) {
  if (btn.textContent !== name) {
    btn.textContent = name
  }
  const selected = String(active)
  if (btn.getAttribute('aria-selected') !== selected) {
    btn.setAttribute('aria-selected', selected)
  }
  if (active) {
    if (btn.getAttribute('aria-current') !== 'page') {
      btn.setAttribute('aria-current', 'page')
    }
  } else if (btn.hasAttribute('aria-current')) {
    btn.removeAttribute('aria-current')
  }
}

function syncScreenTabs(screens: DesignDocument['screens'], activeScreenId: string) {
  const children = screenTabs.children
  let sameOrder = children.length === screens.length
  for (let i = 0; sameOrder && i < screens.length; i += 1) {
    const child = children[i]
    sameOrder = child instanceof HTMLButtonElement && child.dataset.screenTab === screens[i]!.id
  }
  if (sameOrder) {
    for (let i = 0; i < screens.length; i += 1) {
      const item = screens[i]!
      updateScreenTab(children[i] as HTMLButtonElement, item.name, item.id === activeScreenId)
    }
    return
  }

  const activeEl = globalThis.document.activeElement
  const focusedScreenId =
    !screenTabs.inert && activeEl instanceof HTMLButtonElement && screenTabs.contains(activeEl)
      ? activeEl.dataset.screenTab ?? null
      : null

  let restoreTab: HTMLButtonElement | undefined
  let activeTab: HTMLButtonElement | undefined
  let firstTab: HTMLButtonElement | undefined
  screenTabs.replaceChildren(
    ...screens.map((item) => {
      const btn = globalThis.document.createElement('button')
      btn.type = 'button'
      btn.className = 'chrome-tab'
      btn.setAttribute('role', 'tab')
      btn.dataset.screenTab = item.id
      const isActive = item.id === activeScreenId
      updateScreenTab(btn, item.name, isActive)
      if (!firstTab) firstTab = btn
      if (isActive) activeTab = btn
      if (focusedScreenId && item.id === focusedScreenId) restoreTab = btn
      return btn
    })
  )

  if (focusedScreenId) {
    ;(restoreTab ?? activeTab ?? firstTab)?.focus({ preventScroll: true })
  }
}

function paint() {
  if (!documentModel) {
    return
  }
  syncDocumentTokens()
  docName.textContent = documentModel.name
  docName.title = documentModel.name
  syncScreenTabs(documentModel.screens, currentScreenId)
  const target = currentPicked()?.element
  const described = target ? describeSelectionTarget(documentModel, currentScreenId, target.id) : undefined
  picked.textContent = target
    ? `当前所选：${described?.displayLabel ?? target.kind}${isCopyEditableKind(target.kind) ? '' : '（仅标题或按钮支持手递文案建议）'}${readOnly ? '（只读）' : ''}`
    : '在画布开启「点选」并选中标题或按钮后，可在此生成手递文案请求。'
  paintStage()
  syncInspector()
}

function paintImport() {
  syncDocumentTokens()
  if (!importCandidate) {
    saveImportButton.disabled = true
    importStage.hidden = true
    importStage.replaceChildren()
    importScreenName.hidden = true
    importScreenName.textContent = ''
    return
  }
  saveImportButton.disabled = false
  importStage.hidden = false
  const screen = findScreen(importCandidate, importScreenId)
  importScreenName.hidden = false
  importScreenName.textContent = `导入预览 · ${screen ? screen.name : importScreenId}（独立，不改当前稿）`
  importStage.innerHTML = renderScreenHtml(importCandidate, importScreenId)
}

function loadDocument(next: DesignDocument, screenId?: string) {
  documentModel = next
  const preferred = screenId ?? currentScreenId
  currentScreenId = findScreen(next, preferred) ? preferred : next.entryScreenId
  const foundPicked = pickedElementId ? findElement(next, pickedElementId) : undefined
  if (!foundPicked || foundPicked.screen.id !== currentScreenId) {
    pickedElementId = ''
    closeOpinionPopup()
    if (!stale) {
      pendingDraft = null
    }
  }
  paint()
}

function clearImportCandidate() {
  importCandidate = null
  importScreenId = ''
  paintImport()
}

let pendingSpacePickElementId: string | null = null

function selectPickedElement(elementId: string, options: { focusInspectorIfSame?: boolean } = {}) {
  if (!documentModel || busy) return
  const found = findElement(documentModel, elementId)
  if (!found || found.screen.id !== currentScreenId) return
  if (pickedElementId === elementId) {
    if (options.focusInspectorIfSame && opinionPopup.hidden && inspector.isOpen()) {
      inspector.focusPrimary()
    }
    return
  }
  closeOpinionPopup()
  invalidateSuggestion()
  discardDraftForNavigation()
  pickedElementId = elementId
  paint()
  updateControls()
  revealPickedInStage()
  inspector.focusPrimary()
}

function setPickingMode(nextPicking: boolean) {
  if (picking === nextPicking) return
  pendingSpacePickElementId = null
  clearPickHover()
  picking = nextPicking
  if (!picking) {
    discardDraftForNavigation()
    pickedElementId = ''
    closeOpinionPopup()
    invalidateSuggestion()
  }
  paint()
  updateControls()
}

modePreviewButton.addEventListener('click', () => {
  if (activeOverlay === 'candidate' || activeOverlay === 'ab-review') return
  setPickingMode(false)
})

modePickButton.addEventListener('click', () => {
  if (activeOverlay === 'candidate' || activeOverlay === 'ab-review') return
  setPickingMode(true)
})

openCandidateButton.addEventListener('click', () => {
  if (activeOverlay === 'ab-review') return
  setOverlay(activeOverlay === 'candidate' ? 'none' : 'candidate', true)
})

closeCandidateButton.addEventListener('click', () => {
  setOverlay('none', true)
})

closeAbReviewButton.addEventListener('click', () => {
  setOverlay('none', true)
})

openToolsButton.addEventListener('click', () => {
  if (activeOverlay === 'ab-review') return
  setOverlay(activeOverlay === 'tools' ? 'none' : 'tools', true)
})

closeToolsButton.addEventListener('click', () => {
  setOverlay('none', true)
})

for (const tabBtn of toolsTabButtons) {
  tabBtn.addEventListener('click', () => {
    if (tabBtn.dataset.toolsTab) {
      setToolsTab(tabBtn.dataset.toolsTab)
    }
  })
}

window.addEventListener('keydown', (event) => {
  if (event.key !== 'Escape') return
  if (activeOverlay !== 'none') {
    event.preventDefault()
    setOverlay('none', true)
    return
  }
  if (picking && !opinionPopup.hidden) {
    event.preventDefault()
    closeOpinionPopup({ restoreFocus: true })
    return
  }
  if (picking && inspector.isOpen()) {
    event.preventDefault()
    if (hasUnconfirmedDraft() && !stale) {
      pendingDraft = null
      inspector.setPropsFeedback('已取消本地预览，未写入缓冲。', 'muted')
      paintStage()
      updateControls()
      return
    }
    discardDraftForNavigation()
    pickedElementId = ''
    closeOpinionPopup()
    invalidateSuggestion()
    paint()
    updateControls()
    modePickButton.focus()
  }
})

screenTabs.addEventListener('click', (event) => {
  if (activeOverlay === 'candidate' || activeOverlay === 'ab-review') return
  if (!(event.target instanceof HTMLElement) || !documentModel || busy) {
    return
  }
  const tab = event.target.closest<HTMLButtonElement>('button[data-screen-tab]')
  const targetScreen = tab?.dataset.screenTab
  if (!targetScreen || targetScreen === currentScreenId || !findScreen(documentModel, targetScreen)) {
    return
  }
  invalidateSuggestion()
  discardDraftForNavigation()
  pickedElementId = ''
  closeOpinionPopup()
  currentScreenId = targetScreen
  paint()
  updateControls()
})

function resolveStagePickTarget(eventTarget: EventTarget | null, allowRowBlankFallback = true): HTMLElement | null {
  if (!(eventTarget instanceof Element) || !stage.contains(eventTarget)) {
    return null
  }
  const hit = eventTarget.closest<HTMLElement>('[data-element-id]')
  if (!hit || !stage.contains(hit) || !hit.dataset.elementId) {
    return null
  }
  if (allowRowBlankFallback && hit.classList.contains('od-text') && !eventTarget.closest('[data-pick-text]')) {
    const parent = hit.parentElement
    if (
      parent instanceof HTMLElement &&
      stage.contains(parent) &&
      parent.classList.contains('od-card') &&
      parent.dataset.direction === 'horizontal' &&
      Boolean(parent.dataset.elementId)
    ) {
      return parent
    }
  }
  return hit
}

stage.addEventListener('pointermove', (event) => {
  if (
    !picking ||
    activeOverlay === 'candidate' ||
    activeOverlay === 'ab-review' ||
    !documentModel ||
    busy ||
    event.pointerType === 'touch'
  ) {
    clearPickHover()
    return
  }
  setPickHover(resolveStagePickTarget(event.target, true))
})

stage.addEventListener('pointerleave', clearPickHover)
stage.addEventListener('pointercancel', clearPickHover)

stage.addEventListener('click', (event) => {
  if (activeOverlay === 'candidate' || activeOverlay === 'ab-review') return
  const eventTarget = event.target
  if (!(eventTarget instanceof Element) || !documentModel || busy) {
    return
  }
  if (picking) {
    const isKeyboardOrAtClick =
      event.detail === 0 && (!('pointerType' in event) || (event as PointerEvent).pointerType === '')
    const hit = resolveStagePickTarget(eventTarget, !isKeyboardOrAtClick)
    const elementId = hit?.dataset.elementId
    if (!elementId) {
      return
    }
    selectPickedElement(elementId, { focusInspectorIfSame: isKeyboardOrAtClick })
    return
  }
  const hit = eventTarget.closest('[data-element-id]')
  if (!(hit instanceof HTMLElement) || !stage.contains(hit)) {
    return
  }
  const elementId = hit.dataset.elementId
  if (!elementId) {
    return
  }
  const result = navigate(documentModel, elementId)
  if (result.ok && currentScreenId !== result.screenId) {
    invalidateSuggestion()
    pickedElementId = ''
    currentScreenId = result.screenId
    paint()
    updateControls()
  }
})

function pickableStageKeyboardTarget(eventTarget: EventTarget | null): HTMLElement | null {
  if (!picking || activeOverlay === 'candidate' || activeOverlay === 'ab-review' || !documentModel || busy) {
    return null
  }
  if (!(eventTarget instanceof HTMLElement) || !stage.contains(eventTarget)) {
    return null
  }
  if (
    eventTarget instanceof HTMLButtonElement ||
    eventTarget instanceof HTMLAnchorElement ||
    eventTarget instanceof HTMLInputElement ||
    eventTarget instanceof HTMLTextAreaElement ||
    eventTarget instanceof HTMLSelectElement
  ) {
    return null
  }
  const elementId = eventTarget.dataset.elementId
  if (!elementId || eventTarget.tabIndex < 0) {
    return null
  }
  return eventTarget
}

stage.addEventListener('keydown', (event) => {
  if (event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) {
    return
  }
  if (event.key !== 'Enter' && event.key !== ' ') {
    return
  }
  const target = pickableStageKeyboardTarget(event.target)
  if (!target) {
    return
  }
  event.preventDefault()
  if (event.repeat) {
    return
  }
  const elementId = target.dataset.elementId
  if (!elementId) {
    return
  }
  if (event.key === ' ') {
    pendingSpacePickElementId = elementId
    return
  }
  pendingSpacePickElementId = null
  selectPickedElement(elementId, { focusInspectorIfSame: true })
})

stage.addEventListener('keyup', (event) => {
  if (event.key !== ' ') {
    return
  }
  const pending = pendingSpacePickElementId
  pendingSpacePickElementId = null
  if (!pending) {
    return
  }
  const target = pickableStageKeyboardTarget(event.target)
  if (!target || target.dataset.elementId !== pending) {
    return
  }
  event.preventDefault()
  selectPickedElement(pending, { focusInspectorIfSame: true })
})

stage.addEventListener('focusout', () => {
  pendingSpacePickElementId = null
})

opinionTrigger.addEventListener('click', (event) => {
  event.preventDefault()
  event.stopPropagation()
  if (opinionLayer.hidden || opinionTrigger.hidden) return
  openOpinionPopup()
})
opinionCancel.addEventListener('click', (event) => {
  event.preventDefault()
  closeOpinionPopup({ restoreFocus: true })
})
stage.addEventListener('scroll', () => {
  clearPickHover()
  scheduleOpinionLayout()
}, { passive: true })
window.addEventListener('resize', scheduleOpinionLayout)
const opinionResizeObserver =
  typeof ResizeObserver !== 'undefined'
    ? new ResizeObserver(() => {
        scheduleOpinionLayout()
      })
    : null
opinionResizeObserver?.observe(stageWrap)
opinionResizeObserver?.observe(opinionPopup)
opinionResizeObserver?.observe(opinionForm)
window.addEventListener(
  'pagehide',
  () => {
    opinionResizeObserver?.disconnect()
    window.removeEventListener('resize', scheduleOpinionLayout)
    if (opinionLayoutFrame) {
      cancelAnimationFrame(opinionLayoutFrame)
      opinionLayoutFrame = 0
    }
    if (opinionFocusFrame) {
      cancelAnimationFrame(opinionFocusFrame)
      opinionFocusFrame = 0
    }
  },
  { once: true }
)
workspace.addEventListener('click', (event) => {
  const target = event.target
  if (!(target instanceof Element)) return
  if (target.closest('[data-inspector-tab="request"], [data-inspector="go-request"]')) {
    closeOpinionPopup()
    layoutOpinionChrome()
  }
})

importStage.addEventListener('click', (event) => {
  const target = event.target
  if (!(target instanceof HTMLElement) || !importCandidate) {
    return
  }
  const button = target.closest('[data-element-id]')
  if (!(button instanceof HTMLElement)) {
    return
  }
  const result = navigate(importCandidate, button.dataset.elementId ?? '')
  if (!result.ok) {
    return
  }
  importScreenId = result.screenId
  paintImport()
})

pasteField.addEventListener('input', () => {
  ++importPreviewRevision
  if (importCandidate) {
    clearImportCandidate()
    showImportStatus('粘贴内容已改，需重新预览后才能另存。当前稿未改动。')
  }
})

makeRequestButton.addEventListener('click', () => {
  const briefing = briefingField.value.trim()
  if (!briefing) {
    showImportStatus('先填写设计简报。')
    return
  }
  requestField.value = buildGenerationRequest(briefing)
  showImportStatus('已生成请求。复制后交给你现有的 agent；本插件不会发送。')
})

copyRequestButton.addEventListener('click', async () => {
  const text = requestField.value
  if (!text) {
    showImportStatus('先生成请求再复制。')
    return
  }
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text)
      showImportStatus('请求已复制。把它粘贴给你现有的 agent。')
      return
    }
  } catch {
    // fall through to system copy of the selected field
  }
  requestField.focus()
  requestField.select()
  showImportStatus('已选中请求文本，请用系统复制快捷键。')
})

previewImportButton.addEventListener('click', () => {
  const seq = ++importPreviewRevision
  const raw = pasteField.value
  void parseAndVerifyImportText(raw).then(
    (next) => {
      if (seq !== importPreviewRevision) return
      importCandidate = next
      importScreenId = next.entryScreenId
      paintImport()
      showImportStatus('预览有效。另存为新原型不会改当前稿。')
    },
    (error) => {
      if (seq !== importPreviewRevision) return
      clearImportCandidate()
      const message = error instanceof Error ? error.message : 'invalid document'
      showImportStatus(`无法预览：${message}。当前稿未改动。`)
    }
  )
})

saveImportButton.addEventListener('click', async () => {
  if (!importCandidate) {
    showImportStatus('有效预览后才能另存为新原型。')
    return
  }
  const result = await saveImportedPrototype(orca.files, importCandidate)
  if (result.status === 'saved') {
    showImportStatus('已另存为新原型。当前稿未改动，可用原有入口打开新文件。')
    return
  }
  if (result.status === 'cancelled') {
    showImportStatus('已取消另存。当前稿未改动。')
    return
  }
  if (result.status === 'unavailable') {
    showImportStatus('当前环境不能打开保存对话框。当前稿未改动。')
    return
  }
  showImportStatus(`另存失败：${result.error}。当前稿未改动。`)
})

function applyToView({ document, version }: Pick<CopyBuffer, 'document' | 'version'>, screenId?: string) {
  // A host notification can arrive after applyEdit accepts but before the reply.
  if (version === documentVersion && documentValid) {
    loadDocument(document, screenId)
    refreshBufferHash(serializeDesignDocument(document), false)
  }
}

candidateApply = mountCandidateApply(candidateContainer, {
  documentApi,
  canModify() {
    if (stale || hasUnconfirmedDraft()) {
      return { ok: false, reason: '当前有未确认的属性草稿，请先取消或确认后再应用候选。' }
    }
    return { ok: true }
  },
  isAvailable() {
    return { valid: documentValid, readOnly, busy }
  },
  onActiveChange(hasActive) {
    candidateDot.hidden = !hasActive
  },
  onApplied(event) {
    invalidateSuggestion()
    abReview?.invalidate()
    pendingDraft = null
    pickedElementId = ''
    applyToView(event, event.targetScreenId)
    setOverlay('none', true)
    const appliedScreen = findScreen(event.document, event.targetScreenId)?.name ?? '目标画板'
    showBanner(`已将「${appliedScreen}」候选应用到编辑缓冲。请按 Cmd+S 保存到磁盘。`, 'info')
    updateControls()
  },
  onExternalUpdate(document, version) {
    if (version >= documentVersion) {
      ++loadVerifyRevision
      documentVersion = version
      documentValid = true
      invalidateSuggestion()
      abReview?.invalidate()
      loadDocument(document)
      refreshBufferHash(serializeDesignDocument(document), true)
      updateControls()
    }
  },
  async runExclusive(action) {
    if (busy) return
    busy = true
    updateControls()
    try {
      await action()
    } finally {
      busy = false
      updateControls()
    }
  }
})

abReview = mountAbCandidateReview(abReviewContainer, {
  documentApi,
  scopeBadgeEl: abScopeBadge,
  getCurrentDocument() {
    return documentValid ? documentModel : null
  },
  canLoad() {
    if (stale) {
      return { ok: false, reason: '当前设计稿已被外部更新，请先恢复到最新版后再进行 A/B 评审。' }
    }
    if (hasUnconfirmedDraft()) {
      return { ok: false, reason: '当前选区存在未确认的属性预览，请先取消或确认后再进行 A/B 评审。' }
    }
    if (bufferDirtySinceLoad) {
      return { ok: false, reason: '当前编辑缓冲存在未保存修改，请先按 Cmd+S 保存并重开（或核对已保存稿）后再进行 A/B 评审。' }
    }
    return { ok: true, anchorVersion: documentVersion, anchorSha256: cleanSha256 }
  },
  canModify() {
    if (stale || hasUnconfirmedDraft()) {
      return { ok: false, reason: '当前有未确认的属性草稿，请先取消或确认后再应用候选。' }
    }
    if (bufferDirtySinceLoad) {
      return { ok: false, reason: '当前编辑缓冲存在未保存修改，已阻止应用旧选择。' }
    }
    return { ok: true }
  },
  isAvailable() {
    return { valid: documentValid, readOnly, busy }
  },
  onApplied(event) {
    invalidateSuggestion()
    candidateApply?.invalidate()
    pendingDraft = null
    pickedElementId = ''
    applyToView(event, event.targetScreenId)
    setOverlay('none', true)
    const appliedScreen = findScreen(event.document, event.targetScreenId)?.name ?? '目标画板'
    const label = event.chosenSlot === 'a' ? '方案 A' : '方案 B'
    showBanner(`已将「${appliedScreen}」的${label}应用到编辑缓冲。请按 Cmd+S 保存到磁盘。`, 'info')
    updateControls()
  },
  onExternalUpdate(document, version) {
    if (version >= documentVersion) {
      ++loadVerifyRevision
      documentVersion = version
      documentValid = true
      invalidateSuggestion()
      candidateApply?.invalidate()
      loadDocument(document)
      refreshBufferHash(serializeDesignDocument(document), true)
      updateControls()
    }
  },
  onCancel() {
    setOverlay('none', true)
  },
  async runExclusive(action) {
    if (busy) return
    busy = true
    updateControls()
    try {
      await action()
    } finally {
      busy = false
      updateControls()
    }
  }
})

suggestionRequestButton.addEventListener(
  'click',
  editorAction(async () => {
    if (!documentModel || !pickedElementId) {
      return
    }
    if (pendingDraft?.kind === 'copy' && pendingDraft.elementId === pickedElementId) {
      suggestionStatus.textContent = '所选元素还有未确认的属性预览，请先处理后再发起。'
      return
    }
    const version = documentVersion
    const request = await suggestions.request(
      { document: documentModel, version },
      { screenId: currentScreenId, elementId: pickedElementId },
      intentField.value
    )
    if (version !== documentVersion) {
      closeSuggestion('文档已改变。请重新发起文案请求。')
      return
    }
    suggestionOut.value = request.text
    suggestionIn.value = ''
    suggestionStatus.textContent = '已生成请求。请手动复制给你现有的 agent，并粘贴返回的 JSON。'
    paintSuggestion(null)
  }, showSuggestionError)
)

suggestionCopyButton.addEventListener('click', () => {
  suggestionOut.focus()
  suggestionOut.select()
  suggestionStatus.textContent = '已选中请求文本，请用系统复制快捷键。'
})

suggestionIn.addEventListener('input', () => {
  if (!copyPreview.hidden) {
    suggestions.discardPreview()
    paintSuggestion(null)
    suggestionStatus.textContent = '结果已变更，需重新预览。'
  }
})

suggestionPreviewButton.addEventListener(
  'click',
  editorAction(async () => {
    const preview = await suggestions.preview(suggestionIn.value)
    if (suggestions.hasRequest) {
      paintSuggestion(preview)
      suggestionStatus.textContent = readOnly ? '只读预览：此文档不允许写入。' : '仅预览，尚未写入。'
    }
  }, showSuggestionError)
)

suggestionCancelButton.addEventListener('click', () => {
  closeSuggestion('已取消建议，未写入。')
})

suggestionApplyButton.addEventListener(
  'click',
  editorAction(async () => {
    applyToView(await suggestions.apply())
    candidateApply?.invalidate()
  abReview?.invalidate()
    closeSuggestion('已应用到缓冲。使用 Orca Save 才会写入文件。')
  }, showSuggestionError)
)

suggestionUndoButton.addEventListener(
  'click',
  editorAction(async () => {
    applyToView(await suggestions.undo())
    candidateApply?.invalidate()
  abReview?.invalidate()
    closeSuggestion('已撤销最近 AI 文案，其他编辑保留。使用 Orca Save 才会写入文件。')
  }, showSuggestionError)
)

const reportBufferError = (error: unknown) => {
  showBanner(error instanceof Error ? error.message : `读取失败：${errorCode(error) ?? 'action_failed'}`)
}

function reportOpenError(error: unknown) {
  const detail = error instanceof Error ? error.message : `读取失败：${errorCode(error) ?? 'action_failed'}`
  const code = errorCode(error)
  const message = `无法打开此设计稿${code ? `（${code}）` : ''}：${detail}。请用文本编辑器修复后保存，再点「重新读取文件」，或关闭后重新打开。未写入该文件。`
  showBanner(message)
  if (!documentModel) {
    const note = globalThis.document.createElement('p')
    note.dataset.role = 'open-error'
    note.textContent = message
    stage.replaceChildren(note)
  }
}

const confirmInlineDraft = editorAction(async () => {
  const draft = pendingDraft
  if (stale || readOnly || !documentValid || !draft || !isInlineDraftModified(draft) || !documentModel) {
    return
  }
  if (draft.documentId !== documentModel.documentId || draft.screenId !== currentScreenId) {
    pendingDraft = null
    paintStage()
    inspector.setPropsFeedback('画板或选区已切换，未将旧草稿写入其他节点。', 'danger')
    return
  }
  const observedReadOnlySeq = readOnlyRevision
  const handleCommitConflict = (result: { outside: DesignDocument; version: number; readOnly: boolean }) => {
    stale = true
    invalidateSuggestion()
    candidateApply?.invalidate()
    abReview?.invalidate()
    if (result.version >= documentVersion) {
      const newerSameVersionPermission =
        result.version === documentVersion && readOnlyRevision !== observedReadOnlySeq
      documentVersion = result.version
      if (!newerSameVersionPermission) {
        readOnly = result.readOnly
      }
      documentValid = true
      loadDocument(result.outside)
      refreshBufferHash(serializeDesignDocument(result.outside), true)
    }
    syncStaleBanner('提交被拒绝：')
  }
  if (draft.kind === 'copy') {
    if (draft.elementId !== pickedElementId) {
      pendingDraft = null
      paintStage()
      inspector.setPropsFeedback('选区已变化，未将旧草稿写入其他节点。', 'danger')
      return
    }
    const result = await commitCopyEdit(documentApi, {
      baseVersion: draft.baseVersion,
      documentId: draft.documentId,
      screenId: draft.screenId,
      elementId: draft.elementId,
      elementKind: draft.elementKind,
      text: draft.text
    })
    if (result.status === 'applied') {
      invalidateSuggestion()
      candidateApply?.invalidate()
      abReview?.invalidate()
      pendingDraft = null
      stale = false
      showBanner(null)
      applyToView(result)
      inspector.setPropsFeedback('已写入缓冲。请使用 Cmd+S 保存到磁盘。', 'success')
      return
    }
    if (result.status === 'conflict') {
      handleCommitConflict(result)
      return
    }
    const msg =
      result.status === 'invalid'
        ? result.error
        : result.code === 'not_permitted'
          ? '宿主拒绝写入（文档为只读），未修改当前内容。'
          : result.code === 'too_large'
            ? '设计稿体积超出宿主限制，未修改当前内容。'
            : `写入失败：${result.code}`
    inspector.setPropsFeedback(msg, 'danger')
    showBanner(msg)
    return
  }

  if (draft.kind === 'badge') {
    if (draft.badgeId !== pickedElementId) {
      pendingDraft = null
      paintStage()
      inspector.setPropsFeedback('选区已变化，未将旧草稿写入其他徽标。', 'danger')
      return
    }
    const badgeResult = await commitBadgeAppearanceEdit(documentApi, {
      baseVersion: draft.baseVersion,
      documentId: draft.documentId,
      screenId: draft.screenId,
      badgeId: draft.badgeId,
      patch: badgePatchFromDraft(draft)
    })
    if (badgeResult.status === 'applied') {
      invalidateSuggestion()
      candidateApply?.invalidate()
      abReview?.invalidate()
      pendingDraft = null
      stale = false
      showBanner(null)
      applyToView(badgeResult)
      inspector.setPropsFeedback('徽标属性已写入缓冲。请使用 Cmd+S 保存到磁盘。', 'success')
      return
    }
    if (badgeResult.status === 'conflict') {
      handleCommitConflict(badgeResult)
      return
    }
    const badgeMsg =
      badgeResult.status === 'invalid'
        ? badgeResult.error
        : badgeResult.code === 'not_permitted'
          ? '宿主拒绝写入（文档为只读），未修改当前内容。'
          : badgeResult.code === 'too_large'
            ? '设计稿体积超出宿主限制，未修改当前内容。'
            : `写入失败：${badgeResult.code}`
    inspector.setPropsFeedback(badgeMsg, 'danger')
    showBanner(badgeMsg)
    return
  }

  if (draft.kind === 'text') {
    if (draft.textId !== pickedElementId) {
      pendingDraft = null
      paintStage()
      inspector.setPropsFeedback('选区已变化，未将旧草稿写入其他文案。', 'danger')
      return
    }
    const textResult = await commitTextAppearanceEdit(documentApi, {
      baseVersion: draft.baseVersion,
      documentId: draft.documentId,
      screenId: draft.screenId,
      textId: draft.textId,
      patch: textPatchFromDraft(draft)
    })
    if (textResult.status === 'applied') {
      invalidateSuggestion()
      candidateApply?.invalidate()
      abReview?.invalidate()
      pendingDraft = null
      stale = false
      showBanner(null)
      applyToView(textResult)
      inspector.setPropsFeedback('文案属性已写入缓冲。请使用 Cmd+S 保存到磁盘。', 'success')
      return
    }
    if (textResult.status === 'conflict') {
      handleCommitConflict(textResult)
      return
    }
    const textMsg =
      textResult.status === 'invalid'
        ? textResult.error
        : textResult.code === 'not_permitted'
          ? '宿主拒绝写入（文档为只读），未修改当前内容。'
          : textResult.code === 'too_large'
            ? '设计稿体积超出宿主限制，未修改当前内容。'
            : `写入失败：${textResult.code}`
    inspector.setPropsFeedback(textMsg, 'danger')
    showBanner(textMsg)
    return
  }

  // Card layout draft commit
  if (draft.cardId !== pickedElementId) {
    pendingDraft = null
    paintStage()
    inspector.setPropsFeedback('选区已变化，未将旧草稿写入其他卡片。', 'danger')
    return
  }
  const result = await commitCardLayoutEdit(documentApi, {
    baseVersion: draft.baseVersion,
    documentId: draft.documentId,
    screenId: draft.screenId,
    cardId: draft.cardId,
    patch: cardPatchFromDraft(draft)
  })
  if (result.status === 'applied') {
    invalidateSuggestion()
    candidateApply?.invalidate()
    abReview?.invalidate()
    pendingDraft = null
    stale = false
    showBanner(null)
    applyToView(result)
    inspector.setPropsFeedback('卡片属性已写入缓冲。请使用 Cmd+S 保存到磁盘。', 'success')
    return
  }
  if (result.status === 'conflict') {
    handleCommitConflict(result)
    return
  }
  const msg =
    result.status === 'invalid'
      ? result.error
      : result.code === 'not_permitted'
        ? '宿主拒绝写入（文档为只读），未修改当前内容。'
        : result.code === 'too_large'
          ? '设计稿体积超出宿主限制，未修改当前内容。'
          : `写入失败：${result.code}`
  inspector.setPropsFeedback(msg, 'danger')
  showBanner(msg)
}, reportBufferError)

let lastRecoverySucceeded = false

const runRecoverStaleDraft = editorAction(async () => {
  lastRecoverySucceeded = false
  const draft = pendingDraft
  if (!stale || !draft || !isInlineDraftModified(draft)) {
    return
  }
  const verifySeq = ++loadVerifyRevision
  const observedReadOnlySeq = readOnlyRevision
  const raw = await documentApi.get()
  let latest: CopyBuffer
  try {
    latest = await decodeAndVerifyBuffer(raw)
  } catch (error) {
    if (verifySeq === loadVerifyRevision) {
      documentValid = false
    }
    throw error
  }
  if (verifySeq !== loadVerifyRevision || latest.version < documentVersion || !stale || pendingDraft !== draft) {
    return
  }
  const newerSameVersionPermission =
    latest.version === documentVersion && readOnlyRevision !== observedReadOnlySeq
  const effectiveReadOnly = newerSameVersionPermission ? readOnly : latest.readOnly
  documentVersion = latest.version
  if (!newerSameVersionPermission) {
    readOnly = latest.readOnly
  }
  documentValid = true
  if (raw.content.kind === 'text') {
    refreshBufferHash(raw.content.text, true)
  }
  const rebased = rebaseInlineDraftForRecovery(draft, {
    document: latest.document,
    version: latest.version,
    valid: true,
    readOnly: effectiveReadOnly
  })
  if (rebased.status !== 'recoverable') {
    candidateApply?.invalidate()
    abReview?.invalidate()
    loadDocument(latest.document)
    syncStaleBanner()
    return
  }
  pendingDraft = rebased.rebasedDraft
  stale = false
  currentScreenId = rebased.rebasedDraft.screenId
  pickedElementId = inlineDraftTargetId(rebased.rebasedDraft)
  candidateApply?.invalidate()
  abReview?.invalidate()
  loadDocument(latest.document, rebased.rebasedDraft.screenId)
  showBanner(null)
  revealPickedInStage()
  lastRecoverySucceeded = true
}, reportOpenError)

async function recoverStaleDraft() {
  await runRecoverStaleDraft()
  if (lastRecoverySucceeded) {
    lastRecoverySucceeded = false
    inspector.focusPrimary()
  }
}

const resumeFromLatest = editorAction(async () => {
  const verifySeq = ++loadVerifyRevision
  const observedReadOnlySeq = readOnlyRevision
  const raw = await documentApi.get()
  let latest
  try {
    latest = await decodeAndVerifyBuffer(raw)
  } catch (error) {
    if (verifySeq === loadVerifyRevision) {
      documentValid = false
    }
    throw error
  }
  if (verifySeq !== loadVerifyRevision) {
    return
  }
  const newerSameVersionPermission =
    latest.version === documentVersion && readOnlyRevision !== observedReadOnlySeq
  const wasInvalid = !documentValid
  pendingDraft = null
  stale = false
  documentVersion = latest.version
  if (!newerSameVersionPermission) {
    readOnly = latest.readOnly
  }
  documentValid = true
  candidateApply?.invalidate()
  abReview?.invalidate()
  loadDocument(latest.document)
  if (raw.content.kind === 'text') {
    refreshBufferHash(raw.content.text, true)
  }
  showBanner(null)
  inspector.setPropsFeedback(wasInvalid ? '已重新读取文件。' : '已切换到最新版。', 'muted')
}, reportOpenError)

recoverButton.addEventListener('click', () => {
  void recoverStaleDraft()
})

resumeButton.addEventListener('click', () => {
  void resumeFromLatest()
})

updateControls()
// Wait for the frame's initial document. Subsequent notifications need the raw version,
// which the decoded session's onReplace callback does not carry.
try {
  const initialSession = await start()
  initialSession.dispose()
} catch (error) {
  documentValid = false
  reportOpenError(error)
}
documentApi.onDidChange((incoming) => {
  if (incoming.version < documentVersion) {
    return
  }
  if (incoming.version === documentVersion) {
    readOnly = incoming.readOnly
    readOnlyRevision += 1
    if (stale) {
      syncStaleBanner()
    }
    updateControls()
    return
  }
  const verifySeq = ++loadVerifyRevision
  documentVersion = incoming.version
  readOnly = incoming.readOnly
  readOnlyRevision += 1
  invalidateSuggestion()
  candidateApply?.invalidate()
  abReview?.invalidate()
  stale = hasUnconfirmedDraft()
  try {
    const decoded = decodeBuffer(incoming)
    if (!hasImageNodes(decoded.document)) {
      documentValid = true
      loadDocument(decoded.document)
      if (incoming.content.kind === 'text') {
        refreshBufferHash(incoming.content.text, true)
      }
      if (stale) {
        syncStaleBanner()
      } else {
        showBanner(null)
      }
      updateControls()
      return
    }
    documentValid = false
    if (stale) {
      showBanner('文档已被外部更新，正在校验最新版资源，校验完成前暂不能恢复旧草稿。', 'danger', { canRecover: false })
    }
    updateControls()
    void verifyDesignDocumentImages(decoded.document).then(
      () => {
        if (verifySeq !== loadVerifyRevision || incoming.version !== documentVersion) {
          return
        }
        documentValid = true
        loadDocument(decoded.document)
        if (incoming.content.kind === 'text') {
          refreshBufferHash(incoming.content.text, true)
        }
        if (stale) {
          syncStaleBanner()
        } else {
          showBanner(null)
        }
        updateControls()
      },
      (error) => {
        if (verifySeq !== loadVerifyRevision || incoming.version !== documentVersion) {
          return
        }
        documentValid = false
        reportOpenError(error)
        updateControls()
      }
    )
  } catch (error) {
    documentValid = false
    reportOpenError(error)
    updateControls()
  }
})
