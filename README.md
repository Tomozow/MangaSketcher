# MangaSketcher

iPad 向けのマンガネーム編集アプリ（Next.js + TypeScript）。

iPhone / Android 対応は後回しにし、**iPad の画面サイズと操作性**を優先しています。保存は端末内の IndexedDB / OPFS のみです。

![スクリーンショット](docs/screenshot.png)

## 対象環境

- iPadOS 17 以降の Safari（Apple Pencil）
- 日常利用: Safari の「ホーム画面に追加」（PWA）。App Store には出しません
- 開発: Node.js 20 以上

## T3 のプロジェクトスクリプト

初回は `npm ci` を実行します。日常の編集には「iPad 開発」を使います。接続先 URL とログは実行ターミナルに表示されます。停止は同じターミナルで Ctrl+C。静的配信を切り替える前に現在の配信を停止してください。

| T3 | コマンド | 用途 |
| --- | --- | --- |
| iPad 開発 | `npm run dev:ipad` | HTTPS、ホットリロード |
| PC 開発 | `npm run dev` | HTTP、ポート 3000。iPad 開発と択一 |
| LAN 配信 | `npm run start:https-lan` | 既存の out を iPad と PC で確認。CA 配布はポート 3002 |
| PC 静的配信 | `npm run start:static` | localhost で確認 |
| Chrome 起動 | `npm run start:chrome` | 専用プロファイルで静的版を開く |
| 静的ビルド | `npm run build:static` | out を更新 |
| ビルド後に LAN 配信 | `npm run build:lan` | ビルド成功時のみ配信 |
| Windows 配布 ZIP | `npm run package:win` | 既存の out から publish に作成。外部送信なし |
| 型チェック / テスト | `npm run typecheck` / `npm test` | 開発時の検証 |

LAN・PC 静的配信中はターミナルで `list`、表示番号で旧版へ切替、`out` で最新版へ復帰、`quit` で終了します。切替後は iPad のホーム画面から開き直してください。

## 画面構成

`アプリレイアウト.jpg` のワイヤーに沿った 1 画面シェルです。

| 領域 | 役割 |
| --- | --- |
| ツールパレット & プロパティ | 編集ツールと選択中オブジェクトの設定 |
| ネームストック | ネーム／ストック一覧 |
| ワークスペース | 作業中スロット |
| PDF | 参照 PDF |

## 出張先・PC なしで使う

プロジェクトデータは iPad 上に残ります。必要なのは **一度 HTTPS（または iPad 自身の localhost）で開いてホーム画面に追加する** ことです。以後はオフラインでもシェルが Service Worker から起きます。

1. 静的ファイルを用意する（PC があるとき一度だけ）:

```bash
npm install
npm run build:static
```

2. `out/` を HTTPS で公開する。手元の LAN 配信はサイトルートに置く。GitHub Pages は `.github/workflows/pages.yml` が `out/` を載せる。プロジェクトサイト（`https://<user>.github.io/<repo>/`）ではビルド時に `NEXT_PUBLIC_BASE_PATH` が付く。`*.github.io` リポジトリはルートのまま。`out/.nojekyll` も書き出します。
3. iPad の Safari でその URL を開く → 共有 → **ホーム画面に追加**
4. 追加したアイコンから起動して作業する。Wi-Fi がなくても、一覧と開いたことのあるエディタ画面は動きます

PC がある場で HTTPS を試す（証明書のインストール不要）:

```bash
npm run build:static
npm run start:static
```

別ターミナルで:

```bash
npm run start:static:https
```

表示された `https://….trycloudflare.com` を iPad の Safari で開き、共有 → ホーム画面に追加します。PC と iPad は同じ Wi-Fi である必要はありませんが、トンネル中は PC の電源とネットが必要です。ホーム画面に入れたあとは、オフラインでもシェルは端末内に残ります。

開発中の `http://<PCのLAN IP>:3000` はセキュアコンテキストではないため、OPFS と Service Worker が使えません。

## 開発

```bash
npm install
npm run dev
```

同じ Wi-Fi の iPad Safari から `http://<PCのIPv4>:3000` を開きます。Windows ファイアウォールで 3000/tcp の受信を許可してください。

型チェックとテスト:

```bash
npm run typecheck
npm test
```

Node サーバーとして配信する場合:

```bash
npm run build
npm start
```

## GitHub

`main` を既定ブランチとして使います。Issue / PR テンプレートは `.github/` にあります。

秘密情報は `.env` に置き、リポジトリへコミットしないでください（`.env.example` を雛形にします）。
