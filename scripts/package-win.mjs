import { execFileSync } from 'node:child_process';
import { accessSync, cpSync, mkdirSync, mkdtempSync, renameSync, rmSync } from 'node:fs';
import { join, resolve } from 'node:path';

// 配信中の out は読み取り専用。作成途中の ZIP は配布先に出さない。
accessSync('out/index.html');
mkdirSync('publish', { recursive: true });
const stage = mkdtempSync(resolve('publish/.stage-'));
const app = join(stage, 'app');
try {
  // 展開先で動くホストと初回起動に必要なファイルだけを同梱する。
  for (const path of ['out', 'scripts/static-host', 'scripts/lanHttpsShared.mjs']) {
    cpSync(path, join(app, path), { recursive: true });
  }
  for (const file of ['start-all.bat', 'ensure-node.ps1', 'download-node.bat', 'MangaSketcher.vbs']) {
    cpSync(join('scripts/publish', file), join(app, file));
  }
  const options = { stdio: 'inherit', windowsHide: true };
  execFileSync(process.execPath, ['scripts/publish/write-launcher.mjs', stage], options);
  const zip = join(stage, 'package.zip');
  execFileSync('tar.exe', ['-acf', zip, '-C', stage, 'MangaSketcher.exe', 'app'], options);
  // 一時ディレクトリの識別子を使い、同日の既存版も残す。
  const date = new Date().toLocaleDateString('sv-SE').replaceAll('-', '');
  const dest = join('publish', `MangaSketcher-${date}-${stage.slice(-6)}.zip`);
  renameSync(zip, dest);
  console.log(resolve(dest));
} finally {
  rmSync(stage, { recursive: true, force: true });
}
