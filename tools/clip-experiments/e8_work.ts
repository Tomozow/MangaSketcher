// Writes sample/_experiments/E8_work/ (3-page CSP work, starts on the left) for manual CSP EX checking.
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { unzipSync } from 'fflate';
import initSqlJs from 'sql.js';
import { ClipExportJob } from '../../src/web/export/clip/clipExportJob';
import type { ClipWorkerResponse } from '../../src/web/export/clip/clipExportProtocol';

async function main() {
  const require = createRequire(import.meta.url);
  const wasmPath = require.resolve('sql.js/dist/sql-wasm.wasm');
  const sql = await initSqlJs({ locateFile: () => wasmPath });
  const pub = (n: string) => new Uint8Array(readFileSync(join(process.cwd(), 'public', n)));
  let job!: ClipExportJob;
  const done = new Promise<Blob>((resolve, reject) => {
    job = new ClipExportJob({
      loadSql: async () => sql,
      loadTemplate: async () => pub('clip-export-template.clip'),
      loadWorkTemplate: async () => pub('clip-export-work-template.cmc'),
      decodeInkPng: async () => null,
      post: (m: ClipWorkerResponse) => {
        if (m.type === 'need-ink') queueMicrotask(() => job.receiveInk(m.index, null));
        if (m.type === 'done') resolve(m.blob);
        if (m.type === 'error') reject(new Error(m.message));
      },
    });
  });
  const box = { x: 800, y: 150, width: 200, height: 600 };
  void job.run({
    type: 'start', mode: 'zip', rasterWidth: 1200, rasterHeight: 1700,
    folderName: 'E8_work', workName: 'E8_work', startsOnLeft: true, title: 'E8 作品テスト',
    entryNames: ['page0001.clip', 'page0002.clip', 'page0003.clip'],
    pages: ['いちページ', 'にページ', 'さんページ'].map((content) => ({ texts: [{ content, box, fontSize: 48 }] })),
  });
  const entries = unzipSync(new Uint8Array(await (await done).arrayBuffer()));
  for (const [name, bytes] of Object.entries(entries)) {
    const out = join(process.cwd(), 'sample', '_experiments', name);
    mkdirSync(dirname(out), { recursive: true });
    writeFileSync(out, bytes);
  }
}
void main();
