---
name: powershell-utf8-bom
description: >-
  Save Windows PowerShell 5.1 scripts as UTF-8 with BOM so Japanese and other
  non-ASCII string literals parse. Use when creating or editing .ps1 files,
  publishing MangaSketcher launchers (ensure-node.ps1), or when PowerShell
  reports ParserError / UnexpectedToken / mojibake like 縺. PowerShellのUTF-8 with BOM 保存.
---

# PowerShellのUTF-8 with BOM 保存

Windows の **PowerShell 5.1** は BOM なし UTF-8 を **ANSI（日本語 Windows では CP932）** として読む。`.ps1` 内の日本語が文字列を食い、`ParserError` / `UnexpectedToken` / `縺悟､ｱ謨励＠` になる。

## Never

- BOM なし UTF-8 の `.ps1` を配布・コミットして終わりにする
- 受取側の `powershell.exe`（5.1）で日本語リテラル付きスクリプトを動かす前提で、エディタ既定の UTF-8 のままにする

## Always

`.ps1` を書いた・直した直後に **UTF-8 with BOM** で書き直す。

```powershell
$p = 'A:\dev\MangaSketcher\scripts\publish\ensure-node.ps1'
$utf8 = New-Object System.Text.UTF8Encoding $false
$t = [System.IO.File]::ReadAllText($p, $utf8)
$bom = New-Object System.Text.UTF8Encoding $true
[System.IO.File]::WriteAllText($p, $t, $bom)
```

複数ファイルなら同じ処理を繰り返す。`Write` / `StrReplace` のあと BOM が落ちることがあるので、**編集の最後に必ず付け直す。**

## Verify

先頭 3 バイトが `EF BB BF` であること。

```powershell
Format-Hex -Path $p | Select-Object -First 1
```

受取側で `powershell -NoProfile -File that.ps1` がパーサーエラーにならないこと。
