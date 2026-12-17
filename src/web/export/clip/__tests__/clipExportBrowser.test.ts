import { describe, expect, test, vi } from 'vitest';
import { clipAssetUrl } from '../clipExportBrowser';

describe('clipAssetUrl', () => {
  test('resolves public assets against the page origin, not the worker script path', () => {
    expect(clipAssetUrl('/sql-wasm-browser.wasm', 'http://127.0.0.1:3000')).toBe(
      'http://127.0.0.1:3000/sql-wasm-browser.wasm',
    );
    expect(clipAssetUrl('/clip-export-template.clip', 'https://192.168.0.2:3443')).toBe(
      'https://192.168.0.2:3443/clip-export-template.clip',
    );
  });
});

test('テンプレートの同時取得をまとめ、失敗後の再試行で成功結果を保持する', async () => {
  vi.resetModules();
  const { loadClipTemplate } = await import('../clipExportBrowser');
  const fetchAsset = vi.fn()
    .mockResolvedValueOnce(new Response(null, { status: 503 }))
    .mockResolvedValueOnce(new Response(new Uint8Array([42])));
  vi.stubGlobal('fetch', fetchAsset);
  try {
    const first = loadClipTemplate();
    expect(loadClipTemplate()).toBe(first);
    await expect(first).rejects.toThrow('503');
    const retry = loadClipTemplate();
    await expect(retry).resolves.toEqual(new Uint8Array([42]));
    expect(loadClipTemplate()).toBe(retry);
    expect(fetchAsset).toHaveBeenCalledTimes(2);
  } finally {
    vi.unstubAllGlobals();
    vi.resetModules();
  }
});
