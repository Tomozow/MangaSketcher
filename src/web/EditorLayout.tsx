'use client';

import type { MouseEvent } from 'react';
import { useCallback, useEffect, useRef, useState } from 'react';
import type { PageId } from '@/src/domain/types';
import { selectedTextIdsOf } from '@/src/domain/text';
import { selectTargetFlagsOf } from '@/src/domain/types';
import {
  withoutStockedClips,
  withoutStockedTexts,
  stockGridFitPageUnits,
  STOCK_GRID_MIN_FIT_PAGE_UNITS,
} from '@/src/domain/stockItems';
import { moveWorkspacePageToStock, nextFreeStockPagePosition } from '@/src/web/stock/stockActions';
import type { EditorDocumentAction } from '@/src/domain/editorReducer';
import type { EditorDocument, EditorHistory } from '@/src/storage/types';
import type { AutosaveStatus } from '@/src/storage/autosave';
import type { WorkspaceEffect } from '@/src/web/gestures';
import type { InkEngine } from '@/src/web/ink/InkEngine';
import type { MarqueePreview, LassoPreview, ClipLiveTransform, TextLiveTransform } from '@/src/web/useEditorController';
import { colors } from '@/src/theme/tokens';
import { styles } from './editorStyles';
import { CompactSidebar } from './CompactSidebar';
import { WorkspaceNav } from './WorkspaceNav';
import { PdfPanePlaceholder } from './PdfPanePlaceholder';
import { useSharedStock } from './SharedStock';
import { StockPane, STOCK_TRASH_DROP_ATTR } from './StockPane';
import { reduceWorkspaceGrab, type WorkspaceGrab } from './workspaceGrab';
import { PageInkOverlay } from './PageInkOverlay';
import { TextEditBar } from './TextEditBar';
import type { TextEditSelection } from '@/src/web/TextEditBar';
import type { PdfExtractPayload } from '@/src/web/pdf/PdfPageViewer';
import { WorkspaceExportControls } from './WorkspaceExportControls';
import { AppSettingsMenu } from './AppSettingsMenu';
import { WorkspaceLayoutMenu } from './WorkspaceLayoutMenu';
import { WorkspaceStrip } from './WorkspaceStrip';
import { navigateHomeAfterCheckpoint } from './editorNavigate';
import { hardNavigate } from './hardNavigate';
import { publicUrl } from '@/src/web/publicUrl';
import { IconBack, IconMoon, IconPdf, IconStock, IconSun } from './chromeIcons';
import { useChromeTheme } from './useChromeTheme';
import { useAppSettings } from './useAppSettings';
import { PdfDrawerResizeHandle } from './SplitHandle';
import {
  clampPdfDrawerHeight,
  clampPdfDrawerWidth,
  clampStockDrawerHeight,
  clampStockDrawerWidth,
  DEFAULT_STOCK_DRAWER_HEIGHT,
  DEFAULT_STOCK_DRAWER_WIDTH,
  nextPdfDrawerHeight,
  nextPdfDrawerWidth,
  nextStockDrawerHeight,
  nextStockDrawerWidth,
  PDF_DRAWER_BOTTOM_GAP_PX,
  PDF_DRAWER_TOP_PX,
  STOCK_DRAWER_EDGE_GAP_PX,
} from '@/src/domain/uiLayout';
import {
  STOCK_EDGE_REVEAL_HOLD_MS,
  shouldRevealStockAtDockEdge,
} from '@/src/web/stock/stockEdgeReveal';

type EditorLayoutProps = {
  doc: EditorDocument;
  history: EditorHistory;
  pendingInkCount?: number;
  pdfMissing: boolean;
  textEditing: boolean;
  textSelection: TextEditSelection | null;
  dispatch: (action: EditorDocumentAction) => void;
  applyWorkspaceEffects: (
    effects: WorkspaceEffect[],
    fingerPositions: Map<number, { x: number; y: number }>,
    surfaceRect: DOMRect | null,
  ) => string | null | undefined;
  commitTextEdit: (textId: string, content: string) => void;
  deleteText: (textId: string) => void;
  duplicateText: (textId: string) => void;
  deleteClip: (clipId: string) => void;
  duplicateClip: (clipId: string) => void;
  insertClipOnPage: (clipId: string) => void;
  mergeSelectedClips: (clipId: string) => void;
  onTextEditingChange: (editing: boolean) => void;
  onUndo: () => void;
  onRedo: () => void;
  pdfBytes: ArrayBuffer | null;
  onPdfViewChange: (patch: {
    currentPage?: number;
    zoom?: number;
    panX?: number;
    panY?: number;
  }) => void;
  onPickPdf: (file: File) => Promise<void>;
  onExtractPdfText: (payload: PdfExtractPayload) => void;
  inkEngine: InkEngine | null;
  inkFrame: number;
  marqueePreview: MarqueePreview | null;
  lassoPreview: LassoPreview | null;
  clipLiveTransforms: Readonly<Record<string, ClipLiveTransform>>;
  textLiveTransforms: Readonly<Record<string, TextLiveTransform>>;
  autosaveStatus: AutosaveStatus;
  onRetrySave: () => Promise<boolean>;
  onExportRecoveryPack: () => void;
  getPageThumb: (pageId: PageId) => ImageBitmap | undefined;
  getClipRasterSize: (clipId: string) => { width: number; height: number };
  clearPageInk: (pageId: PageId) => void;
  onNavigateHome: () => Promise<void>;
  onTextDraftChange: (draft: string | null) => void;
};

/** Failures at or above this count offer the memory export in addition to retry. */
const SAVE_FAILURES_OFFER_EXPORT = 2;

function saveStatusLabel(status: AutosaveStatus): string {
  if ((status.saveFailures ?? 0) > 0) {
    return '保存できていません';
  }
  if (status.encodingCount > 0) {
    return 'エンコード中';
  }
  return '未保存';
}

export function EditorLayout({
  doc,
  history,
  pendingInkCount,
  pdfMissing,
  textEditing,
  textSelection,
  dispatch,
  applyWorkspaceEffects,
  commitTextEdit,
  deleteText,
  duplicateText,
  deleteClip,
  duplicateClip,
  insertClipOnPage,
  mergeSelectedClips,
  onTextEditingChange,
  onUndo,
  onRedo,
  pdfBytes,
  onPdfViewChange,
  onPickPdf,
  onExtractPdfText,
  inkEngine,
  inkFrame,
  marqueePreview,
  lassoPreview,
  clipLiveTransforms,
  textLiveTransforms,
  autosaveStatus,
  onRetrySave,
  onExportRecoveryPack,
  getPageThumb,
  getClipRasterSize,
  clearPageInk,
  onNavigateHome,
  onTextDraftChange,
}: EditorLayoutProps) {
  const { theme, toggleTheme } = useChromeTheme();
  const [appSettings, updateAppSettings] = useAppSettings();
  const [workspaceGrab, setWorkspaceGrab] = useState<WorkspaceGrab | null>(null);
  const suppressTrashToggleRef = useRef(false);
  const [shared, setShared] = useState(false);
  const [stockOpen, setStockOpen] = useState(false);
  const [stockEdgeReveal, setStockEdgeReveal] = useState(false);
  const stockVisible = stockOpen || stockEdgeReveal;
  const common = useSharedStock(shared && stockVisible, doc, inkEngine, dispatch);
  // 旧作品の自由配置座標は維持し、表示とヒット判定だけを整列に統一する。
  const paneDoc: EditorDocument = shared ? common.view : { ...doc, stockLayout: 'grid' };
  const stockEdgeRevealRef = useRef(false);
  const stockEdgeHideTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  stockEdgeRevealRef.current = stockEdgeReveal;
  const [pageDelete, setPageDelete] = useState<{ pageId: PageId; source: 'workspace' | 'stock' } | null>(
    null,
  );

  const insertPageAfter = useCallback(
    (pageId: PageId) => {
      if (doc.selectedPageId !== pageId) {
        dispatch({ type: 'selectPage', pageId });
      }
      dispatch({ type: 'insertAfterSelected' });
      setPageDelete(null);
    },
    [dispatch, doc.selectedPageId],
  );

  const confirmPageDelete = useCallback(
    (pageId: PageId, source: 'workspace' | 'stock') => {
      dispatch({
        type: source === 'stock' ? 'deleteStockPage' : 'deleteWorkspacePage',
        pageId,
      });
      setPageDelete(null);
    },
    [dispatch],
  );

  const movePageToStockNow = useCallback(
    (pageId: PageId) => {
      const fromIndex = doc.workspaceOrder.indexOf(pageId);
      if (fromIndex < 0) {
        return;
      }
      const { x, y } = nextFreeStockPagePosition(doc.stock);
      const actions = moveWorkspacePageToStock(
        pageId,
        fromIndex,
        x,
        y,
        doc.rasterWidth,
        doc.rasterHeight,
      );
      if (shared) {
        void common.add(actions);
        setPageDelete(null);
        setStockOpen(true);
        return;
      }
      for (const action of actions) {
        dispatch(action);
      }
      if (doc.stockPane === 'trash') {
        dispatch({ type: 'setUiLayout', stockPane: 'stock' });
      }
      setShared(false);
      setStockOpen(true);
      setPageDelete(null);
    },
    [dispatch, shared, common.add, doc.rasterHeight, doc.rasterWidth, doc.stock, doc.stockPane, doc.workspaceOrder],
  );

  const clearPageInkNow = useCallback(
    (pageId: PageId) => {
      clearPageInk(pageId);
      setPageDelete(null);
    },
    [clearPageInk],
  );

  const confirmEmptyTrash = useCallback(() => {
    const trashCount =
      doc.trash.length + (doc.trashClips ?? []).length + (doc.trashTexts ?? []).length;
    if (trashCount === 0) {
      return;
    }
    if (!window.confirm('ゴミ箱を空にしますか？ページやアイテムは完全に削除されます。')) {
      return;
    }
    dispatch({ type: 'emptyTrash' });
  }, [dispatch, doc.trash.length, doc.trashClips, doc.trashTexts]);

  useEffect(() => {
    if (!pageDelete) {
      return;
    }
    const onPointerDown = (event: PointerEvent) => {
      if (event.target instanceof Element) {
        if (event.target.closest('[data-page-delete-chrome]')) {
          return;
        }
        if (event.target.closest('[data-page-number-band]')) {
          return;
        }
      }
      setPageDelete(null);
    };
    document.addEventListener('pointerdown', onPointerDown, true);
    return () => document.removeEventListener('pointerdown', onPointerDown, true);
  }, [pageDelete]);

  useEffect(() => {
    const clearHideTimer = () => {
      if (stockEdgeHideTimerRef.current != null) {
        clearTimeout(stockEdgeHideTimerRef.current);
        stockEdgeHideTimerRef.current = null;
      }
    };

    if (workspaceGrab) {
      clearHideTimer();
      if (!appSettings.stockRevealOnBottomEdge) {
        setStockEdgeReveal(false);
        return;
      }
      const onMove = (event: PointerEvent) => {
        if (
          shouldRevealStockAtDockEdge(
            event.clientY,
            window.innerHeight,
            appSettings.swapTopbarAndStock ? 'top' : 'bottom',
          )
        ) {
          setStockEdgeReveal(true);
        }
      };
      document.addEventListener('pointermove', onMove);
      return () => document.removeEventListener('pointermove', onMove);
    }

    if (!stockEdgeRevealRef.current) {
      return;
    }
    if (!appSettings.stockHideAfterEdgeDrop) {
      setStockOpen(true);
      setStockEdgeReveal(false);
      return;
    }
    stockEdgeHideTimerRef.current = setTimeout(() => {
      stockEdgeHideTimerRef.current = null;
      setStockEdgeReveal(false);
    }, STOCK_EDGE_REVEAL_HOLD_MS);
    return () => clearHideTimer();
  }, [
    workspaceGrab,
    appSettings.stockRevealOnBottomEdge,
    appSettings.stockHideAfterEdgeDrop,
    appSettings.swapTopbarAndStock,
  ]);

  const handleWorkspaceEffects = useCallback(
    (
      effects: WorkspaceEffect[],
      fingerPositions: Map<number, { x: number; y: number }>,
      surfaceRect: DOMRect | null,
    ) => {
      setWorkspaceGrab((prev) => reduceWorkspaceGrab(prev, effects));
      for (const effect of effects) {
        if (effect.type === 'grabPage') {
          setPageDelete(null);
        }
        if (effect.type === 'showPageDelete') {
          setPageDelete({ pageId: effect.pageId, source: 'workspace' });
        }
      }
      return applyWorkspaceEffects(effects, fingerPositions, surfaceRect);
    },
    [applyWorkspaceEffects],
  );

  const handleNavigateHome = useCallback(
    (event: MouseEvent<HTMLAnchorElement>) => {
      event.preventDefault();
      void navigateHomeAfterCheckpoint(onNavigateHome, (path) => hardNavigate(path));
    },
    [onNavigateHome],
  );

  const handleLiveContent = useCallback(
    (draft: string | null) => {
      onTextDraftChange(draft);
    },
    [onTextDraftChange],
  );

  const pdfVisible = doc.pdfViewerVisible;
  const stockFitItems =
    paneDoc.stockPane === 'trash'
      ? [
          ...doc.trash.map((pageId) => ({ pageId, x: 0, y: 0 })),
          ...(doc.trashClips ?? []).map((clipId) => ({ kind: 'clip' as const, clipId, x: 0, y: 0 })),
          ...(doc.trashTexts ?? []).map((textId) => ({ kind: 'text' as const, textId, x: 0, y: 0 })),
        ]
      : paneDoc.stock;
  const stockFitUnits = Math.max(STOCK_GRID_MIN_FIT_PAGE_UNITS, stockGridFitPageUnits(stockFitItems));
  const bodyRef = useRef<HTMLDivElement>(null);
  const saveFailures = autosaveStatus.saveFailures ?? 0;
  const saveKind =
    saveFailures > 0
      ? 'failed'
      : autosaveStatus.encodingCount > 0
        ? 'encoding'
        : autosaveStatus.unsaved
          ? 'unsaved'
          : 'idle';
  const [retrying, setRetrying] = useState(false);

  const [stockResizeGhost, setStockResizeGhost] = useState<{ w: number; h: number } | null>(null);
  const [pdfResizeGhost, setPdfResizeGhost] = useState<{ w: number; h: number } | null>(null);
  const stockResizeStartRef = useRef({ w: DEFAULT_STOCK_DRAWER_WIDTH, h: DEFAULT_STOCK_DRAWER_HEIGHT });
  const pdfResizeStartRef = useRef({ w: 0.32, h: 1 });

  const stockFreeSize =
    stockVisible && paneDoc.stockPane !== 'trash' && paneDoc.stockLayout === 'free';
  const stockHeightEdge = appSettings.swapTopbarAndStock ? 's' : 'n';
  const pdfWidthAnchor = appSettings.chromeFlip ? 'left' : 'right';

  const previewStockSize = useCallback(
    (totalDx: number, totalDy: number) => {
      const body = bodyRef.current;
      const start = stockResizeStartRef.current;
      if (!body) {
        return start;
      }
      return {
        w: nextStockDrawerWidth(start.w, totalDx, body.clientWidth, 'right'),
        h: nextStockDrawerHeight(
          start.h,
          totalDy,
          body.clientHeight - STOCK_DRAWER_EDGE_GAP_PX * 2,
          stockHeightEdge,
        ),
      };
    },
    [stockHeightEdge],
  );

  const previewPdfSize = useCallback(
    (totalDx: number, totalDy: number) => {
      const body = bodyRef.current;
      const start = pdfResizeStartRef.current;
      if (!body) {
        return start;
      }
      return {
        w: nextPdfDrawerWidth(start.w, totalDx, body.clientWidth, pdfWidthAnchor),
        h: nextPdfDrawerHeight(
          start.h,
          totalDy,
          body.clientHeight - PDF_DRAWER_TOP_PX - PDF_DRAWER_BOTTOM_GAP_PX,
        ),
      };
    },
    [pdfWidthAnchor],
  );

  const handleStockResizeStart = useCallback(() => {
    stockResizeStartRef.current = {
      w: clampStockDrawerWidth(doc.stockDrawerWidth),
      h: clampStockDrawerHeight(doc.stockDrawerHeight),
    };
  }, [doc.stockDrawerHeight, doc.stockDrawerWidth]);

  const handlePdfResizeStart = useCallback(() => {
    pdfResizeStartRef.current = {
      w: clampPdfDrawerWidth(doc.pdfDrawerWidth),
      h: clampPdfDrawerHeight(doc.pdfDrawerHeight),
    };
  }, [doc.pdfDrawerHeight, doc.pdfDrawerWidth]);

  const handleStockResizePreview = useCallback(
    (totalDx: number, totalDy: number) => {
      setStockResizeGhost(previewStockSize(totalDx, totalDy));
    },
    [previewStockSize],
  );

  const handlePdfResizePreview = useCallback(
    (totalDx: number, totalDy: number) => {
      setPdfResizeGhost(previewPdfSize(totalDx, totalDy));
    },
    [previewPdfSize],
  );

  const handleStockResizeCommit = useCallback(
    (totalDx: number, totalDy: number) => {
      const next = previewStockSize(totalDx, totalDy);
      setStockResizeGhost(null);
      dispatch({
        type: 'setUiLayout',
        stockDrawerWidth: next.w,
        stockDrawerHeight: next.h,
      });
    },
    [dispatch, previewStockSize],
  );

  const handlePdfResizeCommit = useCallback(
    (totalDx: number, totalDy: number) => {
      const next = previewPdfSize(totalDx, totalDy);
      setPdfResizeGhost(null);
      dispatch({
        type: 'setUiLayout',
        pdfDrawerWidth: next.w,
        pdfDrawerHeight: next.h,
      });
    },
    [dispatch, previewPdfSize],
  );

  const handleStockResizeCancel = useCallback(() => {
    setStockResizeGhost(null);
  }, []);

  const handlePdfResizeCancel = useCallback(() => {
    setPdfResizeGhost(null);
  }, []);

  const handleStockDrawerReset = useCallback(() => {
    setStockResizeGhost(null);
    dispatch({
      type: 'setUiLayout',
      stockDrawerWidth: DEFAULT_STOCK_DRAWER_WIDTH,
      stockDrawerHeight: DEFAULT_STOCK_DRAWER_HEIGHT,
    });
  }, [dispatch]);

  return (
    <div
      ref={bodyRef}
      className={styles.body}
      data-ms-shell="body"
      data-ms-theme={theme}
      data-ms-pdf={pdfVisible ? 'open' : 'closed'}
      data-ms-stock={stockVisible ? 'open' : 'closed'}
      data-ms-chrome-flip={appSettings.chromeFlip ? '1' : '0'}
      data-ms-stock-top={appSettings.swapTopbarAndStock ? '1' : '0'}
      data-ms-stock-fit={stockVisible ? '1' : '0'}
      data-ms-stock-free-size={stockFreeSize ? '1' : '0'}
      style={{
        ['--ms-background' as string]: colors.background,
        ['--ms-pdf-drawer-w' as string]: String(clampPdfDrawerWidth(doc.pdfDrawerWidth)),
        ['--ms-pdf-drawer-h' as string]: String(clampPdfDrawerHeight(doc.pdfDrawerHeight)),
        ['--ms-stock-drawer-w' as string]: String(clampStockDrawerWidth(doc.stockDrawerWidth)),
        ['--ms-stock-drawer-h' as string]: String(clampStockDrawerHeight(doc.stockDrawerHeight)),
        ['--ms-page-aspect' as string]: String(
          doc.rasterWidth > 0 ? doc.rasterHeight / doc.rasterWidth : 1.41667,
        ),
      }}
    >
      <div id="editor-main-split" className={styles.mainColumn}>
        <div className={styles.splitRow} data-ms-shell="split-row">
          <div
            id="editor-workspace-pane"
            className={styles.pane}
            data-ms-shell="pane"
            data-ms-region="workspace"
            aria-label="ワークスペース"
            style={{ flexGrow: 1, flexShrink: 1, flexBasis: 0 }}
          >
            <WorkspaceStrip
              workspaceOrder={doc.workspaceOrder}
              pages={doc.pages}
              pasteboardClips={withoutStockedClips(doc.pasteboardClips, doc.stock, doc.trashClips)}
              clipLiveTransforms={clipLiveTransforms}
              pasteboardTexts={withoutStockedTexts(
                doc.pasteboardTexts,
                doc.stock,
                doc.trashTexts,
                doc.trashClipAttachedTexts,
              )}
              selectedPageId={doc.selectedPageId}
              selectedClipId={doc.selectedClipId}
              selectedClipIds={doc.selectedClipIds}
              tool={doc.tool}
              tools={doc.tools}
              zoom={doc.workspaceZoom}
              panX={doc.workspacePanX}
              panY={doc.workspacePanY}
              rasterWidth={doc.rasterWidth}
              rasterHeight={doc.rasterHeight}
              getClipRasterSize={getClipRasterSize}
              stripLayout={doc}
              applyWorkspaceEffects={handleWorkspaceEffects}
              getPageThumb={getPageThumb}
              selectedTextId={doc.selectedTextId}
              selectedTextIds={doc.selectedTextIds}
              selectTargets={selectTargetFlagsOf(doc.tools)}
              selectLasso={doc.tools.selectLasso === true}
              scissorsLasso={doc.tools.scissorsLasso === true}
              textLiveTransforms={textLiveTransforms}
              onDeleteText={deleteText}
              onDuplicateText={duplicateText}
              onConfirmText={() => dispatch({ type: 'selectText', textId: null })}
              inkEngine={inkEngine}
              inkFrame={inkFrame}
              deletePageId={pageDelete?.source === 'workspace' ? pageDelete.pageId : null}
              onDeletePage={(pageId) => confirmPageDelete(pageId, 'workspace')}
              onInsertPage={insertPageAfter}
              onMovePageToStock={movePageToStockNow}
              onClearPageInk={clearPageInkNow}
            />
            {inkEngine ? (
              <PageInkOverlay
                doc={doc}
                engine={inkEngine}
                marqueePreview={marqueePreview}
                lassoPreview={lassoPreview}
                clipLiveTransforms={clipLiveTransforms}
                textLiveTransforms={textLiveTransforms}
                onDeleteClip={deleteClip}
                onDuplicateClip={duplicateClip}
                onInsertClip={insertClipOnPage}
                onMergeClips={mergeSelectedClips}
              />
            ) : null}
          </div>
        </div>
      </div>

      <header className={styles.topbar} data-ms-shell="nav">
        <a href={publicUrl('/')} className={styles.chromeIcon} onClick={handleNavigateHome} aria-label="一覧へ" title="一覧へ">
          <IconBack />
        </a>
        <div className={styles.topbarTitle}>
          <h1 className={styles.headerTitle}>{doc.name}</h1>
        </div>
        <WorkspaceLayoutMenu doc={doc} dispatch={dispatch} />
        <AppSettingsMenu settings={appSettings} onChange={updateAppSettings} />
        {appSettings.stockPdfButtonsOnPalette ? null : (
          <>
            <button
              type="button"
              className={`${styles.chromeIcon} ${stockOpen ? styles.chromeIconPressed : ''}`}
              aria-label="ストック"
              aria-pressed={stockOpen}
              title="ストック"
              onClick={() => setStockOpen((open) => !open)}
            >
              <IconStock />
            </button>
            <button
              type="button"
              className={`${styles.chromeIcon} ${pdfVisible ? styles.chromeIconPressed : ''}`}
              aria-label="PDF 表示切替"
              aria-pressed={pdfVisible}
              title="PDF"
              onClick={() => dispatch({ type: 'setUiLayout', pdfViewerVisible: !doc.pdfViewerVisible })}
            >
              <IconPdf />
            </button>
          </>
        )}
        <WorkspaceExportControls
          doc={doc}
          inkEngine={inkEngine}
          onBeforeExport={onNavigateHome}
        />
        <button
          type="button"
          className={styles.chromeIcon}
          aria-label="明るい／暗いUI"
          title="明るい／暗いUI"
          onClick={toggleTheme}
        >
          {theme === 'dark' ? <IconSun /> : <IconMoon />}
        </button>
      </header>

      <div className={styles.toolsOverlay} data-ms-shell="pane" data-ms-region="tools" aria-label="ツール">
        <CompactSidebar
          doc={doc}
          history={history}
          pendingInkCount={pendingInkCount}
          textEditing={textEditing}
          dispatch={dispatch}
          onUndo={onUndo}
          onRedo={onRedo}
          shortcuts={appSettings.shortcuts}
          toolFlyoutOnFirstTap={appSettings.toolFlyoutOnFirstTap}
          leading={
            appSettings.navBarVisible ? (
              <WorkspaceNav doc={doc} dispatch={dispatch} pageTurnUnit={appSettings.pageTurnUnit} />
            ) : undefined
          }
          trailing={
            appSettings.stockPdfButtonsOnPalette ? (
              <div className={styles.toolRail} role="toolbar" aria-label="ストックとPDF">
                <button
                  type="button"
                  className={`${styles.chromeIcon} ${stockOpen ? styles.chromeIconPressed : ''}`}
                  aria-label="ストック"
                  aria-pressed={stockOpen}
                  title="ストック"
                  onClick={() => setStockOpen((open) => !open)}
                >
                  <IconStock />
                </button>
                <button
                  type="button"
                  className={`${styles.chromeIcon} ${pdfVisible ? styles.chromeIconPressed : ''}`}
                  aria-label="PDF 表示切替"
                  aria-pressed={pdfVisible}
                  title="PDF"
                  onClick={() => dispatch({ type: 'setUiLayout', pdfViewerVisible: !doc.pdfViewerVisible })}
                >
                  <IconPdf />
                </button>
              </div>
            ) : undefined
          }
        />
      </div>

      {stockVisible ? (
        <div
          id="editor-sidebar-split"
          className={styles.stockDock}
          data-ms-shell="pane"
          data-ms-region="stock"
          style={{ ['--ms-stock-fit-units' as string]: String(stockFitUnits) }}
        >
          {stockFreeSize ? (
            appSettings.swapTopbarAndStock ? (
              <>
                <PdfDrawerResizeHandle
                  edge="w"
                  onStart={handleStockResizeStart}
                  onPreview={handleStockResizePreview}
                  onCommit={handleStockResizeCommit}
                  onCancel={handleStockResizeCancel}
                  onReset={handleStockDrawerReset}
                  label="ストックの幅"
                />
                <PdfDrawerResizeHandle
                  edge="s"
                  onStart={handleStockResizeStart}
                  onPreview={handleStockResizePreview}
                  onCommit={handleStockResizeCommit}
                  onCancel={handleStockResizeCancel}
                  onReset={handleStockDrawerReset}
                  label="ストックの高さ"
                />
                <PdfDrawerResizeHandle
                  edge="sw"
                  onStart={handleStockResizeStart}
                  onPreview={handleStockResizePreview}
                  onCommit={handleStockResizeCommit}
                  onCancel={handleStockResizeCancel}
                  onReset={handleStockDrawerReset}
                  label="ストックの幅と高さ"
                />
              </>
            ) : (
              <>
                <PdfDrawerResizeHandle
                  edge="w"
                  onStart={handleStockResizeStart}
                  onPreview={handleStockResizePreview}
                  onCommit={handleStockResizeCommit}
                  onCancel={handleStockResizeCancel}
                  onReset={handleStockDrawerReset}
                  label="ストックの幅"
                />
                <PdfDrawerResizeHandle
                  edge="n"
                  onStart={handleStockResizeStart}
                  onPreview={handleStockResizePreview}
                  onCommit={handleStockResizeCommit}
                  onCancel={handleStockResizeCancel}
                  onReset={handleStockDrawerReset}
                  label="ストックの高さ"
                />
                <PdfDrawerResizeHandle
                  edge="nw"
                  onStart={handleStockResizeStart}
                  onPreview={handleStockResizePreview}
                  onCommit={handleStockResizeCommit}
                  onCancel={handleStockResizeCancel}
                  onReset={handleStockDrawerReset}
                  label="ストックの幅と高さ"
                />
              </>
            )
          ) : null}
          <aside className={styles.stockSheet} aria-label="ストック">
            <StockPane
              key={shared ? 'shared' : doc.stockPane}
              onStockDrop={shared ? common.add : undefined}
              onTextDrop={shared ? common.transfer : undefined}
              doc={paneDoc}
              dispatch={shared ? (action) => {
                if (action.type === 'setUiLayout' && action.stockPane === 'trash') setShared(false);
                common.route(action);
              } : dispatch}
              workspaceGrab={workspaceGrab}
              onWorkspaceGrabEnd={() => setWorkspaceGrab(null)}
              onDroppedToTrash={() => {
                suppressTrashToggleRef.current = true;
              }}
              getPageThumb={shared && !workspaceGrab ? (id) => common.preview.getThumb(paneDoc.pages[id].rasterId) : getPageThumb}
              workspaceEngine={inkEngine}
              inkEngine={shared ? common.preview : inkEngine}
              deletePageId={pageDelete?.source === 'stock' ? pageDelete.pageId : null}
              onShowPageDelete={(pageId) => {
                if (!pageId) {
                  setPageDelete(null);
                  return;
                }
                setPageDelete({ pageId, source: 'stock' });
              }}
              onDeletePage={(pageId) => {
                if (!shared) return confirmPageDelete(pageId, 'stock');
                common.route({ type: 'deleteStockPage', pageId });
                setPageDelete(null);
              }}
            />
          {shared && common.error && <div role="alert" style={{position:'relative', background:'Canvas', color:'CanvasText'}}>{common.error}</div>}
          </aside>
          <div className={styles.stockDrawerHead}>
            <div className={styles.stockSeg} role="group" aria-label="ストック表示">
              <button type="button" className={styles.stockSegButton}
                aria-pressed={!shared && doc.stockPane === 'stock'}
                onClick={() => {
                  setShared(false);
                  dispatch({ type: 'setUiLayout', stockPane: 'stock' });
                }}>整列</button>
              <button type="button" className={styles.stockSegButton} aria-pressed={shared}
                onClick={() => setShared(true)}>共通</button>
              {paneDoc.stockPane === 'trash' && (
                <button
                  type="button"
                  className={`${styles.stockSegButton} ${styles.stockSegButtonDanger}`}
                  aria-label="ゴミ箱を空にする"
                  disabled={
                    doc.trash.length === 0 &&
                    (doc.trashClips ?? []).length === 0 &&
                    (doc.trashTexts ?? []).length === 0
                  }
                  onClick={confirmEmptyTrash}
                >
                  空にする
                </button>
              )}
              <button
                type="button"
                className={`${styles.stockSegButton} ${paneDoc.stockPane === 'trash' ? styles.chromeIconPressed : ''}`}
                aria-pressed={paneDoc.stockPane === 'trash'}
                aria-label="ゴミ箱"
                {...{ [STOCK_TRASH_DROP_ATTR]: '' }}
                onClick={() => {
                  if (suppressTrashToggleRef.current) {
                    suppressTrashToggleRef.current = false;
                    return;
                  }
                  setShared(false);
                  dispatch({
                    type: 'setUiLayout',
                    stockPane: paneDoc.stockPane === 'trash' ? 'stock' : 'trash',
                  });
                }}
              >
                ゴミ箱
              </button>
            </div>
          </div>
        </div>
      ) : null}

      {pdfVisible ? (
        <aside
          className={styles.pdfDrawer}
          data-ms-shell="pane"
          data-ms-region="pdf"
          aria-label="PDF"
        >
          {appSettings.chromeFlip ? (
            <>
              <PdfDrawerResizeHandle
                edge="e"
                onStart={handlePdfResizeStart}
                onPreview={handlePdfResizePreview}
                onCommit={handlePdfResizeCommit}
                onCancel={handlePdfResizeCancel}
              />
              <PdfDrawerResizeHandle
                edge="s"
                onStart={handlePdfResizeStart}
                onPreview={handlePdfResizePreview}
                onCommit={handlePdfResizeCommit}
                onCancel={handlePdfResizeCancel}
              />
              <PdfDrawerResizeHandle
                edge="se"
                onStart={handlePdfResizeStart}
                onPreview={handlePdfResizePreview}
                onCommit={handlePdfResizeCommit}
                onCancel={handlePdfResizeCancel}
              />
            </>
          ) : (
            <>
              <PdfDrawerResizeHandle
                edge="w"
                onStart={handlePdfResizeStart}
                onPreview={handlePdfResizePreview}
                onCommit={handlePdfResizeCommit}
                onCancel={handlePdfResizeCancel}
              />
              <PdfDrawerResizeHandle
                edge="s"
                onStart={handlePdfResizeStart}
                onPreview={handlePdfResizePreview}
                onCommit={handlePdfResizeCommit}
                onCancel={handlePdfResizeCancel}
              />
              <PdfDrawerResizeHandle
                edge="sw"
                onStart={handlePdfResizeStart}
                onPreview={handlePdfResizePreview}
                onCommit={handlePdfResizeCommit}
                onCancel={handlePdfResizeCancel}
              />
            </>
          )}
          <PdfPanePlaceholder
            visible
            hasPdf={Boolean(doc.pdf)}
            pdfMissing={pdfMissing}
            pdfBytes={pdfBytes}
            pdf={
              doc.pdf
                ? {
                    opfsPath: doc.pdf.opfsPath,
                    generation: doc.pdf.generation,
                    currentPage: doc.pdf.currentPage,
                    pageCount: doc.pdf.pageCount,
                    zoom: doc.pdf.zoom,
                    panX: doc.pdf.panX,
                    panY: doc.pdf.panY,
                    sourceTextByPage: doc.pdf.sourceTextByPage,
                    extractSanitizePunctuation: doc.pdf.extractSanitizePunctuation,
                  }
                : null
            }
            onViewChange={onPdfViewChange}
            onPickPdf={onPickPdf}
            onExtractText={onExtractPdfText}
            onToggleExtractSanitizePunctuation={(enabled) =>
              dispatch({ type: 'setPdfExtractSanitizePunctuation', enabled })
            }
          />
        </aside>
      ) : null}

      {stockResizeGhost ? (
        <div
          className={`${styles.stockDock} ${styles.drawerResizeGhost}`}
          aria-hidden
          style={{
            ['--ms-stock-drawer-w' as string]: String(stockResizeGhost.w),
            ['--ms-stock-drawer-h' as string]: String(stockResizeGhost.h),
          }}
        />
      ) : null}
      {pdfResizeGhost ? (
        <div
          className={`${styles.pdfDrawer} ${styles.drawerResizeGhost}`}
          aria-hidden
          style={{
            ['--ms-pdf-drawer-w' as string]: String(pdfResizeGhost.w),
            ['--ms-pdf-drawer-h' as string]: String(pdfResizeGhost.h),
          }}
        />
      ) : null}

      <TextEditBar
        selection={
          doc.tool === 'text' && selectedTextIdsOf(doc).length <= 1 ? textSelection : null
        }
        layoutKey={`${doc.workspaceZoom}:${doc.workspacePanX}:${doc.workspacePanY}:${
          textSelection ? JSON.stringify(textLiveTransforms[textSelection.id] ?? null) : ''
        }`}
        onCommit={commitTextEdit}
        onDeleteText={deleteText}
        onDuplicateText={duplicateText}
        onFinish={() => dispatch({ type: 'selectText', textId: null })}
        onEditingChange={onTextEditingChange}
        onLiveContent={handleLiveContent}
      />
      {saveKind !== 'idle' ? (
        <div
          className={styles.saveStatusCorner}
          data-ms-save={saveKind}
          aria-live="polite"
        >
          <span
            className={`${styles.saveStatusDot} ${
              saveFailures > 0
                ? styles.saveStatusFailed
                : autosaveStatus.encodingCount > 0
                  ? styles.saveStatusEncoding
                  : styles.saveStatusUnsaved
            }`}
            aria-hidden
          />
          <span className={styles.saveStatusLabel}>{saveStatusLabel(autosaveStatus)}</span>
          {saveFailures > 0 ? (
            <>
              <span className={styles.saveStatusHint}>
                ページを再読み込みせず、再試行してください
              </span>
              <button
                type="button"
                className={styles.saveStatusAction}
                disabled={retrying}
                onClick={() => {
                  setRetrying(true);
                  void onRetrySave().finally(() => setRetrying(false));
                }}
              >
                {retrying ? '再試行中…' : '再試行'}
              </button>
              {saveFailures >= SAVE_FAILURES_OFFER_EXPORT ? (
                <button type="button" className={styles.saveStatusAction} onClick={onExportRecoveryPack}>
                  書き出して退避
                </button>
              ) : null}
            </>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
