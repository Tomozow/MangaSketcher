import 'fake-indexeddb/auto';
import { expect, test, vi } from 'vitest';
import { AutosaveManager } from '../../storage/autosave';
import { MemoryStorageDatabase } from '../../storage/testUtils/memoryDb';
import { sharedStockMoves } from '../../domain/types';
import { createEditorHistory, pushEditorHistory, recordSharedDeposit, undoEditorHistory, redoEditorHistory } from '../../storage/history';
import { depositSharedStock, createSharedStockCommit, copyMaterial, droppedMaterials, placementFor, sharedView, shelf } from '../SharedStock';
import { createEditorDocument, sequentialIds } from '../../domain/document';
import { reduceEditorDocument, type SharedMaterial } from '../../domain/editorReducer';
import { dirtyRasterIdsForAction } from '../../storage/dirtyRasters';

test('別作品から繰り返し取り込んでも原本と保存先の画像IDは独立する', async () => {
  const source = createEditorDocument({projectId:'a',name:'A',pageCount:1});
  const dest = createEditorDocument({projectId:'b',name:'B',pageCount:1});
  const page = source.pages[source.workspaceOrder[0]];
  await shelf({id:'one',label:'A',time:1,material:{kind:'page',page},png:new Blob(['pixels'])});
  const [saved] = await shelf();
  expect(await saved.png.text()).toBe('pixels');
  const material = copyMaterial(saved.material,'b');
  expect(material).not.toEqual(copyMaterial(saved.material,'b'));
  const action = {type:'importStock',material,x:1,y:2} as const;
  const next = reduceEditorDocument(dest,action,sequentialIds('test'));
  const id = next.stock[0].pageId!;
  expect(dirtyRasterIdsForAction(dest,next,action)).toEqual(['b:page:'+id]);
  expect(next.workspaceOrder).toEqual(dest.workspaceOrder);
  expect(await shelf('one')).toEqual([]);
  expect(next.pages[id]).toBeDefined();
});

test('コマに付属する文字の参照と相対位置を移植する', () => {
  const source: SharedMaterial = {kind:'clip',clip:{id:'c',rasterId:'a:clip:c',x:0,y:0,rotation:0,scale:1},
    texts:[{id:'t',content:'台詞',box:{x:1,y:2,width:3,height:4},fontSize:12,color:'black'}],
    offsets:[{textId:'t',offsetX:5,offsetY:6}]};
  const copy = copyMaterial(source,'b');
  if (copy.kind !== 'clip') throw Error();
  expect(copy.texts[0].id).not.toBe('t');
  expect(copy.offsets[0]).toEqual({textId:copy.texts[0].id,offsetX:5,offsetY:6});
  expect(copy.clip.rasterId).toBe('b:clip:'+copy.clip.id);
});

test('ページとコマ、付属文字、単独文字を通常ストックと同じ操作で受け取る', async () => {
  const doc = createEditorDocument({ projectId: 'source', name: '原稿', pageCount: 2 });
  const [pageId, other] = doc.workspaceOrder;
  const text = { id: 'line', content: '横書き', writingMode: 'horizontal' as const,
    box: { x: 0, y: 0, width: 60, height: 30 }, fontSize: 12, color: 'black' };
  doc.pages[other].texts.push(text, { ...text, id: 'caption' });
  doc.pasteboardTexts.push({ ...text, id: 'free' });
  doc.pasteboardClips.push({ id: 'panel', rasterId: 'source:clip:panel', x: 2, y: 3, scale: 1, rotation: 0 });
  const original = structuredClone(doc);
  const attachedTexts = [{ textId: 'line', offsetX: 10, offsetY: 20 }];
  const batch = droppedMaterials(doc, [
    { type: 'movePageToStock', pageId, x: 0, y: 0 },
    { type: 'moveClipToStock', clipId: 'panel', attachedTexts, x: 0, y: 0 },
    { type: 'moveTextToStock', textId: 'caption', x: 0, y: 0 },
    { type: 'moveTextToStock', textId: 'free', x: 0, y: 0 },
  ]);
  expect(doc).toEqual(original);
  expect(batch).toMatchObject([
    { kind: 'page', page: { id: pageId } },
    { kind: 'clip', offsets: attachedTexts, texts: [{ id: 'line', writingMode: 'horizontal' }] },
    { kind: 'text', text: { id: 'caption', writingMode: 'horizontal' } },
    { kind: 'text', text: { id: 'free' } },
  ]);
  let history = createEditorHistory(doc);
  const rows = await depositSharedStock(batch.map((material, i) => ({
    id: String(i), label: '原稿', time: i, material, png: new Blob(),
  })), action => {
    if (action.type !== 'exportStock') throw Error();
    const after = reduceEditorDocument(doc, action, sequentialIds('test'));
    history = recordSharedDeposit(pushEditorHistory(history, after, new Map(), false), action.entries.map(e => e.id));
  });
  expect(rows).toHaveLength(4);
  expect(history.present.workspaceOrder).toEqual([other]);
  expect(history.present.pages[pageId]).toBeUndefined();
  expect(history.present.pages[other].texts).toEqual([]);
  expect(history.present.pasteboardClips).toEqual([]);
  expect(history.present.pasteboardTexts).toEqual([]);
  expect(history.present.stock).toEqual([]);
  expect(history.present.trash).toEqual([]);
  expect(history.present.trashClips).toEqual([]);
  expect(history.present.trashTexts).toEqual([]);
  const db = new MemoryStorageDatabase();
  const manager = new AutosaveManager({ db, getEncodedPng: () => new Map(), onCommitted: createSharedStockCommit() });
  manager.scheduleSave(history.present, [], false);
  await manager.flushRouteLeave();
  expect((await db.getDocument(doc.projectId))?.workspaceOrder).toEqual([other]);
  const ink = { captureRaster: vi.fn(), restoreRaster: vi.fn(), invalidateThumb: vi.fn() };
  const undone = undoEditorHistory(history, ink)!;
  expect(undone.present.workspaceOrder).toEqual(original.workspaceOrder);
  expect(undone.present.pages[other].texts).toEqual(original.pages[other].texts);
  expect(undone.present.pasteboardClips).toEqual(original.pasteboardClips);
  const commit = createSharedStockCommit();
  await commit(undone.present);
  expect(await shelf()).toHaveLength(0);
  const redone = redoEditorHistory(undone, ink)!;
  await commit(redone.present);
  expect(await shelf()).toHaveLength(4);
  expect(redone.present.workspaceOrder).toEqual([other]);
  manager.dispose();
  const dest = createEditorDocument({ projectId: 'dest', name: '別作品', pageCount: 1 });
  expect(rows.map(row => row.id)).toEqual(['0', '1', '2', '3']);
  await shelf({ order: ['3', '0', '1', '2'] });
  expect((await shelf()).map(row => row.id)).toEqual(['3', '0', '1', '2']);
  const material = copyMaterial(rows[3].material, dest.projectId);
  const next = reduceEditorDocument(dest, { type: 'importStock', material, x: 1, y: 2 }, sequentialIds('test'));
  expect(next.stock[0].textId).toBe(next.pasteboardTexts[0].id);
  expect(next.stock[0].textId).not.toBe('free');
  expect(next.pasteboardTexts[0].content).toBe('横書き');
  for (const row of rows) await shelf(row.id);
});

test('共通ページを指定位置へ直接挿入し、通常ストックと自由配置の保存値を変えない', () => {
  const doc = createEditorDocument({ projectId: 'dest', name: '移植先', pageCount: 2 });
  doc.stockLayout = 'free';
  const [left, right] = doc.workspaceOrder;
  const page = { kind: 'page' as const, page: doc.pages[left] };
  const preview = sharedView(doc, [copyMaterial(page, 'shared')]);
  expect(preview.stockLayout).toBe('grid');
  expect(preview.stock).toHaveLength(1);
  const material = copyMaterial(page, doc.projectId);
  const placement = placementFor(material, [
    { type: 'returnStockToWorkspace', pageId: preview.stock[0].pageId!, readingIndex: 1 },
  ]);
  const action = { type: 'importStock', material, x: 0, y: 0, placement } as const;
  const next = reduceEditorDocument(doc, action, sequentialIds('test'));
  expect(next.workspaceOrder).toEqual([left, next.selectedPageId, right]);
  expect(next.stock).toEqual([]);
  expect(next.stockLayout).toBe('free');
  expect(dirtyRasterIdsForAction(doc, next, action)).toEqual(['dest:page:' + next.selectedPageId]);
  expect(doc.workspaceOrder).toEqual([left, right]);
});

test('共通の文字をページに直接貼り付け、コマの付属文字は相対位置を維持して復元する', () => {
  const doc = createEditorDocument({ projectId: 'dest', name: '移植先', pageCount: 1 });
  const pageId = doc.workspaceOrder[0];
  const box = { x: 8, y: 12, width: 44, height: 60 };
  const text = { id: 't', content: '台詞', box, fontSize: 16, color: 'black' };
  const material = copyMaterial({ kind: 'text', text }, doc.projectId);
  const placement = placementFor(material, [
    { type: 'returnStockText', textId: 't', x: 2, y: 3 },
    { type: 'attachTextToPage', textId: 't', pageId, pageBox: box },
  ]);
  const ids = sequentialIds('test');
  const next = reduceEditorDocument(doc, { type: 'importStock', material, x: 0, y: 0, placement }, ids);
  expect(next.pages[pageId].texts[0]).toMatchObject({ content: '台詞', box });
  expect(next.pasteboardTexts).toEqual([]);
  const clip = copyMaterial({ kind: 'clip', clip: { id: 'c', rasterId: 'src:clip:c', x: 0, y: 0, scale: 1, rotation: 0 },
    texts: [text], offsets: [{ textId: 't', offsetX: 3, offsetY: 4 }] }, doc.projectId);
  const dropped = reduceEditorDocument(next, { type: 'importStock', material: clip, x: 0, y: 0,
    placement: placementFor(clip, [{ type: 'returnStockClip', clipId: 'c', x: 30, y: 40 }]) }, ids);
  expect(dropped.pasteboardClips[0]).toMatchObject({ x: 30, y: 40 });
  expect(dropped.pasteboardTexts[0].box).toMatchObject({ x: 33, y: 44 });
  expect(dropped.stock).toEqual([]);
  const trash = reduceEditorDocument(doc, { type: 'importStock', material: clip, x: 0, y: 0,
    placement: placementFor(clip, [{ type: 'deleteStockClip', clipId: 'c' }]) }, ids);
  expect(trash.trashClips).toEqual([trash.pasteboardClips[0].id]);
  expect(trash.stock).toEqual([]);
});

test('共通からの取り出しは作品の保存成功時に確定し、失敗・再試行・取り消し・やり直しで素材を失わない', async () => {
  const doc = createEditorDocument({ projectId: 'move', name: '移植先', pageCount: 1 });
  const db = new MemoryStorageDatabase();
  const manager = new AutosaveManager({
    db, getEncodedPng: () => new Map(), onCommitted: createSharedStockCommit(),
  });
  const text = { id: 'src', content: '移植', box: { x: 0, y: 0, width: 20, height: 30 }, fontSize: 12, color: 'black' };
  const source = { kind: 'text' as const, text };
  await shelf({ id: 'move-one', material: source, label: '台詞', png: new Blob(), time: 1 });
  const material = copyMaterial(source, doc.projectId);
  const next = reduceEditorDocument(doc, {
    type: 'importStock', sourceId: 'move-one', material, x: 0, y: 0,
    placement: placementFor(material, [{ type: 'returnStockText', textId: 'src', x: 40, y: 50 }]),
  }, sequentialIds('test'));
  expect(next[sharedStockMoves]?.has('move-one')).toBe(true);
  expect(structuredClone(next)[sharedStockMoves]).toBeUndefined();
  expect(doc[sharedStockMoves]).toBeUndefined();
  db.beforeCommit = async () => { throw new Error('保存失敗'); };
  manager.scheduleSave(next, [], false);
  await expect(manager.flushRouteLeave()).rejects.toThrow('保存失敗');
  expect(await shelf()).toHaveLength(1);
  db.beforeCommit = null;
  await manager.flushRouteLeave();
  expect(await shelf()).toEqual([]);
  manager.scheduleSave(doc, [], false);
  await manager.flushRouteLeave();
  expect((await shelf()).map(row => row.id)).toEqual(['move-one']);
  manager.scheduleSave(next, [], false);
  await manager.flushRouteLeave();
  expect(await shelf()).toEqual([]);
  manager.dispose();
});

test('共通ストックへの一括保存が失敗したら作品を変更しない', async () => {
  const doc = createEditorDocument({ projectId: 'safe', name: '原稿', pageCount: 1 });
  const page = doc.pages[doc.workspaceOrder[0]];
  const row = { id: 'duplicate', material: { kind: 'page' as const, page }, time: 1, label: 'ページ', png: new Blob() };
  const dispatch = vi.fn();
  await expect(depositSharedStock([row, row], dispatch)).rejects.toBeDefined();
  expect(dispatch).not.toHaveBeenCalled();
  expect(await shelf()).toEqual([]);
});

test('07E コマを作品間で移動し、保存失敗・再試行・履歴往復後に画像と付属文字を照合', async () => {
  const db = new MemoryStorageDatabase();
  const ids = sequentialIds('transfer');
  const a = createEditorDocument({ projectId: 'alpha', name: 'A', pageCount: 1, ids });
  const b = createEditorDocument({ projectId: 'beta', name: 'B', pageCount: 1, ids });
  const clip = { id: 'panel', rasterId: 'alpha:clip:panel', x: 5, y: 6, scale: 2, rotation: 0.5 };
  const text = { id: 'line', content: '台詞', box: { x: 7, y: 9, width: 20, height: 30 }, fontSize: 12, color: 'black' };
  a.pasteboardClips.push(clip);
  a.pasteboardTexts.push(text);
  const [material] = droppedMaterials(a, [{ type: 'moveClipToStock', clipId: clip.id, x: 0, y: 0,
    attachedTexts: [{ textId: text.id, offsetX: 2, offsetY: 3 }] }]);
  const bytes = Uint8Array.of(137, 80, 78, 71, 13, 10, 26, 10, 42).buffer;
  const source = new AutosaveManager({ db, getEncodedPng: () => new Map([[clip.rasterId, bytes]]) });
  source.scheduleSave(a, [clip.rasterId], false);
  await source.flushRouteLeave();
  const original = (await db.liveRaster(clip.rasterId))!;
  await depositSharedStock([{ id: 'transfer', label: 'A', time: 1, material, png: new Blob([original]) }],
    action => source.scheduleSave(reduceEditorDocument(a, action, ids), [], false));
  await source.flushRouteLeave();
  source.dispose();
  const [row] = await shelf();
  const copied = copyMaterial(row.material, b.projectId);
  if (copied.kind !== 'clip') throw Error('コマが必要');
  const raster = copied.clip.rasterId;
  const images = new Map([[raster, await row.png.arrayBuffer()]]);
  const dest = new AutosaveManager({ db, getEncodedPng: () => images, onCommitted: createSharedStockCommit() });
  const next = reduceEditorDocument(b, { type: 'importStock', sourceId: row.id, material: copied, x: 0, y: 0 }, ids);
  const history = pushEditorHistory(createEditorHistory(b), next, new Map(), false);
  db.beforeCommit = async () => { throw Error('保存失敗'); };
  dest.scheduleSave(history.present, [raster], false);
  await expect(dest.flushRouteLeave()).rejects.toThrow('保存失敗');
  expect(await shelf()).toHaveLength(1);
  db.beforeCommit = null;
  await dest.flushRouteLeave();
  expect(await shelf()).toEqual([]);
  const ink = { captureRaster: vi.fn(), restoreRaster: vi.fn(), invalidateThumb: vi.fn() };
  const undone = undoEditorHistory(history, ink)!;
  dest.scheduleSave(undone.present, [], false);
  await dest.flushRouteLeave();
  expect(await (await shelf())[0].png.arrayBuffer()).toEqual(bytes);
  dest.scheduleSave(redoEditorHistory(undone, ink)!.present, [raster], false);
  await dest.flushRouteLeave();
  dest.dispose();
  const from = (await db.getDocument('alpha'))!;
  const to = (await db.getDocument('beta'))!;
  expect([from.pasteboardClips, from.pasteboardTexts, from.stock, await shelf()]).toEqual([[], [], [], []]);
  expect(to.pasteboardClips).toEqual([copied.clip]);
  expect(to.pasteboardTexts).toEqual([{ ...text, id: copied.texts[0].id }]);
  expect(to.stock).toMatchObject([{ clipId: copied.clip.id, attachedTexts: copied.offsets }]);
  expect(await db.liveRaster(raster)).toEqual(bytes);
});
