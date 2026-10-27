import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import initSqlJs, { type SqlJsStatic, type SqlValue } from 'sql.js';
import { beforeAll, describe, expect, test } from 'vitest';
import { parseClip } from '../container';
import { buildWorkCmc, isLeftPage, setComicPageColumns } from '../workCmc';

let sql: SqlJsStatic;
let template: Uint8Array;

beforeAll(async () => {
  const require = createRequire(import.meta.url);
  const wasmPath = require.resolve('sql.js/dist/sql-wasm.wasm');
  sql = await initSqlJs({ locateFile: () => wasmPath });
  template = new Uint8Array(readFileSync(join(process.cwd(), 'public', 'clip-export-work-template.cmc')));
});

describe('workCmc', () => {
  test('page sides follow CSP (start left: L R L, start right: R L R)', () => {
    expect([0, 1, 2].map((p) => isLeftPage(p, true))).toEqual([true, false, true]);
    expect([0, 1, 2].map((p) => isLeftPage(p, false))).toEqual([false, true, false]);
  });

  test('builds a right-bound work listing the pages in order', () => {
    const bytes = buildWorkCmc({ sql, template, pageCount: 3, startsOnLeft: false, title: '企画' });
    const db = new sql.Database(bytes);
    try {
      const project = db.exec(
        `SELECT ComicBindPosition, ComicStartPage, ComicStoryStoryName, MaxCanvasFileIndex,
                DefaultPageUnit, DefaultPageResolution, round(DefaultPageWidth * 600 / 25.4),
                round(DefaultPageHeight * 600 / 25.4) FROM Project`,
      )[0]!.values;
      expect(project).toEqual([[1, 1, '企画', 3, 2, 600, 1518, 2150]]);

      const root = db.exec('SELECT MainId, FirstChildIndex FROM CanvasNode WHERE Type = 0')[0]!.values;
      expect(root).toEqual([[1, 2]]);

      // Walk the linked list from the root's first child.
      const nodes = new Map(
        db
          .exec('SELECT MainId, NextIndex, LinkPath FROM CanvasNode WHERE Type = 2')[0]!
          .values.map(([id, next, link]) => [id, { next, link }]),
      );
      const links: SqlValue[] = [];
      for (let id: SqlValue = 2; id !== 0; id = nodes.get(id)!.next) {
        links.push(nodes.get(id)!.link);
      }
      expect(links).toEqual(['.:page0001.clip', '.:page0002.clip', '.:page0003.clip']);

      expect(
        db.exec("SELECT MaxIndex FROM ElemScheme WHERE TableName = 'CanvasNode'")[0]!.values,
      ).toEqual([[4]]);
    } finally {
      db.close();
    }
  });

  test('page columns keep CSP types (REAL crop frame, INTEGER flags)', () => {
    const clip = parseClip(new Uint8Array(readFileSync(join(process.cwd(), 'public', 'clip-export-template.clip'))));
    const db = new sql.Database(clip.sqliteBytes);
    try {
      setComicPageColumns(db, { position: 1, left: false, title: 't' });
      expect(
        db.exec(
          `SELECT typeof(CropFrameDitch), typeof(CropFrameWidth), typeof(CropFrameOptionFlag),
                  typeof(ComicStoryNombreEdgeWidth), CanvasUnit, ComicIsLeftPage FROM Canvas`,
        )[0]!.values,
      ).toEqual([['real', 'real', 'integer', 'real', 2, 0]]);
    } finally {
      db.close();
    }
  });
});
