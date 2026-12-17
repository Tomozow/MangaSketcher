import { useEffect, useMemo, useRef, useState } from 'react';
import type { EditorDocumentAction, SharedMaterial } from '../domain/editorReducer';
import { sharedStockMoves, type EditorDocument } from '../domain/types';
import { appendStockMaterial, reduceEditorDocument } from '../domain/editorReducer';
import { sequentialIds } from '../domain/document';
import { DB_NAME } from '../storage/types';
import { randomId } from '../storage/randomId';
import { clipRasterId, pageRasterId } from '../storage/rasterIds';
import { InkEngine } from './ink/InkEngine';
import { encodedRasterDimensions } from './ink/fakeCanvas';

type Entry = { id: string; label: string; material: SharedMaterial; png: Blob; time: number };

type MoveBatch = { take: string[]; restore: Entry[]; removed: Entry[] };
const listeners = new Set<(rows: Entry[]) => void>();

// 作品の削除や世代整理に巻き込まれないよう、画像と編集情報を独立したDBにまとめる。
export function shelf(change?: Entry | Entry[] | string | MoveBatch | { order: string[] }): Promise<Entry[]> {
  return new Promise((resolve, reject) => {
    const open = indexedDB.open(DB_NAME + ':shared-stock', 1);
    open.onupgradeneeded = () => open.result.createObjectStore('items', { keyPath: 'id' });
    open.onerror = () => reject(open.error);
    open.onsuccess = () => {
      const db = open.result;
      const tx = db.transaction('items', change ? 'readwrite' : 'readonly');
      const items = tx.objectStore('items');
      if (typeof change === 'string') items.delete(change);
      else if (change && 'take' in change) {
        // 移動と取り消しは一括反映し、実際に取り出した行だけをやり直し用に保持する。
        for (const id of change.take) {
          const request = items.get(id);
          request.onsuccess = () => {
            if (request.result) change.removed.push(request.result);
          };
          items.delete(id);
        }
        for (const row of change.restore) items.put(row);
      } else if (change && 'order' in change) {
        // 同じトランザクションで既存行だけを更新し、別画面で削除された素材を復活させない。
        const time = Date.now();
        change.order.forEach((id, index) => {
          const request = items.get(id);
          request.onsuccess = () => {
            if (request.result) items.put({ ...request.result, time: time + index });
          };
        });
      } else if (change) for (const entry of Array.isArray(change) ? change : [change]) items.add(entry);
      const all = items.getAll();
      tx.oncomplete = () => resolve((all.result as Entry[]).sort((a,b) => a.time - b.time || a.id.localeCompare(b.id)));
      tx.onabort = () => reject(tx.error);
      db.close();
    };
  });
}

// IndexedDBの確定前に原稿を変更しない。複数選択も一度の操作で戻せるようまとめる。
export async function depositSharedStock(batch: Entry[], dispatch: (action: EditorDocumentAction) => void) {
  const rows = await shelf(batch);
  dispatch({ type: 'exportStock', entries: batch.map(({ id, material }) => ({ id, material })) });
  return rows;
}

// 作品の保存前には原本を消さない。履歴を戻した場合は元の位置に素材を戻す。
export function createSharedStockCommit() {
  const removed = new Map<string, Entry>();
  return async (doc: EditorDocument) => {
    const moved = doc[sharedStockMoves];
    const take = [...(moved ?? [])].filter(id => !removed.has(id));
    const restore = [...removed.values()].filter(row => !moved?.has(row.id));
    if (!take.length && !restore.length) return;
    const batch: MoveBatch = { take, restore, removed: [] };
    const rows = await shelf(batch);
    for (const row of batch.removed) removed.set(row.id, row);
    for (const row of restore) removed.delete(row.id);
    for (const listener of listeners) listener(rows);
  };
}

// 移植先と元作品でIDが重ならないよう、付属文字の参照も張り替える。
export function copyMaterial(source: SharedMaterial, project: string): SharedMaterial {
  const id = randomId();
  if (source.kind === 'text') return { kind: 'text', text: { ...source.text, id } };
  if (source.kind === 'page') {
    return { kind: 'page', page: { id, rasterId: pageRasterId(project,id),
      texts: source.page.texts.map(t => ({ ...t, id: randomId() })) } };
  }
  const texts = source.texts.map(t => ({ ...t, id: randomId() }));
  return { kind: 'clip', clip: { ...source.clip, id, rasterId: clipRasterId(project,id) }, texts,
    offsets: source.offsets.map((o,i) => ({ ...o, textId: texts[i].id })) };
}

// 通常ストックでのページ内文字の座標変換・付属文字の処理を、原稿のコピー上で行う。
export function droppedMaterials(doc: EditorDocument, actions: EditorDocumentAction[]): SharedMaterial[] {
  const ids = sequentialIds('shared');
  const staged = actions.reduce((state, action) => reduceEditorDocument(state, action, ids), doc);
  const texts = new Map(staged.pasteboardTexts.map(t => [t.id, t]));
  return staged.stock.slice(doc.stock.length).map(item => {
    if (item.kind === 'text') return { kind: 'text', text: texts.get(item.textId!)! };
    if (item.kind === 'clip') {
      const offsets = item.attachedTexts ?? [];
      return { kind: 'clip', clip: staged.pasteboardClips.find(c => c.id === item.clipId)!,
        offsets, texts: offsets.map(o => texts.get(o.textId)!) };
    }
    return { kind: 'page', page: staged.pages[item.pageId!] };
  });
}


// 保存元の作品とIDが重なっても、一覧と作業面では別の素材として扱う。
type Loaded = { row: Entry; material: SharedMaterial; bytes: ArrayBuffer };

function materialId(m: SharedMaterial) {
  return m.kind === 'page' ? m.page.id : m.kind === 'clip' ? m.clip.id : m.text.id;
}

function rasterId(m: SharedMaterial) {
  return m.kind === 'page' ? m.page.rasterId : m.kind === 'clip' ? m.clip.rasterId : null;
}

export function sharedView(doc: EditorDocument, materials: SharedMaterial[]): EditorDocument {
  const view: EditorDocument = {
    ...doc, stock: [], stockPane: 'stock', stockLayout: 'grid', pages: { ...doc.pages },
    pasteboardClips: [...doc.pasteboardClips], pasteboardTexts: [...doc.pasteboardTexts],
  };
  for (const material of materials) appendStockMaterial(view, material);
  return view;
}

// ドロップ位置・ページ上の文字枠は通常ストックで計算した値を使い、参照先だけを差し替える。
export function placementFor(material: SharedMaterial, actions: EditorDocumentAction[]): EditorDocumentAction[] {
  const id = materialId(material);
  return actions.map(action => {
    switch (action.type) {
      case 'deleteStockPage':
      case 'returnStockToWorkspace': return { ...action, pageId: id };
      case 'deleteStockClip':
      case 'returnStockClip': return { ...action, clipId: id };
      case 'deleteStockText':
      case 'returnStockText':
      case 'attachTextToPage': return { ...action, textId: id };
      default: throw new Error('共通素材の配置操作が不正です');
    }
  });
}

export function useSharedStock(active: boolean, doc: EditorDocument, engine: InkEngine | null,
  dispatch: (action: EditorDocumentAction) => void) {
  // 作品の自動保存は描画エンジンの全画像を収集するため、一覧の画像を分離する。
  const preview = useMemo(() => new InkEngine({
    rasterWidth: doc.rasterWidth, rasterHeight: doc.rasterHeight, emptyPng: new ArrayBuffer(0),
  }), [doc.rasterWidth, doc.rasterHeight]);
  const [rows, setRows] = useState<Entry[]>([]);
  const [loaded, setLoaded] = useState<Loaded[]>([]);
  const [error, setError] = useState('');
  function report(e: unknown) {
    setError('共通ストックの処理に失敗しました。' + String(e));
  }

  useEffect(() => {
    if (!active) {
      setLoaded([]);
      setRows([]);
      return;
    }
    let current = true;
    setError('');
    listeners.add(setRows);
    void shelf().then(result => { if (current) setRows(result); }, report);
    return () => {
      current = false;
      listeners.delete(setRows);
    };
  }, [active, doc.projectId]);

  // 並べ替えや追加のたびに既存サムネイルを読み直さない。
  const cache = useMemo(() => new Map<string, Loaded>(), [preview, active]);
  useEffect(() => () => {
    for (const item of cache.values()) {
      const id = rasterId(item.material);
      if (id) preview.disposeRaster(id);
    }
    cache.clear();
  }, [preview, cache]);

  useEffect(() => {
    if (!active) return;
    let current = true;
    async function load() {
      const next: Loaded[] = [];
      for (const row of rows) {
        const existing = cache.get(row.id);
        if (existing) {
          next.push(existing);
          continue;
        }
        const bytes = await row.png.arrayBuffer();
        if (!current) return;
        const material = copyMaterial(row.material, 'shared');
        const raster = rasterId(material);
        if (raster) {
          const size = encodedRasterDimensions(bytes);
          if (!size) throw new Error('画像を読み込めません');
          preview.registerClipRaster(raster, size.width, size.height, bytes);
        }
        const item = { row, material, bytes };
        cache.set(row.id, item);
        next.push(item);
      }
      const keep = new Set(rows.map(row => row.id));
      for (const [id, item] of cache) {
        if (keep.has(id)) continue;
        const raster = rasterId(item.material);
        if (raster) preview.disposeRaster(raster);
        cache.delete(id);
      }
      setLoaded(next);
    }
    void load().catch(report);
    return () => { current = false; };
  }, [active, preview, rows, cache]);

  // 保存待ちの間も一覧と並べ替えのインデックスを一致させる。
  const visible = useMemo(() => loaded.filter(item => !doc[sharedStockMoves]?.has(item.row.id)),
    [loaded, doc[sharedStockMoves]]);
  const view = useMemo(() => active ? sharedView(doc, visible.map(item => item.material)) : doc,
    [active, doc, visible]);

  // 画像の圧縮中に同じ素材が再度ドロップされても、共通側に重複登録しない。
  const pending = useRef(new Set<string>());
  async function add(actions: EditorDocumentAction[]) {
    const materials = droppedMaterials(doc, actions);
    const ids = materials.flatMap(m => m.kind === 'clip'
      ? [m.clip.id, ...m.texts.map(t => t.id)] : [materialId(m)]);
    if (!ids.length || ids.some(id => pending.current.has(id))) return;
    for (const id of ids) pending.current.add(id);
    try {
      setError('');
      const batch: Entry[] = [];
      for (const material of materials) {
        const kind = material.kind;
        const label = doc.name + ' / ' + (kind === 'page' ? (doc.workspaceOrder.indexOf(material.page.id) + 1) + 'ページ'
          : kind === 'clip' ? 'コマ' : '文字');
        let png = new Blob();
        if (kind !== 'text') {
          if (!engine) throw new Error('描画の準備中です');
          const raster = kind === 'page' ? material.page.rasterId : material.clip.rasterId;
          await engine.ensureDecoded([raster]);
          png = await engine.decode(raster).convertToBlob();
        }
        batch.push({ id: randomId(), label, material, png, time: Date.now() + batch.length });
      }
      setRows(await depositSharedStock(batch, dispatch));
    } catch (e) {
      report(e);
    } finally {
      for (const id of ids) pending.current.delete(id);
    }
  }

  function transfer(actions: EditorDocumentAction[]) {
    try {
      setError('');
      const first = actions[0];
      const id = 'clipId' in first ? first.clipId : 'textId' in first ? first.textId :
        'pageId' in first ? first.pageId : null;
      const source = visible.find(item => materialId(item.material) === id);
      if (!source) throw new Error('共通素材が見つかりません');
      const material = copyMaterial(source.row.material, doc.projectId);
      const raster = rasterId(material);
      if (raster) {
        const size = encodedRasterDimensions(source.bytes);
        if (!engine || !size) throw new Error('画像を読み込めません');
        if (material.kind === 'page' && (size.width !== doc.rasterWidth || size.height !== doc.rasterHeight))
          throw new Error('ページの解像度が異なります');
        // 配置アクションの保存処理が新しい画像IDと確定済みPNGをまとめて拾う。
        engine.registerClipRaster(raster, size.width, size.height, source.bytes);
      }
      dispatch({ type: 'importStock', sourceId: source.row.id, material, x: 0, y: 0,
        placement: placementFor(material, actions) });
    } catch (e) { report(e); }
  }

  function route(action: EditorDocumentAction) {
    switch (action.type) {
      case 'reorderStock': {
        const order = visible.map(item => item.row.id);
        const [id] = order.splice(action.fromIndex, 1);
        order.splice(action.toIndex, 0, id);
        void shelf({ order }).then(setRows, report);
        break;
      }
      case 'returnStockToWorkspace':
      case 'returnStockClip':
      case 'returnStockText':
      case 'deleteStockPage':
      case 'deleteStockClip':
      case 'deleteStockText':
        transfer([action]);
        break;
      default: dispatch(action);
    }
  }
  return { view, preview, add, transfer, route, error };
}
