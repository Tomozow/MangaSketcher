import { describe, expect, test } from 'vitest';
import { stepStockPointer } from '../stockFsm';
import { createStockGestureStore } from '../types';

function pointer(
  store: ReturnType<typeof createStockGestureStore>,
  phase: 'down' | 'move' | 'up' | 'cancel',
  overrides: Partial<Parameters<typeof stepStockPointer>[1]> = {},
) {
  const x = overrides.x ?? 0;
  const y = overrides.y ?? 0;
  return stepStockPointer(store, {
    pointerId: 1,
    kind: 'finger',
    phase,
    x,
    y,
    hit: { kind: 'thumb', pageId: 'p1' },
    now: 1,
    isPrimary: true,
    layout: 'grid',
    ...overrides,
  });
}

function finger(
  store: ReturnType<typeof createStockGestureStore>,
  phase: 'down' | 'move' | 'up' | 'cancel',
  overrides: Partial<Parameters<typeof stepStockPointer>[1]> = {},
) {
  return pointer(store, phase, overrides);
}

function pencil(
  store: ReturnType<typeof createStockGestureStore>,
  phase: 'down' | 'move' | 'up' | 'cancel',
  overrides: Partial<Parameters<typeof stepStockPointer>[1]> = {},
) {
  return pointer(store, phase, { kind: 'pencil', ...overrides });
}

describe('stock FSM page delete', () => {
  test('タップして動かさずに離すと showPageDelete', () => {
    const store = createStockGestureStore();
    finger(store, 'down', { now: 0 });
    const up = finger(store, 'up', { x: 2, y: 0, now: 40 });
    expect(up.effects).toEqual([{ type: 'showPageDelete', pageId: 'p1' }]);
  });

  test('grid では clip/text サムネは長押しなしで dragPage', () => {
    const store = createStockGestureStore();
    finger(store, 'down', { now: 0, hit: { kind: 'thumb', pageId: 'clip:c1' } });
    const drag = finger(store, 'move', { x: 20, y: 0, now: 30, hit: { kind: 'thumb', pageId: 'clip:c1' } });
    expect(drag.effects).toEqual([{ type: 'dragPage', pageId: 'clip:c1' }]);
  });

  test('grid では空地を 12px 動かすとパン', () => {
    const store = createStockGestureStore();
    finger(store, 'down', { now: 0, hit: { kind: 'empty' } });
    const pan = finger(store, 'move', { x: 20, y: 0, now: 30, hit: { kind: 'empty' } });
    expect(pan.effects).toEqual([{ type: 'panBy', dx: 20, dy: 0 }]);
  });

  test('grid ではページも長押しなしで dragPage', () => {
    const store = createStockGestureStore();
    finger(store, 'down', { now: 0 });
    const drag = finger(store, 'move', { x: 20, y: 0, now: 30 });
    expect(drag.effects).toEqual([{ type: 'dragPage', pageId: 'p1' }]);
  });

  test('free では 12px で従来どおり dragPage', () => {
    const store = createStockGestureStore();
    finger(store, 'down', { now: 0, layout: 'free' });
    const drag = finger(store, 'move', { x: 20, y: 0, now: 30, layout: 'free' });
    expect(drag.effects).toEqual([{ type: 'dragPage', pageId: 'p1' }]);
  });

  test('Pencil はサムネを 12px 動かすと dragPage（出し入れ・並べ替え）', () => {
    const store = createStockGestureStore();
    pencil(store, 'down', { now: 0 });
    const drag = pencil(store, 'move', { x: 20, y: 0, now: 30 });
    expect(drag.effects).toEqual([{ type: 'dragPage', pageId: 'p1' }]);
  });

  test('Pencil は clip/text サムネも dragPage', () => {
    const store = createStockGestureStore();
    pencil(store, 'down', { now: 0, hit: { kind: 'thumb', pageId: 'clip:c1' } });
    const drag = pencil(store, 'move', { x: 20, y: 0, now: 30, hit: { kind: 'thumb', pageId: 'clip:c1' } });
    expect(drag.effects).toEqual([{ type: 'dragPage', pageId: 'clip:c1' }]);
  });

  test('Pencil は空地を動かしてもパンしない', () => {
    const store = createStockGestureStore();
    pencil(store, 'down', { now: 0, hit: { kind: 'empty' } });
    const pan = pencil(store, 'move', { x: 20, y: 0, now: 30, hit: { kind: 'empty' } });
    expect(pan.effects).toEqual([]);
  });

  test('Pencil タップで showPageDelete', () => {
    const store = createStockGestureStore();
    pencil(store, 'down', { now: 0 });
    const up = pencil(store, 'up', { x: 2, y: 0, now: 40 });
    expect(up.effects).toEqual([{ type: 'showPageDelete', pageId: 'p1' }]);
  });

  test('free では Ctrl+Space+drag で上方向にズームイン', () => {
    const store = createStockGestureStore();
    finger(store, 'down', {
      layout: 'free',
      pointerType: 'mouse',
      desktopNav: 'zoom',
      x: 40,
      y: 80,
    });
    const zoomIn = finger(store, 'move', {
      layout: 'free',
      pointerType: 'mouse',
      desktopNav: 'zoom',
      x: 40,
      y: 40,
    });
    expect(zoomIn.effects[0]).toMatchObject({ type: 'pinchBy' });
    expect((zoomIn.effects[0] as { scaleBy: number }).scaleBy).toBeGreaterThan(1);
  });

  test('grid では Ctrl+Space でも通常の dragPage', () => {
    const store = createStockGestureStore();
    finger(store, 'down', {
      layout: 'grid',
      pointerType: 'mouse',
      desktopNav: 'zoom',
      now: 0,
    });
    const drag = finger(store, 'move', {
      layout: 'grid',
      pointerType: 'mouse',
      desktopNav: 'zoom',
      x: 20,
      y: 0,
      now: 30,
    });
    expect(drag.effects).toEqual([{ type: 'dragPage', pageId: 'p1' }]);
  });

  test('Space または右クリック相当の pan は grid/free とも即時パン', () => {
    for (const layout of ['grid', 'free'] as const) {
      const store = createStockGestureStore();
      finger(store, 'down', {
        layout,
        pointerType: 'mouse',
        desktopNav: 'pan',
        x: 10,
        y: 10,
      });
      const pan = finger(store, 'move', {
        layout,
        pointerType: 'mouse',
        desktopNav: 'pan',
        x: 40,
        y: 18,
      });
      expect(pan.effects).toEqual([{ type: 'panBy', dx: 30, dy: 8 }]);
    }
  });

  test('空の pointerType でも desktopNav pan は即時パン', () => {
    const store = createStockGestureStore();
    finger(store, 'down', {
      layout: 'grid',
      pointerType: '',
      desktopNav: 'pan',
      x: 10,
      y: 10,
    });
    const pan = finger(store, 'move', {
      layout: 'grid',
      pointerType: '',
      desktopNav: 'pan',
      x: 25,
      y: 10,
    });
    expect(pan.effects).toEqual([{ type: 'panBy', dx: 15, dy: 0 }]);
  });

  test('パンを離すと commitView', () => {
    const store = createStockGestureStore();
    finger(store, 'down', { now: 0, hit: { kind: 'empty' } });
    finger(store, 'move', { x: 20, y: 0, now: 30, hit: { kind: 'empty' } });
    const up = finger(store, 'up', { x: 24, y: 0, now: 40, hit: { kind: 'empty' } });
    expect(up.effects).toEqual([{ type: 'commitView' }]);
  });

  test('grid でも 2本指で pinchBy する', () => {
    const store = createStockGestureStore();
    finger(store, 'down', {
      pointerId: 1,
      layout: 'grid',
      hit: { kind: 'empty' },
      now: 0,
      x: 0,
      y: 0,
    });
    finger(store, 'down', {
      pointerId: 2,
      layout: 'grid',
      hit: { kind: 'empty' },
      now: 1,
      x: 40,
      y: 0,
      isPrimary: false,
    });
    const move = finger(store, 'move', {
      pointerId: 2,
      layout: 'grid',
      hit: { kind: 'empty' },
      now: 2,
      x: 80,
      y: 0,
      isPrimary: false,
    });
    expect(move.effects[0]?.type).toBe('pinchBy');
    expect((move.effects[0] as { type: 'pinchBy'; scaleBy: number }).scaleBy).toBeGreaterThan(1);
  });
});

test.each(['thumb', 'empty'] as const)('06E 長押し後の移動と取消、遅延upで開始は一度だけ %s', kind => {
  const store = createStockGestureStore();
  const hit = kind === 'thumb' ? { kind, pageId: 'p1' } : { kind };
  const effects = (['down', 'move', 'move', 'cancel', 'up'] as const).flatMap((phase, i) =>
    finger(store, phase, { hit, now: i * 700, x: i * 25 }).effects);
  expect(effects.filter(e => e.type === 'dragPage')).toHaveLength(kind === 'thumb' ? 1 : 0);
  expect(effects.some(e => e.type === 'showPageDelete')).toBe(false);
});
