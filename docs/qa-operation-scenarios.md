# ユーザー操作の棚卸しと回帰検査

15カテゴリ、75シナリオ。A〜D の60件と E の7件を自動検査。残る E は8件。番号と列を合わせて参照する。★は今回追加、修は修正前の失敗を確認したもの。無印は既存検査。複数の操作を一つのテストで連続検査する場合もある。

Vitest 全113ファイル827件成功（今回追加11件、前回追加8件）。件数には細かな単体検査とソースの静的検査も含む。実機での画面操作は未実施。各節に対応するテストのファイル名を拡張子なしで示す。

## 01 作品と遷移

対象テスト　projectStore, projectRoutes, operationFlows

- A 作成→一覧に表示
- B 複製→改名→原本削除→起動GC後も全画像を保持★
- C 空・過長・不正IDを拒否
- D 空白付き旧URL→新URLで同じID★修
- E 未自動検証　戻る操作と削除済みURLの再訪で別作品を開かない

## 02 ページと見開き

対象テスト　layout, scenarios, operationFlows

- A 追加と挿入後の読み順
- B 表紙単独と左右見開き
- C 全退避で0ページ→逆順復元★
- D 削除→Undo→Redo→空にする→遅延復元を無視★
- E 未自動検証　ページ複製の導線と画像の独立性を確認（専用操作は未特定）

## 03 インク

対象テスト　workspaceFsm, strokeDraw, inkEngine, encodeLifecycle, deviceScenarios

- A 筆圧による太さ・濃度
- B ペン描画と指パンの並行
- C エンコード中の画像破棄で処理終了
- D 一時失敗から再試行、継続失敗は通知
- E ペン→消しゴム径変更→ページ外cancel→再描画時の新しい始点と筆圧をFSMで照合★

## 04 テキスト

対象テスト　operationFlows, textEditCommit, textEmpty, deviceScenarios

- A 変更済み入力の明示確定
- B 空入力を削除処理へ渡す
- C IME変換中の通常blurを無視
- D 表示域変更で意図せず確定しない
- E ページ・台紙の文字作成→横書き・色・サイズ→移動とリサイズ→編集Undo/Redo→所属往復と空文字削除。不正値・移動失敗も検査★

## 05 選択と切抜き

対象テスト　deviceScenarios, editorReducer, clipGeometry, inkEngine

- A 矩形と投げ縄で画素を切り出し、元画像と両コマを照合★
- B 矩形・多角形の文字判定とストック中の文字・コマの除外★
- C 複数選択時のボタン重複防止（静的）
- D 結合をUndoして元コマを復元
- E 切抜き→変形→付属文字ごとストック→取り出し→文字をページ間と台紙へ移動→コマ結合とUndo→削除・復元★

## 06 通常ストック

対象テスト　operationFlows, stockFsm, stockClipAttach

- A 全ページを順次登録★
- B 並べ替えで先頭を末尾へ★
- C 削除直後の取り出しを無視★
- D ゴミ箱から負の位置へ戻すと先頭★
- E 長押し相当の時間経過後にサムネと空地を移動→取消→遅延up。FSMのドラッグ開始回数を照合★

## 07 共通ストック

対象テスト　sharedStock

- A 別作品へ反復取込して画像IDを分離
- B 付属文字の相対位置を維持
- C 保存成功時に移動確定、失敗→再試行→Undo・Redo
- D 一括保存失敗時に元作品を保持
- E 作品A→共通→Bの保存失敗・再試行・Undo/Redo。両作品の保存データと共通欄を再取得し、件数・画像バイト列・付属文字を照合★

## 08 保存と復旧

対象テスト　autosave, autosaveFailure, generationSnapshot, idbGenerations, editorBoot

- A 非表示用flushで文書とエンコード済み画像を保存
- B 処理中の画像に依存する保存を保留
- C 世代スナップショットの検査
- D 旧DB移行→保存→GC→再読込
- E 接続中・接続済みの両方でvisibilitychange(hidden)とpagehideを連続発火し、共有接続の解放と保存完了後に別接続のloadEditorBootで復旧★修

## 09 PDF取込

対象テスト　pdfImport, pdfText, scenarios, projectPack

- A 読込前に保存点を作る
- B 保存点失敗で読込停止
- C 見開きからルビを除き本文を配置、原文保持
- D PackからPDFを除外
- E 未自動検証　大容量PDFを差替え→保存→再起動で位置と本文を照合

## 10 範囲指定

対象テスト　operationFlows, selectExportPages

- A 全ページ順を維持
- B 選択消失で現在ページ指定を無効化★
- C 逆順・範囲外を含む108通り★
- D 22桁・400桁貼付→並べ替え後も末尾を含む★修
- E 未自動検証　モバイル数値入力での選択範囲とプレビューを照合

## 11 CLIP

対象テスト　runClipExport, clipExportBrowser

- A 単体で作品内番号を維持
- B ZIPのページ別インクと進捗
- C 中断・取得失敗でWorker終了
- D 503後に再取得して成功結果を共有
- E 未自動検証　CSP下のWASM読込と実アプリでのレイヤー再編集

## 12 画像とPDF出力

対象テスト　exportWorkspacePdf, exportWorkspaceMiniJpg, composePagePng, waitForInkEncode

- A PDF右開きとしおり
- B miniJpgで全体を1枚化
- C 空作品の出力拒否
- D エンコード待機のタイムアウト
- E 未自動検証　PNG・PDF・miniJpgの保存ダイアログ取消後に再出力し画質を確認

## 13 ProjectPack

対象テスト　projectPack

- A ゴミ箱と台紙コマを往復
- B 新IDで取込
- C パス逸脱・未登録画像・展開上限超過を拒否
- D 保存失敗時に部分作品を残さない
- E 未自動検証　大容量ZIP取込中に端末をロックし再試行

## 14 LAN転送

対象テスト　lanPackHub, client, rtcTransport

- A コード発行→送受信→削除
- B 確認拒否・承認前の受信を拒否
- C 申告サイズ超過・コード枯渇を拒否
- D 応答停止をタイムアウト扱い
- E ローカルHTTPで待機中と開始前のAbortSignal→コード破棄→再発行→ZIP一致★

## 15 操作環境

対象テスト　workspaceFsm, toolShortcuts, historyShortcuts, desktopNavKeys, serviceWorker

- A 複数指のジェスチャー遷移
- B ツールキー判定
- C 履歴キーと移動キー判定
- D オフライン用キャッシュ方針の検査
- E 未自動検証　外付けキーボードとIME併用時のショートカット誤発火、更新後の再起動を確認

## 発見した不具合と再現方法

- 01D　旧パスの %20book-1%20 は検証時だけ空白を除いていた。src/web/projectRoutes.ts でクエリと同じ正規化を使用。operationFlows の旧ブックマーク検査で往復を確認。
- 10D　1に0を21個または399個続けて終端欄に貼ると指数表記または Infinity に変換され、再解析で末尾が欠けた。src/web/export/selectExportPages.ts で安全な整数範囲に収めてから文字列化。operationFlows で入力欄と選択処理を連結して検査。

## 再実行

対象を絞る場合は `npx vitest run operationFlows projectStore`。全体は `npm test`。型検査は `npx tsc -p tsconfig.next.json --noEmit` と `npm run typecheck`、本番ビルドは `npm run build`。いずれも成功。実機では実際のポインタ配送と描画、IME編集中の履歴、スクロール競合、OSによる書込み途中の強制終了、端末間の通信中断を別途確認する。
