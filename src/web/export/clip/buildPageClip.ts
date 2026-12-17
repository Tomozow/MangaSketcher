/**
 * Build one CSP .clip file from the cleaned export template plus page content.
 * Environment-agnostic (works in a Web Worker and in Node tests); callers
 * provide an initialized sql.js runtime.
 */
import type { SqlJsStatic } from 'sql.js';
import { convertWrapToExplicitNewlines } from '../../../domain/textWrap';
import type { Rect, WritingMode } from '../../../domain/types';
import { writingModeOf } from '../../../domain/types';
import { sortPageTexts } from '../sortPageTexts';
import {
  rasterizeCanvasPreviewPng,
  readPageTemplateRgba,
  writeCanvasPreview,
} from './canvasPreview';
import { rebuildExternalChunk, appendInkOffscreen } from './clipDb';
import { randomDocumentUuid, rebuildClip, type ParsedClip } from './container';
import {
  CLIP_CANVAS_HEIGHT,
  CLIP_CANVAS_WIDTH,
  CLIP_NAME_FOLDER_ID,
  CLIP_TEXT_FOLDER_ID,
} from './exportConstants';
import {
  cloneTextLayer,
  addInkLayer,
  createIdAllocator,
  pickTextLayerTemplate,
  setCanvasCurrentLayer,
  setLayerSelect,
  type CloneTextLayerParams,
} from './layerOps';
import { TEXT_LAYER_PROTOTYPES } from './textPrototypes.gen';
import {
  DIALOGUE_FONT_VALUE,
  FONT_SIZE_SCALE,
  textLayerPrototypeMainId,
  verticalTextMetrics,
  horizontalTextMetrics,
} from './textTlv';
import { setComicPageColumns, type ComicPageInfo } from './workCmc';

export interface ClipPageTextInput {
  content: string;
  box: Rect;
  fontSize: number;
  writingMode?: WritingMode;
}

// 前回の基本セリフ（原稿幅の1/48）を見本のサイズ20に合わせ、個別の拡縮は保つ。
export function clipFontSizePt(fontSizePx: number, rasterWidth: number): number {
  const fontPx = Math.max(1, Number.isFinite(fontSizePx) ? fontSizePx : 12);
  return (fontPx * 48 / rasterWidth) * (DIALOGUE_FONT_VALUE / FONT_SIZE_SCALE);
}

/**
 * Convert a page text to cloneTextLayer params: wrap → explicit CRLF, box
 * top-right → canvas anchor, px → pt. Returns null when the app renders
 * nothing for this text (empty/degenerate), in which case no layer is made.
 */
export function pageTextToClipSpec(
  text: ClipPageTextInput,
  rasterWidth: number,
  rasterHeight: number,
): CloneTextLayerParams | null {
  const mode = writingModeOf(text.writingMode);
  const content = convertWrapToExplicitNewlines(text.content, text.box, text.fontSize, mode);
  if (content.length === 0) {
    return null;
  }

  const fontSizePt = clipFontSizePt(text.fontSize, rasterWidth);
  const fontSizeValue = Math.round(fontSizePt * FONT_SIZE_SCALE);

  if (mode === 'horizontal') {
    let anchorLeft = Math.round(text.box.x * (CLIP_CANVAS_WIDTH / rasterWidth));
    const anchorTop = Math.max(
      0,
      Math.round(text.box.y * (CLIP_CANVAS_HEIGHT / rasterHeight)),
    );
    const metrics = horizontalTextMetrics(content, fontSizeValue);
    if (anchorLeft < 0) {
      anchorLeft = 0;
    }
    if (anchorLeft + metrics.width > CLIP_CANVAS_WIDTH) {
      anchorLeft = Math.max(0, CLIP_CANVAS_WIDTH - metrics.width);
    }
    return {
      content,
      anchorLeft,
      anchorRight: anchorLeft + metrics.width,
      anchorTop,
      fontSizePt,
      writingMode: 'horizontal',
    };
  }

  let anchorRight = Math.round(
    (text.box.x + text.box.width) * (CLIP_CANVAS_WIDTH / rasterWidth),
  );
  const anchorTop = Math.max(
    0,
    Math.round(text.box.y * (CLIP_CANVAS_HEIGHT / rasterHeight)),
  );

  const metrics = verticalTextMetrics(content, fontSizeValue);
  if (anchorRight - metrics.width < 0) {
    anchorRight = metrics.width;
  }

  return { content, anchorRight, anchorTop, fontSizePt, writingMode: 'vertical' };
}

export interface BuildPageClipInput {
  sql: SqlJsStatic;
  /** Parsed public/clip-export-template.clip; not mutated. */
  template: ParsedClip;
  texts: readonly ClipPageTextInput[];
  rasterWidth: number;
  rasterHeight: number;
  /** 1517 × 2149 RGBA, or null to keep the transparent template line art. */
  lineartRgba?: Uint8Array | null;
  /**
   * Decoded page_template pixels (1517×2149 RGBA). When omitted, decoded from
   * the template once per page. Pass a cached copy from the export job.
   */
  templatePreviewRgba?: Uint8Array;
  /** Skip compositing and write this PNG into CanvasPreview as-is. */
  previewPng?: Uint8Array;
  /** Make this a page of a .cmc work (multi-page export). */
  comicPage?: ComicPageInfo;
}

export function buildPageClip(input: BuildPageClipInput): Uint8Array {
  const db = new input.sql.Database(input.template.sqliteBytes);
  try {
    let extas = [...input.template.extas];
    const alloc = createIdAllocator(db);

    for (const text of sortPageTexts(input.texts)) {
      const spec = pageTextToClipSpec(text, input.rasterWidth, input.rasterHeight);
      if (!spec) {
        continue;
      }
      const prototypeId = textLayerPrototypeMainId(spec.content);
      const template = pickTextLayerTemplate(TEXT_LAYER_PROTOTYPES, spec.content);
      const result = cloneTextLayer(db, prototypeId, CLIP_TEXT_FOLDER_ID, spec, extas, alloc, {
        template,
        useFolderRender: true,
        dialogueStyle: true,
      });
      extas = result.extas;
    }

    let currentLayer = CLIP_NAME_FOLDER_ID;
    if (input.lineartRgba) {
      const ink = addInkLayer(db, alloc, CLIP_NAME_FOLDER_ID, extas);
      extas = ink.extas;
      currentLayer = ink.layerId;
      extas = appendInkOffscreen(
        db,
        ink.offscreenId,
        input.lineartRgba,
        CLIP_CANVAS_WIDTH,
        CLIP_CANVAS_HEIGHT,
        extas,
      );
    }

    const previewPng =
      input.previewPng ??
      rasterizeCanvasPreviewPng({
        templateRgba: input.templatePreviewRgba ?? readPageTemplateRgba(db),
        lineartRgba: input.lineartRgba ?? null,
        texts: input.texts,
        rasterWidth: input.rasterWidth,
        rasterHeight: input.rasterHeight,
      });
    writeCanvasPreview(db, previewPng);

    if (input.comicPage) {
      setComicPageColumns(db, input.comicPage);
    }
    setCanvasCurrentLayer(db, currentLayer);
    setLayerSelect(db, currentLayer);
    rebuildExternalChunk(db, extas);
    // rebuildExternalChunk deletes + reinserts rows; VACUUM keeps freed pages
    // (deleted strings) out of the emitted database.
    db.run('VACUUM');
    const sqliteBytes = db.export();
    // Mint a fresh CHNKHead UUID per file. Reusing the template id makes CSP /
    // Explorer reuse the template's thumbnail cache, so the exported file
    // appears to have no thumbnail (ClipMerger clip_io.py; confirmed against
    // app_export_p001.clip vs usersave2).
    return rebuildClip(
      {
        ...input.template,
        extas,
        head: { ...input.template.head, documentUuid: randomDocumentUuid() },
      },
      sqliteBytes,
    );
  } finally {
    db.close();
  }
}
