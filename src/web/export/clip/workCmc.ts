/**
 * CSP multi-page work (.cmc) export: the .cmc page list plus the comic-page
 * columns each page .clip needs. Values follow csp-format's work.rs, which
 * was checked against CSP EX (docs/spec/07-cmc.md, docs/validation/V8-cmc.md
 * in https://github.com/nanikasheila/csp-format).
 *
 * Every page is a single right-bound page; the whole canvas is the trim
 * (no bleed), since the app has no bleed.
 */
import type { Database, SqlJsStatic, SqlValue } from 'sql.js';
import { CLIP_CANVAS_HEIGHT, CLIP_CANVAS_WIDTH, CLIP_CANVAS_RESOLUTION } from './exportConstants';

const UNIT_MM = 2;
const BIND_RIGHT = 1;
const ROOT_NODE = 1;
const NODE_ROOT = 0;
const NODE_PAGE = 2;

const TRIM_WIDTH_MM = (CLIP_CANVAS_WIDTH * 25.4) / CLIP_CANVAS_RESOLUTION;
const TRIM_HEIGHT_MM = (CLIP_CANVAS_HEIGHT * 25.4) / CLIP_CANVAS_RESOLUTION;

export interface ComicPageInfo {
  /** Position in the work, counted from 0. */
  position: number;
  left: boolean;
  title: string;
}

/** Page file name inside the work folder (CSP's own naming). */
export function workPageFileName(index: number): string {
  return `page${String(index + 1).padStart(4, '0')}.clip`;
}

/** CSP: a page is left when its position is even, flipped when the work starts on the right. */
export function isLeftPage(position: number, startsOnLeft: boolean): boolean {
  return (position % 2 === 0) === startsOnLeft;
}

type Row = [string, SqlValue][];

/** Work/story settings shared by the .cmc Project row and every page Canvas (CSP's new-comic defaults). */
function storyColumns(title: string): Row {
  return [
    ['ComicStoryStoryName', title],
    ['ComicStoryUseStoryIndex', 0],
    ['ComicStoryStoryIndex', 0],
    ['ComicStorySubTitle', ''],
    ['ComicStoryStoryPosition', 1],
    ['ComicStoryAuthorName', ''],
    ['ComicStoryAuthorPosition', 2],
    ['ComicStoryUsePageNumber', 0],
    ['ComicStoryPageNumberStart', 1],
    ['ComicStoryPageNumberPosition', 3],
    ['ComicStoryNombreStart', 1],
    ['ComicStoryNombreFont', 'I-OTFアンチックStd B'],
    ['ComicStoryNombreFontSize', 9.0],
    ['ComicStoryNombreFontPostScriptName', 'IwaAntStd-Bd'],
    ['ComicStoryUseShownNombre', 0],
    ['ComicStoryNombrePosition', 5],
    ['ComicStoryNombrePrefix', ''],
    ['ComicStoryNombreSuffix', ''],
    ['ComicStoryUseHiddenNombre', 0],
    ['ComicStoryNombreColor', 0],
    ['ComicStoryNombreUseEdge', 0],
    ['ComicStoryNombreEdgeWidth', 0.3],
    ['ComicStoryNombreEdgeUnit', 2],
    ['ComicStoryYPageNombreOffset', 5.0],
    ['ComicStoryYPageNombreOffsetUnit', 2],
    ['ComicStoryXPageNombreOffset', 0.0],
    ['ComicStoryXPageNombreOffsetUnit', 2],
  ];
}

/** Crop frame (トンボ) columns: `CropFrame*` on a page, `DefaultPage*` in the .cmc. */
function cropFrameColumns(page: boolean): Row {
  const pick = (pageName: string, cmcName: string) => (page ? pageName : cmcName);
  return [
    [pick('CropFrameWidth', 'DefaultPageCropWidth'), TRIM_WIDTH_MM],
    [pick('CropFrameHeight', 'DefaultPageCropHeight'), TRIM_HEIGHT_MM],
    [pick('CropFrameDitch', 'DefaultPageCropDitch'), 0.0],
    [pick('CropFrameCropOffsetX', 'DefaultPageCropOffsetX'), 0.0],
    [pick('CropFrameCropOffsetY', 'DefaultPageCropOffsetY'), 0.0],
    [pick('CropFrameInnerWidth', 'DefaultPageCropInnerWidth'), TRIM_WIDTH_MM],
    [pick('CropFrameInnerHeight', 'DefaultPageCropInnerHeight'), TRIM_HEIGHT_MM],
    [pick('CropFrameInnerOffsetX', 'DefaultPageCropInnerOffsetX'), 0.0],
    [pick('CropFrameInnerOffsetY', 'DefaultPageCropInnerOffsetY'), 0.0],
    [pick('CropFrameSafeMarginLeft', 'DefaultPageSafeMarginLeft'), 0.0],
    [pick('CropFrameSafeMarginTop', 'DefaultPageSafeMarginTop'), 0.0],
    [pick('CropFrameSafeMarginRight', 'DefaultPageSafeMarginRight'), 0.0],
    [pick('CropFrameSafeMarginBottom', 'DefaultPageSafeMarginBottom'), 0.0],
    [pick('CropFrameMergeDitch', 'DefaultPageCropMergeDitch'), 0.0],
  ];
}

/** Columns CSP declares REAL; JS can't tell 0.0 from 0, so the type comes from the name. */
const REAL_COLUMN =
  /^(CropFrame(?!OptionFlag|UnitKind|InnerOffsetBasePosition|DesignationType|Show)\w+|ComicStory\w*(FontSize|EdgeWidth|Offset))$/;

function sqlType(name: string, value: SqlValue): string {
  if (typeof value === 'string') return 'TEXT';
  return REAL_COLUMN.test(name) || !Number.isInteger(value) ? 'REAL' : 'INTEGER';
}

function columnNames(db: Database, table: string): Set<string> {
  const result = db.exec(`PRAGMA table_info(${table})`)[0];
  return new Set((result?.values ?? []).map((row) => String(row[1])));
}

/** Add any missing columns (the CSP way: nullable, DEFAULT NULL), then set the values on every row. */
function updateColumns(db: Database, table: string, row: Row, where = ''): void {
  const existing = columnNames(db, table);
  for (const [name, value] of row) {
    if (!existing.has(name)) {
      db.run(`ALTER TABLE ${table} ADD COLUMN ${name} ${sqlType(name, value)} DEFAULT NULL`);
    }
  }
  db.run(
    `UPDATE ${table} SET ${row.map(([name]) => `${name} = ?`).join(', ')} ${where}`,
    row.map(([, value]) => value),
  );
}

/**
 * Turn the template's illustration canvas into a page of a work. The export
 * template already registers these columns in ParamScheme; only the Canvas
 * table lacks them.
 */
export function setComicPageColumns(db: Database, page: ComicPageInfo): void {
  updateColumns(db, 'Canvas', [
    ['CanvasUnit', UNIT_MM],
    ['CanvasWidth', TRIM_WIDTH_MM],
    ['CanvasHeight', TRIM_HEIGHT_MM],
    ['CanvasDoublePage', 0],
    ['ComicBindPosition', BIND_RIGHT],
    ['ComicHasComicCover', 0],
    ['ComicHasDoubleCover', 0],
    ['ComicPageIndex', page.position],
    ['ComicIsLeftPage', page.left ? 1 : 0],
    // Bits: 2 left page, 4 right page.
    ['CropFrameOptionFlag', page.left ? 2 : 4],
    ['CropFrameUnitKind', UNIT_MM],
    ['CropFrameInnerOffsetBasePosition', 0],
    ['CropFrameDesignationType', 1],
    ['CropFrameShow', 1],
    ['SafeFrameShow', 0],
    ...cropFrameColumns(true),
    ...storyColumns(page.title),
  ]);
}

export interface BuildWorkCmcInput {
  sql: SqlJsStatic;
  /** public/clip-export-work-template.cmc (plain SQLite, one page). */
  template: Uint8Array;
  pageCount: number;
  startsOnLeft: boolean;
  title: string;
}

/** Build the .cmc listing `page0001.clip`… in reading order. */
export function buildWorkCmc(input: BuildWorkCmcInput): Uint8Array {
  if (input.pageCount < 1) {
    throw new Error('a work needs at least one page');
  }
  const db = new input.sql.Database(input.template);
  try {
    updateColumns(db, 'Project', [
      ['ProjectRootCanvasNode', ROOT_NODE],
      ['ComicBindPosition', BIND_RIGHT],
      ['ComicStartPage', input.startsOnLeft ? 0 : 1],
      ['ComicBindAndStartPageIndeterminate', 0],
      ['ComicShowStyle', 0],
      ['ComicCoverExist', 0],
      ...storyColumns(input.title),
      ['DefaultPageUnit', UNIT_MM],
      ['DefaultPageWidth', TRIM_WIDTH_MM],
      ['DefaultPageHeight', TRIM_HEIGHT_MM],
      ['DefaultPageResolution', CLIP_CANVAS_RESOLUTION],
      ['DefaultPageDoublePage', 0],
      ...cropFrameColumns(false),
      ['DefaultPageCropOptionFlag', 0],
      ['DefaultPageUseCropFrame', 1],
      ['DefaultPageSettingType', 'Comic'],
      ['MaxCanvasFileIndex', input.pageCount],
    ]);

    // BookBindWarning is CSP's own check; it recomputes it when a page opens.
    db.run('DELETE FROM CanvasNode');
    const insertNode = (main: number, type: number, next: number, child: number, link: string | null) =>
      db.run(
        `INSERT INTO CanvasNode (MainId, Type, NextIndex, FirstChildIndex, SelectedIndex, CanvasIndex,
           PageFlag, Memo, BookBindMemo, BookBindWarning, BookBindWarningDef, LinkPath)
         VALUES (?, ?, ?, ?, ?, 0, 0, '', '', 0, ?, ?)`,
        [main, type, next, child, child, type === NODE_PAGE ? 1 : 0, link],
      );
    const pageNode = (i: number) => ROOT_NODE + 1 + i;
    insertNode(ROOT_NODE, NODE_ROOT, 0, pageNode(0), null);
    for (let i = 0; i < input.pageCount; i++) {
      const next = i + 1 < input.pageCount ? pageNode(i + 1) : 0;
      insertNode(pageNode(i), NODE_PAGE, next, 0, `.:${workPageFileName(i)}`);
    }
    db.run("UPDATE ElemScheme SET MaxIndex = ? WHERE TableName = 'CanvasNode'", [
      pageNode(input.pageCount - 1),
    ]);
    db.run('VACUUM');
    return db.export();
  } finally {
    db.close();
  }
}
