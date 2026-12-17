import { releaseDefaultStorageDatabase } from '../storage/idb';

// 非表示とページ離脱は続けて届く。離脱時は保存開始後に共有接続を解放する。
export function bindEditorLifecycle(
  page: EventTarget & { readonly visibilityState: DocumentVisibilityState },
  host: EventTarget,
  flush: () => void,
  resume: () => void,
) {
  const visibility = () => page.visibilityState === 'hidden' ? flush() : resume();
  const hide = () => {
    flush();
    releaseDefaultStorageDatabase();
  };
  host.addEventListener('pagehide', hide);
  host.addEventListener('beforeunload', flush);
  page.addEventListener('visibilitychange', visibility);
  return () => {
    host.removeEventListener('pagehide', hide);
    host.removeEventListener('beforeunload', flush);
    page.removeEventListener('visibilitychange', visibility);
  };
}
