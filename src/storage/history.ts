import { sharedStockMoves } from '../domain/types';
import { cloneEditorDocument } from './editorDocument';
import { withLiveTextSelection, withoutTextSelection } from '../domain/text';
import {
  HISTORY_DEPTH,
  isInkUndoPatch,
  type EditorDocument,
  type EditorHistory,
  type EditorHistoryEntry,
  type InkUndoPixels,
} from './types';

function cloneHistoryStackDocument(doc: EditorDocument): EditorDocument {
  return withoutTextSelection(cloneEditorDocument(doc));
}

export function createEditorHistory(doc: EditorDocument): EditorHistory {
  return {
    present: cloneEditorDocument(doc),
    past: [],
    future: [],
  };
}

export function isViewOnlyHistoryAction(actionType: string): boolean {
  return (
    actionType === 'selectPage' ||
    actionType === 'focusWorkspacePage' ||
    actionType === 'setTool' ||
    actionType === 'setToolProperties' ||
    actionType === 'setWorkspaceView' ||
    actionType === 'setStockView' ||
    actionType === 'setPdfView' ||
    actionType === 'selectClip' ||
    actionType === 'selectClips' ||
    actionType === 'selectText' ||
    actionType === 'selectTexts' ||
    actionType === 'setUiLayout'
  );
}

function cloneInkUndoPixels(value: InkUndoPixels): InkUndoPixels {
  if (value instanceof ArrayBuffer) {
    return value.slice(0);
  }
  if (isInkUndoPatch(value)) {
    return { canvas: cloneInkUndoPixels(value.canvas) as OffscreenCanvas, x: value.x, y: value.y };
  }
  const copy = new OffscreenCanvas(value.width, value.height);
  copy.getContext('2d')?.drawImage(value, 0, 0);
  return copy;
}

function cloneInkUndo(inkUndo: Map<string, InkUndoPixels>): Map<string, InkUndoPixels> {
  const next = new Map<string, InkUndoPixels>();
  for (const [rasterId, buffer] of inkUndo.entries()) {
    next.set(rasterId, cloneInkUndoPixels(buffer));
  }
  return next;
}

function releaseEntry(entry: EditorHistoryEntry): void {
  for (const pixels of entry.inkUndo.values()) {
    if (!(pixels instanceof ArrayBuffer)) {
      // GC を待たず canvas のバッキングストアを手放す
      const canvas = isInkUndoPatch(pixels) ? pixels.canvas : pixels;
      canvas.width = 0;
      canvas.height = 0;
    }
  }
  entry.inkUndo.clear();
}

function releaseEntries(entries: readonly EditorHistoryEntry[]): void {
  for (const entry of entries) {
    releaseEntry(entry);
  }
}

export function pushEditorHistory(
  history: EditorHistory,
  nextPresent: EditorDocument,
  inkUndo: Map<string, InkUndoPixels>,
  viewOnly: boolean,
  maxDepth = HISTORY_DEPTH,
): EditorHistory {
  if (viewOnly) {
    return {
      present: cloneEditorDocument(nextPresent),
      past: history.past,
      future: history.future,
    };
  }
  const pastEntry: EditorHistoryEntry = {
    doc: cloneHistoryStackDocument(history.present),
    inkUndo: cloneInkUndo(inkUndo),
  };
  const past = [...history.past, pastEntry];
  const depth = Math.max(1, Math.floor(maxDepth));
  while (past.length > depth) {
    const dropped = past.shift();
    if (dropped) {
      releaseEntry(dropped);
    }
  }
  releaseEntries(history.future);
  return {
    present: cloneEditorDocument(nextPresent),
    past,
    future: [],
  };
}

// 登録以前の履歴では、共通側に新しい行が存在しない。さらに前まで戻しても再出現させない。
export function recordSharedDeposit(history: EditorHistory, rowIds: string[]): EditorHistory {
  return {
    ...history,
    past: history.past.map(entry => ({
      ...entry,
      doc: {
        ...entry.doc,
        [sharedStockMoves]: new Set([...(entry.doc[sharedStockMoves] ?? []), ...rowIds]),
      },
    })),
  };
}

export function trimEditorHistoryDepth(history: EditorHistory, maxDepth: number): EditorHistory {
  const depth = Math.max(1, Math.floor(maxDepth));
  if (history.past.length <= depth) {
    return history;
  }
  const drop = history.past.length - depth;
  const kept = history.past.slice(drop);
  for (const entry of history.past.slice(0, drop)) {
    releaseEntry(entry);
  }
  return {
    present: history.present,
    past: kept,
    future: history.future,
  };
}

export type InkRestoreSink = {
  restoreRaster(rasterId: string, png: InkUndoPixels): void;
  /** `like` is the entry about to be restored; a patch there is answered with the same rect. */
  captureRaster(rasterId: string, like?: InkUndoPixels): InkUndoPixels | undefined;
  invalidateThumb(rasterId: string): void;
};

export function undoEditorHistory(
  history: EditorHistory,
  ink: InkRestoreSink,
): EditorHistory | null {
  if (history.past.length === 0) {
    return null;
  }
  const past = [...history.past];
  const entry = past.pop();
  if (!entry) {
    return null;
  }
  const futureInkUndo = new Map<string, InkUndoPixels>();
  for (const [rasterId, pixels] of entry.inkUndo.entries()) {
    const current = ink.captureRaster(rasterId, pixels);
    if (current) {
      futureInkUndo.set(rasterId, current);
    }
  }
  for (const [rasterId, png] of entry.inkUndo.entries()) {
    ink.restoreRaster(rasterId, cloneInkUndoPixels(png));
    ink.invalidateThumb(rasterId);
  }
  releaseEntry(entry);
  const futureEntry: EditorHistoryEntry = {
    doc: cloneHistoryStackDocument(history.present),
    inkUndo: futureInkUndo,
  };
  return {
    present: withLiveTextSelection(cloneEditorDocument(entry.doc), history.present),
    past,
    future: [futureEntry, ...history.future],
  };
}

export function redoEditorHistory(
  history: EditorHistory,
  ink: InkRestoreSink,
): EditorHistory | null {
  if (history.future.length === 0) {
    return null;
  }
  const future = [...history.future];
  const entry = future.shift();
  if (!entry) {
    return null;
  }
  const pastInkUndo = new Map<string, InkUndoPixels>();
  for (const [rasterId, pixels] of entry.inkUndo.entries()) {
    const current = ink.captureRaster(rasterId, pixels);
    if (current) {
      pastInkUndo.set(rasterId, current);
    }
  }
  for (const [rasterId, png] of entry.inkUndo.entries()) {
    ink.restoreRaster(rasterId, cloneInkUndoPixels(png));
    ink.invalidateThumb(rasterId);
  }
  releaseEntry(entry);
  const pastEntry: EditorHistoryEntry = {
    doc: cloneHistoryStackDocument(history.present),
    inkUndo: pastInkUndo,
  };
  return {
    present: withLiveTextSelection(cloneEditorDocument(entry.doc), history.present),
    past: [...history.past, pastEntry],
    future,
  };
}
