import { existsSync, readFileSync, unlinkSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { spawnSync } from 'node:child_process';

function pngToIco(png) {
  const header = Buffer.alloc(6);
  header.writeUInt16LE(1, 2);
  header.writeUInt16LE(1, 4);
  const entry = Buffer.alloc(16);
  entry[0] = 192;
  entry[1] = 192;
  entry.writeUInt16LE(1, 4);
  entry.writeUInt16LE(32, 6);
  entry.writeUInt32LE(png.length, 8);
  entry.writeUInt32LE(22, 12);
  return Buffer.concat([header, entry, png]);
}

function findCsc() {
  const roots = [
    join(process.env.WINDIR ?? 'C:\\Windows', 'Microsoft.NET', 'Framework64', 'v4.0.30319', 'csc.exe'),
    join(process.env.WINDIR ?? 'C:\\Windows', 'Microsoft.NET', 'Framework', 'v4.0.30319', 'csc.exe'),
  ];
  return roots.find((path) => existsSync(path));
}

const staging = resolve(process.argv[2] ?? '');
if (!staging) {
  throw new Error('staging');
}

const csc = findCsc();
if (!csc) {
  throw new Error('csc.exe not found');
}

const ico = join(staging, 'MangaSketcher.ico');
const exe = join(staging, 'MangaSketcher.exe');
writeFileSync(ico, pngToIco(readFileSync(join(process.cwd(), 'public/icons/icon-192.png'))));

const result = spawnSync(
  csc,
  [
    '/nologo',
    '/optimize+',
    '/target:winexe',
    `/win32icon:${ico}`,
    `/out:${exe}`,
    resolve('scripts/publish/MangaSketcherLauncher.cs'),
  ],
  { encoding: 'utf8', windowsHide: true },
);
unlinkSync(ico);
if (result.status !== 0 || !existsSync(exe)) {
  throw new Error(result.stderr || result.stdout || 'csc failed');
}
