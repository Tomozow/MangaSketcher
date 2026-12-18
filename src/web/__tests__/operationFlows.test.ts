import { createEditorDocument, sequentialIds } from '../../domain/document';
import { createEditorHistory, reduceEditorHistory } from '../../domain/history';
import { expect, test } from 'vitest';
import { legacyProjectIdFromPathname, projectHref, projectIdFromSearchParam } from '../projectRoutes';
import { sanitizeRangeInput, selectExportPages } from '../export/selectExportPages';

test('旧ブックマークから新URLへ移っても同じ作品を開く', () => {
  const id = legacyProjectIdFromPathname('/p/%20book-1%20/');
  expect(id).toBe('book-1');
  const url = new URL(projectHref(id!), 'https://example.org');
  expect(projectIdFromSearchParam(url.searchParams.get('id'))).toBe(id);
  expect(legacyProjectIdFromPathname('/p/a%2Fb')).toBeNull();
});

test.each([22, 400])('%i 桁の終端を貼り付けて並べ替えても最終ページまで選ぶ', digits => {
  const rangeEndRaw = sanitizeRangeInput('1' + '0'.repeat(digits - 1));
  const input = { rangeStartRaw: '2', rangeEndRaw, selectedPageId: 'b', mode: 'range' as const };
  for (const workspaceOrder of [['a','b','c'], ['c','a','b'], ['b'], []]) {
    const result = selectExportPages({ ...input, workspaceOrder });
    expect(result.pageIds).toEqual(workspaceOrder.slice(workspaceOrder.length > 1 ? 1 : 0));
    expect(result.canExport).toBe(workspaceOrder.length > 0);
  }
});

// 同じページが作業領域・ストック・ゴミ箱に重複しないことを履歴の往復でも確認する。
test.each([1, 2, 6])('%i ページの作品で全ページ退避、逆順復元、削除と履歴の往復', pageCount => {
  const ids = sequentialIds('op');
  const doc = createEditorDocument({ projectId: 'book', name: '本', pageCount, ids });
  const original = [...doc.workspaceOrder];
  let history = createEditorHistory(doc);
  function apply(action: Parameters<typeof reduceEditorHistory>[1]) {
    history = reduceEditorHistory(history, action, ids);
    const { workspaceOrder, stock, trash, pages } = history.present;
    const locations = [...workspaceOrder, ...trash, ...stock.map(item => 'pageId' in item ? item.pageId : '')];
    expect(locations.sort()).toEqual(Object.keys(pages).sort());
  }
  for (const pageId of original) apply({ type: 'movePageToStock', pageId, x: 0, y: 0 });
  expect(history.present.workspaceOrder).toEqual([]);
  if (pageCount > 1) apply({ type: 'reorderStock', fromIndex: 0, toIndex: pageCount - 1 });
  expect(history.present.stock.at(-1)).toMatchObject({ pageId: original[0] });
  for (const pageId of original) {
    apply({ type: 'deleteStockPage', pageId });
    apply({ type: 'returnStockToWorkspace', pageId, readingIndex: 99 });
    expect(history.present.trash).toContain(pageId);
    apply({ type: 'returnTrashToWorkspace', pageId, readingIndex: -1 });
  }
  expect(history.present.workspaceOrder).toEqual([...original].reverse());
  const pageId = original[0];
  apply({ type: 'deleteWorkspacePage', pageId });
  apply({ type: 'undo' });
  expect(history.present.workspaceOrder).toEqual([...original].reverse());
  apply({ type: 'redo' });
  expect(history.present.trash).toEqual([pageId]);
  apply({ type: 'emptyTrash' });
  apply({ type: 'returnTrashToWorkspace', pageId, readingIndex: 0 });
  expect(history.present.pages[pageId]).toBeUndefined();
});

// 範囲を逆に入力しても、表示中のページ番号で指定した両端を含める。
test('選択ページが消えた後の範囲指定と現在ページ指定を区別する', () => {
  const workspaceOrder = ['d', 'a', 'c'];
  for (const selectedPageId of ['a', 'removed', null]) {
    for (const start of [-5, 0, 1, 2, 3, 9]) {
      for (const end of [-5, 0, 1, 2, 3, 9]) {
        const input = { workspaceOrder, selectedPageId, rangeStartRaw: String(start), rangeEndRaw: String(end) };
        const range = selectExportPages({ ...input, mode: 'range' });
        const expected = workspaceOrder.filter((_, index) =>
          (index === 2 || Math.min(start, end) <= index + 1) &&
          (index === 0 || Math.max(start, end) >= index + 1));
        expect(range.pageIds).toEqual(expected);
        const current = selectExportPages({ ...input, mode: 'current' });
        expect(current.pageIds).toEqual(selectedPageId === 'a' ? ['a'] : []);
      }
    }
  }
});

// 同じ操作列を履歴経由で流し、格納先と表示状態を各段階で確認する。
function session() {
  const ids = sequentialIds('flow');
  let history = createEditorHistory(createEditorDocument({ projectId: 'flow', name: '原稿', pageCount: 2, ids }));
  return {
    get doc() { return history.present; },
    apply(action: Parameters<typeof reduceEditorHistory>[1]) {
      history = reduceEditorHistory(history, action, ids);
    },
  };
}

const box = { x: 1, y: 2, width: 40, height: 60 };

test('04E 書式・編集履歴・所属変更と移動失敗時の復元', () => {
  const flow = session();
  const { apply } = flow;
  const [pageId] = flow.doc.workspaceOrder;
  apply({ type: 'createText', attachment: { kind: 'page', pageId }, box, content: '本文' });
  apply({ type: 'createText', attachment: { kind: 'pasteboard' }, box, content: '台詞' });
  const textId = flow.doc.pages[pageId].texts[0].id;
  const free = flow.doc.pasteboardTexts[0].id;
  apply({ type: 'setTextsWritingMode', textIds: [textId, free], writingMode: 'horizontal' });
  apply({ type: 'setTextColor', textId, color: '#112233' });
  apply({ type: 'setTextFontSize', textId, fontSize: 18 });
  apply({ type: 'moveText', textId, x: 10, y: 20 });
  apply({ type: 'resizeText', textId, box: { ...box, width: 120 } });
  const before = flow.doc.pages[pageId].texts[0];
  expect(before).toMatchObject({ writingMode: 'horizontal', color: '#112233' });
  apply({ type: 'editText', textId, content: '編集' });
  apply({ type: 'undo' });
  expect(flow.doc.pages[pageId].texts[0]).toEqual(before);
  apply({ type: 'redo' });
  const edited = flow.doc.pages[pageId].texts[0];
  expect(edited.content).toBe('編集');
  for (const value of [NaN, Infinity, -Infinity]) {
    apply({ type: 'setTextFontSize', textId, fontSize: value });
    apply({ type: 'resizeText', textId, box: { ...box, x: value, width: value } });
    expect(flow.doc.pages[pageId].texts[0]).toEqual(edited);
  }
  apply({ type: 'moveSelection', clips: [], texts: [{ textId, x: 99, y: 98, fontSize: 100,
    attachment: { kind: 'page', pageId: 'missing' } }] });
  expect(flow.doc.pages[pageId].texts[0]).toEqual(edited);
  apply({ type: 'detachTextToPasteboard', textId, workspaceBox: box });
  expect(flow.doc.pasteboardTexts).toHaveLength(2);
  apply({ type: 'attachTextToPage', textId, pageId, pageBox: box });
  expect(flow.doc.pages[pageId].texts[0].content).toBe('編集');
  apply({ type: 'editText', textId: free, content: '' });
  apply({ type: 'deleteText', textId: free });
  // 空文字はゴミ箱にも残さない。
  expect(flow.doc.trashTexts).not.toContain(free);
  expect(flow.doc.pasteboardTexts).toEqual([]);
});

test.each(['stock', 'trash'])('%s の文字を直接貼れず、移出ページの参照も残らない', location => {
  const flow = session();
  const { apply } = flow;
  const [pageId, target] = flow.doc.workspaceOrder;
  apply({ type: 'createText', attachment: { kind: 'pasteboard' }, box, content: '台詞' });
  const textId = flow.doc.pasteboardTexts[0].id;
  apply({ type: 'moveTextToStock', textId, x: 1, y: 1 });
  apply({ type: 'movePageToStock', pageId, x: 1, y: 1 });
  if (location === 'trash') {
    apply({ type: 'deleteStockText', textId });
    apply({ type: 'deleteStockPage', pageId });
  }
  apply({ type: 'attachTextToPage', textId, pageId: target, pageBox: box });
  expect(flow.doc.pages[target].texts).toEqual([]);
  expect(flow.doc.pasteboardTexts[0].id).toBe(textId);
  apply({ type: 'exportStock', entries: [{ id: 'shared', material: { kind: 'page', page: flow.doc.pages[pageId] } }] });
  expect(flow.doc.pages[pageId]).toBeUndefined();
  expect(flow.doc.trash).not.toContain(pageId);
  expect(flow.doc.stock.some(item => item.pageId === pageId)).toBe(false);
});
