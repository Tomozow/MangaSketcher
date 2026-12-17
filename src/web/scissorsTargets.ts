import type { PageId, Rect, TextId } from '@/src/domain/types';
import type { EditorDocument } from '@/src/storage/types';
import type { StripFrame } from '@/src/domain/stripGeometry';
import { rectsOverlap } from '@/src/domain/text';
import { stockedClipIds, stockedTextIds } from '@/src/domain/stockItems';
import { rectTouchesPolygon } from './clip/clipGeometry';
import { pageBoxToWorld } from './gestures/elementInteraction';

// ページと台紙をワールド座標で判定し、格納中の素材を除く。
export function collectTextIdsInWorldRect(
  present: EditorDocument,
  frames: StripFrame[],
  worldRect: Rect,
): TextId[] {
  return collectTextIdsWhere(present, frames, (box) => rectsOverlap(box, worldRect));
}

export function collectTextIdsInWorldPolygon(
  present: EditorDocument,
  frames: StripFrame[],
  points: Array<{ x: number; y: number }>,
): TextId[] {
  return collectTextIdsWhere(present, frames, (box) => rectTouchesPolygon(box, points));
}

function collectTextIdsWhere(
  present: EditorDocument,
  frames: StripFrame[],
  hits: (box: Rect) => boolean,
): TextId[] {
  const ids: TextId[] = [];
  const frameByPage = new Map<PageId, StripFrame>();
  for (const frame of frames) {
    if (frame.slot.kind === 'page') {
      frameByPage.set(frame.slot.pageId, frame);
    }
  }
  for (const [pageId, page] of Object.entries(present.pages)) {
    const frame = frameByPage.get(pageId);
    if (!frame) {
      continue;
    }
    for (const text of page.texts) {
      const world = pageBoxToWorld(frame, text.box, present.rasterWidth, present.rasterHeight);
      if (hits(world)) {
        ids.push(text.id);
      }
    }
  }
  const hiddenTexts = stockedTextIds(present.stock);
  for (const id of present.trashTexts ?? []) {
    hiddenTexts.add(id);
  }
  for (const text of present.pasteboardTexts) {
    if (hiddenTexts.has(text.id)) {
      continue;
    }
    if (hits(text.box)) {
      ids.push(text.id);
    }
  }
  return ids;
}

export function eligibleScissorsClips(present: EditorDocument) {
  const hidden = stockedClipIds(present.stock);
  for (const id of present.trashClips ?? []) {
    hidden.add(id);
  }
  return present.pasteboardClips.filter((clip) => !hidden.has(clip.id));
}
