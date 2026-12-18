import { assignOverlappingTextsToClips } from '../../../domain/stockClipAttach';
import { createEditorHistory, reduceEditorHistory } from '../../../domain/history';
import { collectTextIdsInWorldRect, collectTextIdsInWorldPolygon, eligibleScissorsClips } from '../../scissorsTargets';
import { describe, expect, test, vi } from 'vitest';

import { createEditorDocument, sequentialIds } from '../../../domain/document';
import { reduceEditorDocument } from '../../../domain/editorReducer';
import { brushRadius } from '../../../domain/pointers';
import type { StrokePoint } from '../../../domain/stroke';

import { FakeOffscreenCanvas, countAlphaPixels } from '../fakeCanvas';
import { InkEngine, wireInkAutosave } from '../InkEngine';
import { drawBrushStroke } from '../strokeDraw';

const TEST_W = 64;
const TEST_H = 64;

function createTestEngine() {
  const factory = (width: number, height: number) =>
    new FakeOffscreenCanvas(width, height) as unknown as OffscreenCanvas;
  const encodePng = async (canvas: OffscreenCanvas) => {
    const fake = canvas as unknown as FakeOffscreenCanvas;
    const blob = await fake.convertToBlob();
    return blob.arrayBuffer();
  };
  return new InkEngine({
    rasterWidth: TEST_W,
    rasterHeight: TEST_H,
    emptyPng: new ArrayBuffer(0),
    canvasFactory: factory,
    encodePng,
  });
}

function inkLine(points: StrokePoint[]): StrokePoint[] {
  return points;
}

describe('InkEngine production pixel truth', () => {
  test('commitInkBake carries rasterId only; fake InkEngine canvas mutates on bake', async () => {
    const doc = createEditorDocument({
      projectId: 'p1',
      name: 'ink',
      pageCount: 1,
      rasterWidth: TEST_W,
      rasterHeight: TEST_H,
      ids: sequentialIds('page'),
    });
    const page = doc.pages[doc.workspaceOrder[0]!]!;
    const engine = createTestEngine();
    engine.registerRaster(page.rasterId);

    const overlayCtx = engine.beginPenOverlay(page.rasterId);
    drawBrushStroke(overlayCtx, inkLine([{ x: 10, y: 10, pressure: 1 }]), {
      color: '#000000',
      lineWidth: 8,
      globalAlpha: 1,
      composite: 'source-over',
    });

    const beforeBake = countAlphaPixels(engine.getHotContext(page.rasterId)!, TEST_W, TEST_H);
    expect(beforeBake).toBe(0);

    const undoPng = engine.bakePenOverlay(page.rasterId);
    const afterBake = countAlphaPixels(engine.getHotContext(page.rasterId)!, TEST_W, TEST_H);
    expect(afterBake).toBeGreaterThan(0);
    expect(undoPng.byteLength).toBeGreaterThan(0);

    const action = { type: 'commitInkBake' as const, rasterId: page.rasterId };
    expect('data' in action).toBe(false);
    expect(Object.keys(action)).toEqual(['type', 'rasterId']);

    const next = reduceEditorDocument(doc, action, sequentialIds('id'));
    expect(next.inkGeneration).toBe(1);
    expect(next.pages[page.id]).toEqual(doc.pages[page.id]);

    await vi.waitFor(() => {
      expect(engine.encodedPng.get(page.rasterId)?.byteLength).toBeGreaterThan(0);
    });
  });

  test('eraseDirect on page canvas decreases alpha>0 pixels; overlay-only does not pass', () => {
    const rasterId = 'p1:page:a';
    const engine = createTestEngine();
    engine.registerRaster(rasterId);

    const pageCtx = engine.decode(rasterId).getContext('2d')!;
    pageCtx.fillStyle = '#000000';
    pageCtx.globalAlpha = 1;
    pageCtx.fillRect(8, 8, 20, 20);
    const beforeErase = countAlphaPixels(pageCtx, TEST_W, TEST_H);
    expect(beforeErase).toBeGreaterThan(0);

    const eraseCtx = engine.beginEraseDirect(rasterId);
    drawBrushStroke(eraseCtx, inkLine([{ x: 18, y: 18, pressure: 1 }]), {
      color: '#000000',
      lineWidth: brushRadius(28, 1, 'pencil') * 2,
      globalAlpha: 1,
      composite: 'destination-out',
    });
    engine.finishEraseDirect(rasterId);

    const afterErase = countAlphaPixels(engine.getHotContext(rasterId)!, TEST_W, TEST_H);
    expect(afterErase).toBeLessThan(beforeErase);

    const engine2 = createTestEngine();
    const rasterId2 = 'p1:page:b';
    engine2.registerRaster(rasterId2);
    const pageCtx2 = engine2.decode(rasterId2).getContext('2d')!;
    pageCtx2.fillStyle = '#000000';
    pageCtx2.fillRect(8, 8, 20, 20);
    const pageBeforeOverlayErase = countAlphaPixels(pageCtx2, TEST_W, TEST_H);

    const overlayOnly = new FakeOffscreenCanvas(TEST_W, TEST_H);
    const overlayCtx = overlayOnly.getContext('2d')!;
    drawBrushStroke(overlayCtx, inkLine([{ x: 18, y: 18, pressure: 1 }]), {
      color: '#000000',
      lineWidth: 20,
      globalAlpha: 1,
      composite: 'destination-out',
    });
    const pageAfterOverlayErase = countAlphaPixels(pageCtx2, TEST_W, TEST_H);
    expect(pageAfterOverlayErase).toBe(pageBeforeOverlayErase);
  });

  test('clearRaster removes all page ink and returns undo snapshot', () => {
    const rasterId = 'p1:page:clear';
    const engine = createTestEngine();
    engine.registerRaster(rasterId);
    const pageCtx = engine.decode(rasterId).getContext('2d')!;
    pageCtx.fillStyle = '#000000';
    pageCtx.fillRect(8, 8, 20, 20);
    expect(countAlphaPixels(engine.getHotContext(rasterId)!, TEST_W, TEST_H)).toBeGreaterThan(0);

    const undo = engine.clearRaster(rasterId);
    expect(undo instanceof ArrayBuffer).toBe(false);
    expect(countAlphaPixels(engine.getHotContext(rasterId)!, TEST_W, TEST_H)).toBe(0);

    engine.restoreRasterFromUndo(rasterId, undo);
    expect(countAlphaPixels(engine.getHotContext(rasterId)!, TEST_W, TEST_H)).toBeGreaterThan(0);
  });

  test('captureRasterPixels reflects unencoded ink so undo→redo restores the stroke', () => {
    const rasterId = 'p1:page:redo-capture';
    const engine = createTestEngine();
    engine.registerRaster(rasterId);
    const overlayCtx = engine.beginPenOverlay(rasterId);
    drawBrushStroke(overlayCtx, inkLine([{ x: 10, y: 10, pressure: 1 }]), {
      color: '#000000',
      lineWidth: 8,
      globalAlpha: 1,
      composite: 'source-over',
    });
    engine.blitPenOverlay(rasterId);
    const [pre] = engine.drainPendingBakeWork(1, { encode: false });

    // encode has not run: encodedPng is stale, hot has the stroke
    const captured = engine.captureRasterPixels(rasterId)!;
    engine.restoreRasterFromUndo(rasterId, pre!.canvas);
    expect(countAlphaPixels(engine.getHotContext(rasterId)!, TEST_W, TEST_H)).toBe(0);

    engine.restoreRasterFromUndo(rasterId, captured);
    expect(countAlphaPixels(engine.getHotContext(rasterId)!, TEST_W, TEST_H)).toBeGreaterThan(0);
  });

  test('100× setWorkspaceView does not clone pages or allocate Uint8ClampedArray', () => {
    const doc = createEditorDocument({
      projectId: 'p1',
      name: 'pan',
      pageCount: 2,
      ids: sequentialIds('page'),
    });
    const pageRefs = doc.workspaceOrder.map((id) => doc.pages[id]);
    const Uint8Spy = vi.spyOn(globalThis, 'Uint8ClampedArray');

    let current = doc;
    for (let i = 0; i < 100; i += 1) {
      current = reduceEditorDocument(
        current,
        { type: 'setWorkspaceView', zoom: 1 + i * 0.01, panX: i, panY: -i },
        sequentialIds('id'),
      );
    }

    for (let i = 0; i < doc.workspaceOrder.length; i += 1) {
      expect(current.pages[doc.workspaceOrder[i]!]).toBe(pageRefs[i]);
    }
    expect(Uint8Spy).not.toHaveBeenCalled();
    Uint8Spy.mockRestore();
  });

  test('pen overlay is full raster size and bakes 1:1 (not upscaled from display size)', () => {
    const rasterId = 'p1:page:b';
    const engine = createTestEngine();
    engine.registerRaster(rasterId);

    const overlay = engine.beginPenOverlay(rasterId);
    overlay.fillStyle = '#000000';
    overlay.fillRect(TEST_W - 4, TEST_H - 4, 2, 2);
    engine.bakePenOverlay(rasterId);

    const hotCtx = engine.getHotContext(rasterId)!;
    const corner = hotCtx.getImageData(TEST_W - 3, TEST_H - 3, 1, 1);
    expect(corner.data[3]).toBeGreaterThan(0);
  });

  test('wireInkAutosave notifies encoding and schedules 800ms save contract', async () => {
    const engine = createTestEngine();
    const rasterId = 'p1:page:c';
    engine.registerRaster(rasterId);

    const started: string[] = [];
    const completed: string[] = [];
    const scheduled: string[][] = [];

    const dispose = wireInkAutosave(engine, {
      notifyEncodingStarted: (id) => started.push(id),
      notifyEncodingComplete: (id) => completed.push(id),
      scheduleDocumentSave: (ids) => scheduled.push([...ids]),
    });

    const overlayCtx = engine.beginPenOverlay(rasterId);
    overlayCtx.fillStyle = '#000000';
    overlayCtx.fillRect(4, 4, 8, 8);
    engine.bakePenOverlay(rasterId);

    expect(started).toContain(rasterId);
    expect(scheduled.some((ids) => ids.includes(rasterId))).toBe(true);

    await vi.waitFor(() => {
      expect(completed).toContain(rasterId);
    });

    dispose();
  });

  test('hot canvas LRU evicts beyond 8 without losing encodedPng', () => {
    const engine = createTestEngine();
    for (let i = 0; i < 10; i += 1) {
      const id = `r${i}`;
      engine.registerRaster(id);
      const ctx = engine.decode(id).getContext('2d')!;
      ctx.fillStyle = '#000000';
      ctx.fillRect(i, i, 2, 2);
      engine.encodedPng.set(id, new ArrayBuffer(16));
    }
    expect(engine.hot.size).toBeLessThanOrEqual(8);
    for (let i = 0; i < 10; i += 1) {
      expect(engine.encodedPng.has(`r${i}`)).toBe(true);
    }
  });

  test('bakePenOverlay without overlay returns empty and does not throw', () => {
    const engine = createTestEngine();
    engine.registerRaster('r-missing');
    expect(engine.bakePenOverlay('r-missing').byteLength).toBe(0);
    engine.beginPenOverlay('r-missing');
    engine.bakePenOverlay('r-missing');
    expect(engine.bakePenOverlay('r-missing').byteLength).toBe(0);
  });

  test('LRU does not drop a raster that has a live pen overlay', () => {
    const engine = createTestEngine();
    engine.registerRaster('live');
    engine.beginPenOverlay('live');
    for (let i = 0; i < 10; i += 1) {
      const id = `other${i}`;
      engine.registerRaster(id);
      engine.decode(id);
    }
    expect(engine.getPenOverlayContext('live')).not.toBeNull();
    const undo = engine.bakePenOverlay('live');
    expect(undo.byteLength).toBeGreaterThanOrEqual(0);
  });

  test('LRU does not evict pinned visible rasters', () => {
    const engine = createTestEngine();
    for (let i = 0; i < 10; i += 1) {
      engine.registerRaster(`r${i}`);
    }
    engine.setPinnedHotRasterIds(['r0', 'r1']);
    for (let i = 0; i < 10; i += 1) {
      engine.decode(`r${i}`);
    }
    expect(engine.hot.has('r0')).toBe(true);
    expect(engine.hot.has('r1')).toBe(true);
  });

  test('LRU does not evict a clip that has not encoded yet', () => {
    const engine = createTestEngine();
    const pinned = Array.from({ length: 10 }, (_, i) => `page${i}`);
    engine.setPinnedHotRasterIds(pinned);
    for (const id of pinned) {
      engine.registerRaster(id);
      engine.decode(id);
    }
    const pageId = 'page0';
    const clipId = 'clip-fresh';
    const pageCtx = engine.getHotContext(pageId)!;
    pageCtx.fillStyle = '#000000';
    pageCtx.fillRect(4, 4, 8, 8);
    engine.marqueeCut(pageId, clipId, { x: 4, y: 4, width: 8, height: 8 });
    expect(engine.hot.has(clipId)).toBe(true);
    expect(countAlphaPixels(engine.getHotContext(clipId)!, 8, 8)).toBeGreaterThan(0);
  });

  test('duplicateRaster copies clip pixels onto a new raster id', () => {
    const engine = createTestEngine();
    const pageId = 'page0';
    engine.registerRaster(pageId);
    const pageCtx = engine.getHotContext(pageId)!;
    pageCtx.fillStyle = '#000000';
    pageCtx.fillRect(4, 4, 8, 8);
    engine.marqueeCut(pageId, 'clip-src', { x: 4, y: 4, width: 8, height: 8 });
    const sourceAlpha = countAlphaPixels(engine.getHotContext('clip-src')!, 8, 8);
    expect(engine.duplicateRaster('clip-src', 'clip-copy')).toBe(true);
    expect(countAlphaPixels(engine.getHotContext('clip-copy')!, 8, 8)).toBe(sourceAlpha);
  });

  test('registerRaster blits png onto an already-created empty hot canvas', async () => {
    const src = createTestEngine();
    const rasterId = 'late-png';
    src.registerRaster(rasterId);
    const overlayCtx = src.beginPenOverlay(rasterId);
    overlayCtx.fillStyle = '#000000';
    overlayCtx.fillRect(4, 4, 10, 10);
    src.bakePenOverlay(rasterId);
    await vi.waitFor(() => {
      expect(src.encodedPng.get(rasterId)?.byteLength).toBeGreaterThan(0);
    });
    const png = src.encodedPng.get(rasterId)!;
    const expected = countAlphaPixels(src.getHotContext(rasterId)!, TEST_W, TEST_H);
    expect(expected).toBeGreaterThan(0);

    const dest = createTestEngine();
    dest.decode(rasterId);
    expect(countAlphaPixels(dest.getHotContext(rasterId)!, TEST_W, TEST_H)).toBe(0);
    dest.registerRaster(rasterId, png);
    await vi.waitFor(() => {
      expect(countAlphaPixels(dest.getHotContext(rasterId)!, TEST_W, TEST_H)).toBeGreaterThan(0);
    });
  });

  test('restoreRasterFromPng applies undo snapshot without browser PNG decode', () => {
    const rasterId = 'p1:page:undo-snapshot';
    const engine = createTestEngine();
    engine.registerRaster(rasterId);

    const overlayCtx = engine.beginPenOverlay(rasterId);
    overlayCtx.fillStyle = '#000000';
    overlayCtx.fillRect(4, 4, 10, 10);
    engine.bakePenOverlay(rasterId);
    const afterFirstBake = countAlphaPixels(engine.getHotContext(rasterId)!, TEST_W, TEST_H);
    expect(afterFirstBake).toBeGreaterThan(0);

    const overlayCtx2 = engine.beginPenOverlay(rasterId);
    overlayCtx2.fillStyle = '#000000';
    overlayCtx2.fillRect(20, 20, 10, 10);
    const undoPng = engine.bakePenOverlay(rasterId);
    expect(undoPng.byteLength).toBe(8 + TEST_W * TEST_H * 4);
    const afterSecondBake = countAlphaPixels(engine.getHotContext(rasterId)!, TEST_W, TEST_H);
    expect(afterSecondBake).toBeGreaterThan(afterFirstBake);

    const overlayCtx3 = engine.beginPenOverlay(rasterId);
    overlayCtx3.fillStyle = '#000000';
    overlayCtx3.fillRect(30, 30, 10, 10);
    engine.bakePenOverlay(rasterId);

    engine.restoreRasterFromPng(rasterId, undoPng);
    expect(countAlphaPixels(engine.getHotContext(rasterId)!, TEST_W, TEST_H)).toBe(afterFirstBake);
  });

  test('stale encode completions do not overwrite encodedPng after rapid bakes', async () => {
    let resolveFirst: ((buffer: ArrayBuffer) => void) | undefined;
    let encodeCall = 0;
    const factory = (width: number, height: number) =>
      new FakeOffscreenCanvas(width, height) as unknown as OffscreenCanvas;
    const encodePng = async (canvas: OffscreenCanvas) => {
      encodeCall += 1;
      const fake = canvas as unknown as FakeOffscreenCanvas;
      if (encodeCall === 1) {
        return new Promise<ArrayBuffer>((resolve) => {
          resolveFirst = resolve;
        });
      }
      const blob = await fake.convertToBlob();
      return blob.arrayBuffer();
    };
    const engine = new InkEngine({
      rasterWidth: TEST_W,
      rasterHeight: TEST_H,
      emptyPng: new ArrayBuffer(0),
      canvasFactory: factory,
      encodePng,
    });
    const rasterId = 'p1:page:race';
    engine.registerRaster(rasterId);

    const stroke = (x: number) => {
      const overlayCtx = engine.beginPenOverlay(rasterId);
      overlayCtx.fillStyle = '#000000';
      overlayCtx.fillRect(x, x, 12, 12);
      engine.bakePenOverlay(rasterId);
    };

    stroke(4);
    stroke(20);

    await vi.waitFor(() => {
      expect(engine.encodedPng.get(rasterId)?.byteLength).toBeGreaterThan(0);
    });
    const freshBytes = engine.encodedPng.get(rasterId)!.slice(0);
    const freshAlpha = countAlphaPixels(engine.getHotContext(rasterId)!, TEST_W, TEST_H);

    resolveFirst!(new ArrayBuffer(8));
    await new Promise((resolve) => setTimeout(resolve, 0));

    expect(engine.encodedPng.get(rasterId)?.byteLength).toBe(freshBytes.byteLength);
    expect(countAlphaPixels(engine.getHotContext(rasterId)!, TEST_W, TEST_H)).toBe(freshAlpha);
  });

  test('registerRaster uses PNG IHDR size instead of page raster size', () => {
    const engine = createTestEngine();
    const buf = new ArrayBuffer(24);
    const view = new DataView(buf);
    view.setUint32(0, 0x89504e47);
    view.setUint32(4, 0x0d0a1a0a);
    view.setUint32(8, 13);
    view.setUint32(12, 0x49484452);
    view.setUint32(16, 51);
    view.setUint32(20, 222);
    engine.registerRaster('proj:clip:tiny', buf);
    expect(engine.getRasterDimensions('proj:clip:tiny')).toEqual({ width: 51, height: 222 });
  });

  test('mergeClipsOntoRaster composites offset clips and keeps the sources', () => {
    const engine = createTestEngine();
    engine.registerClipRaster('clip-a', 4, 4);
    engine.registerClipRaster('clip-b', 4, 4);
    const aCtx = engine.getHotContext('clip-a')!;
    const bCtx = engine.getHotContext('clip-b')!;
    aCtx.fillStyle = '#000000';
    aCtx.fillRect(0, 0, 4, 4);
    bCtx.fillStyle = '#000000';
    bCtx.fillRect(0, 0, 4, 4);
    const merged = engine.mergeClipsOntoRaster('clip-merged', 20, 10, [
      { rasterId: 'clip-a', destLocalX: 0, destLocalY: 0, scale: 1, rotation: 0 },
      { rasterId: 'clip-b', destLocalX: 10, destLocalY: 0, scale: 1, rotation: 0 },
    ]);
    expect(merged.trim).not.toBeNull();
    expect(engine.hot.has('clip-a')).toBe(true);
    expect(engine.hot.has('clip-b')).toBe(true);
    expect(engine.getRasterDimensions('clip-merged')).toEqual({
      width: merged.trim!.width,
      height: merged.trim!.height,
    });
    const destCtx = engine.getHotContext('clip-merged')!;
    const destW = destCtx.canvas.width;
    const destH = destCtx.canvas.height;
    const left = destCtx.getImageData(1, 1, 1, 1).data[3]!;
    const gap = destCtx.getImageData(6, 1, 1, 1).data[3]!;
    const right = destCtx.getImageData(11, 1, 1, 1).data[3]!;
    expect(left).toBeGreaterThan(0);
    expect(gap).toBe(0);
    expect(right).toBeGreaterThan(0);
    expect(countAlphaPixels(destCtx, destW, destH)).toBeGreaterThan(16);
  });

  test('mergeClipsOntoRaster disposes an empty destination', () => {
    const engine = createTestEngine();
    engine.registerClipRaster('clip-empty-a', 4, 4);
    engine.registerClipRaster('clip-empty-b', 4, 4);
    const merged = engine.mergeClipsOntoRaster('clip-empty-out', 8, 8, [
      { rasterId: 'clip-empty-a', destLocalX: 0, destLocalY: 0, scale: 1, rotation: 0 },
      { rasterId: 'clip-empty-b', destLocalX: 4, destLocalY: 0, scale: 1, rotation: 0 },
    ]);
    expect(merged.trim).toBeNull();
    expect(engine.hot.has('clip-empty-out')).toBe(false);
  });
});

test('05 矩形と投げ縄の切抜き、付属文字の退避、結合の取消とゴミ箱復元', () => {
  const engine = createTestEngine();
  const ids = sequentialIds('cut');
  let history = createEditorHistory(createEditorDocument({ projectId: 'cut', name: '原稿', pageCount: 2, ids }));
  const [first, second] = history.present.workspaceOrder;
  const page = history.present.pages[first].rasterId;
  function apply(action: Parameters<typeof reduceEditorHistory>[1]) {
    history = reduceEditorHistory(history, action, ids);
    return history.present;
  }
  engine.registerRaster(page);
  const ctx = engine.getHotContext(page)!;
  ctx.fillRect(5, 5, 4, 4);
  ctx.fillRect(25, 5, 4, 4);
  const box = { x: 4, y: 4, width: 10, height: 10 };
  const polygon = [{ x: 24, y: 4 }, { x: 34, y: 4 }, { x: 34, y: 14 }, { x: 24, y: 14 }];
  engine.marqueeCut(page, 'rect', box);
  engine.lassoCut(page, 'lasso', polygon, { ...box, x: 24 });
  for (const id of ['rect', 'lasso']) {
    expect(countAlphaPixels(engine.getHotContext(id)!, 4, 4)).toBeGreaterThan(0);
    apply({ type: 'commitMarqueeCut', pageId: first, clipId: id, rasterId: id, workspaceX: 4, workspaceY: 4 });
  }
  expect(countAlphaPixels(ctx, TEST_W, TEST_H)).toBe(0);
  apply({ type: 'transformClip', clipId: 'rect', scale: 2, rotation: 0.5 });
  const doc = apply({ type: 'createText', attachment: { kind: 'pasteboard' }, box, content: '台詞' });
  const text = doc.pasteboardTexts[0];
  expect(collectTextIdsInWorldRect(doc, [], box)).toEqual([text.id]);
  const bundle = assignOverlappingTextsToClips([{ clipId: 'rect', originX: 4, originY: 4, hitBox: box }],
    [{ textId: text.id, box: text.box }]);
  const stock = apply({ type: 'moveClipToStock', clipId: 'rect', x: 0, y: 0, attachedTexts: bundle.attachedByClip.get('rect') });
  const merge = { type: 'commitClipMerge' as const, sourceClipIds: ['rect', 'lasso'], clipId: 'both', rasterId: 'merged', x: 0, y: 0 };
  expect(apply(merge)).toEqual(stock);
  expect(eligibleScissorsClips(stock).map(c => c.id)).toEqual(['lasso']);
  expect(collectTextIdsInWorldRect(stock, [], box)).toEqual([]);
  const back = apply({ type: 'returnStockClip', clipId: 'rect', x: 24, y: 4 });
  expect(collectTextIdsInWorldPolygon(back, [], polygon)).toEqual([text.id]);
  apply({ type: 'attachTextToPage', textId: text.id, pageId: first, pageBox: box });
  apply({ type: 'transferTextToPage', textId: text.id, pageId: second, x: 2, y: 3 });
  expect(history.present.pages[second].texts[0].content).toBe('台詞');
  apply({ type: 'detachTextToPasteboard', textId: text.id, workspaceBox: box });
  expect(apply(merge).pasteboardClips.map(c => c.id)).toEqual(['both']);
  expect(apply({ type: 'undo' }).pasteboardClips).toEqual(back.pasteboardClips);
  apply({ type: 'moveClipToStock', clipId: 'rect', x: 0, y: 0, attachedTexts: bundle.attachedByClip.get('rect') });
  expect(apply({ type: 'deleteStockClip', clipId: 'rect' }).trashClips).toContain('rect');
  const restored = apply({ type: 'returnTrashClip', clipId: 'rect', x: 30, y: 20 });
  expect(restored.pasteboardTexts[0]).toMatchObject({ content: '台詞', box: { x: 30, y: 20 } });
  expect(restored.trashClips).toEqual([]);
});
