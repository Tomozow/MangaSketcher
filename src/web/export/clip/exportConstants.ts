import { publicUrl } from '@/src/web/publicUrl';

/** CSP canvas size baked into the export template (600 DPI). */
export const CLIP_CANVAS_WIDTH = 6071;
export const CLIP_CANVAS_HEIGHT = 8598;
export const CLIP_CANVAS_RESOLUTION = 600;

// プレビューと同じ寸法でインクを受け取り、保存時に拡大する。
export const CLIP_PREVIEW_WIDTH = 1517;
export const CLIP_PREVIEW_HEIGHT = 2149;
export const CLIP_TEXT_FOLDER_ID = 35; // セリフ
export const CLIP_NAME_FOLDER_ID = 63; // ラフ内のネーム

/** Static assets served from public/. */
export const CLIP_TEMPLATE_URL = publicUrl('/clip-export-template.clip');
/** Empty one-page CSP work from csp-format (THIRD_PARTY_NOTICES.md). */
export const CLIP_WORK_TEMPLATE_URL = publicUrl('/clip-export-work-template.cmc');
export const CLIP_SQL_WASM_URL = publicUrl('/sql-wasm-browser.wasm');
