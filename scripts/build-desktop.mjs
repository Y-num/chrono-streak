#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { packager } from '@electron/packager';
import * as ResEdit from 'resedit';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const DIST = path.join(ROOT, 'dist');
const ELECTRON_VERSION = '35.7.5';

// 1. Ensure fresh Full & Demo Web builds exist in dist/
execFileSync(process.execPath, [path.join(__dirname, 'build-release.mjs')], {
  cwd: ROOT,
  stdio: 'inherit',
});

const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
const version = pkg.version || '1.0.0';

function copyRecursive(src, dest) {
  const st = fs.statSync(src);
  if (st.isDirectory()) {
    fs.mkdirSync(dest, { recursive: true });
    for (const entry of fs.readdirSync(src)) {
      if (entry === '.DS_Store') continue;
      copyRecursive(path.join(src, entry), path.join(dest, entry));
    }
  } else {
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.copyFileSync(src, dest);
  }
}

// 2. Stage minimal clean Electron app directory (zero devDependencies / node_modules bloat!)
const stageDir = path.join(DIST, '.desktop-stage');
const outBuildsDir = path.join(DIST, 'desktop-builds');
fs.rmSync(stageDir, { recursive: true, force: true });
fs.rmSync(outBuildsDir, { recursive: true, force: true });
fs.mkdirSync(stageDir, { recursive: true });
fs.mkdirSync(outBuildsDir, { recursive: true });

copyRecursive(path.join(DIST, 'full'), stageDir);
fs.copyFileSync(path.join(ROOT, 'desktop', 'main.cjs'), path.join(stageDir, 'main.cjs'));
fs.writeFileSync(
  path.join(stageDir, 'package.json'),
  JSON.stringify(
    {
      name: 'chrono-streak',
      productName: 'CHRONO STREAK',
      version,
      description: 'CHRONO STREAK — 懐中時計ビタ止め × TCGローグライク × 射的',
      main: 'main.cjs',
    },
    null,
    2
  ),
  'utf8'
);

function makeDesktopReadme(osLabel) {
  return `============================================================
CHRONO STREAK 製品版 (${osLabel} / v${version})
懐中時計ビタ止め × 4択カードビルド × パチンコ射的ローグライク
============================================================

【起動方法】
${
  osLabel.startsWith('Windows')
    ? '・フォルダ内の「CHRONO STREAK.exe」をダブルクリックして起動してください。\n  （※初回起動時にWindows SmartScreenの確認が出た場合は「詳細情報」→「実行」で起動できます。F11キーでフルスクリーン切替可能です）'
    : '・「CHRONO STREAK.app」をダブルクリックして起動してください。\n  （※初回のみ開発元確認が出た場合は、アプリを右クリック→「開く」、または「システム設定 → プライバシーとセキュリティ → このまま開く」から起動できます）'
}

【無料体験版からのセーブ引き継ぎ・バックアップ】
・ゲーム画面右上の「統計」アイコン →「💾 データ引継」から、
  無料体験版で発行した引き継ぎコード（CS1-...）を貼り付けてそのまま引き継げます！

【フォントライセンス表記】
・DotGothic16 / Press Start 2P — SIL Open Font License 1.1
`;
}

function patchWindowsExeIconAndVersion(exePath, icoPath) {
  const exeBytes = fs.readFileSync(exePath);
  const exe = ResEdit.NtExecutable.from(exeBytes, { ignoreCert: true });
  const res = ResEdit.NtExecutableResource.from(exe);

  const icoBytes = fs.readFileSync(icoPath);
  const iconFile = ResEdit.Data.IconFile.from(icoBytes);
  ResEdit.Resource.IconGroupEntry.replaceIconsForResource(
    res.entries,
    1,
    1033,
    iconFile.icons.map((item) => item.data)
  );

  const viList = ResEdit.Resource.VersionInfo.fromEntries(res.entries);
  if (viList.length > 0) {
    const vi = viList[0];
    const [maj = 1, min = 0, pat = 0] = version.split('.').map((n) => Number(n) || 0);
    vi.setFileVersion(maj, min, pat, 0, 1033);
    vi.setProductVersion(maj, min, pat, 0, 1033);
    vi.setStringValues(
      { lang: 1033, codepage: 1200 },
      {
        FileDescription: 'CHRONO STREAK',
        ProductName: 'CHRONO STREAK',
        OriginalFilename: 'CHRONO STREAK.exe',
        InternalName: 'CHRONO STREAK',
        LegalCopyright: 'Copyright (c) CHRONO STREAK',
      }
    );
    vi.outputToResourceEntries(res.entries);
  }

  res.outputResource(exe);
  const newBytes = Buffer.from(exe.generate());
  fs.writeFileSync(exePath, newBytes);
}

console.log('\n🔨 Packaging macOS (Apple Silicon arm64 & Intel x64) + Windows (64-bit x64) standalone apps...');

// 3a. Package macOS Apple Silicon (arm64) & Intel (x64) with .icns + ASAR
const icnsPath = path.join(ROOT, 'assets', 'icons', 'icon.icns');
for (const arch of ['arm64', 'x64']) {
  const appPaths = await packager({
    dir: stageDir,
    out: outBuildsDir,
    name: 'CHRONO STREAK',
    platform: 'darwin',
    arch,
    electronVersion: ELECTRON_VERSION,
    asar: true,
    overwrite: true,
    icon: icnsPath,
    appBundleId: 'com.chronostreak.game',
    appCategoryType: 'public.app-category.games',
    quiet: true,
  });

  const macFolder = appPaths[0];
  const appBundle = path.join(macFolder, 'CHRONO STREAK.app');
  fs.writeFileSync(
    path.join(macFolder, 'はじめにお読みください_README.txt'),
    makeDesktopReadme(`macOS ${arch === 'arm64' ? 'Apple Silicon' : 'Intel'}`),
    'utf8'
  );

  // Ad-hoc sign so Apple Silicon macOS verifies linker signatures cleanly!
  if (process.platform === 'darwin') {
    execFileSync('codesign', ['--force', '--deep', '--sign', '-', appBundle]);
  }

  // Clean Electron's root LICENSE/version clutter into a tidy folder zip preserving framework symlinks via ditto
  const zipName = `chrono-streak-v${version}-mac-${arch}.zip`;
  const zipPath = path.join(DIST, zipName);
  fs.rmSync(zipPath, { force: true });
  execFileSync('ditto', ['-c', '-k', '--sequesterRsrc', '--keepParent', macFolder, zipPath]);
}

// 3b. Package Windows 64-bit (win32-x64) + pure-JS PE icon/version patch (zero Wine required!)
const winPaths = await packager({
  dir: stageDir,
  out: outBuildsDir,
  name: 'CHRONO STREAK',
  platform: 'win32',
  arch: 'x64',
  electronVersion: ELECTRON_VERSION,
  asar: true,
  overwrite: true,
  quiet: true,
});

const winFolder = winPaths[0];
const winExe = path.join(winFolder, 'CHRONO STREAK.exe');
patchWindowsExeIconAndVersion(winExe, path.join(ROOT, 'assets', 'icons', 'icon.ico'));
fs.writeFileSync(
  path.join(winFolder, 'はじめにお読みください_README.txt'),
  makeDesktopReadme('Windows 10/11 64bit'),
  'utf8'
);

const winZipPath = path.join(DIST, `chrono-streak-v${version}-win64.zip`);
fs.rmSync(winZipPath, { force: true });
execFileSync('zip', ['-rq', winZipPath, path.basename(winFolder)], { cwd: outBuildsDir });

// Clean temporary staging dir
fs.rmSync(stageDir, { recursive: true, force: true });

const sizeMB = (p) => `${(fs.statSync(p).size / (1024 * 1024)).toFixed(1)} MB`;
console.log('\n🎉 Standalone Desktop Packages Ready:');
console.log(`   • Windows 64-bit (.exe)        : ${winZipPath} (${sizeMB(winZipPath)})`);
console.log(`   • macOS Apple Silicon (.app)   : ${path.join(DIST, `chrono-streak-v${version}-mac-arm64.zip`)} (${sizeMB(path.join(DIST, `chrono-streak-v${version}-mac-arm64.zip`))})`);
console.log(`   • macOS Intel (.app)           : ${path.join(DIST, `chrono-streak-v${version}-mac-x64.zip`)} (${sizeMB(path.join(DIST, `chrono-streak-v${version}-mac-x64.zip`))})`);
