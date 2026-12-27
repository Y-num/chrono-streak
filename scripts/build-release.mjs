#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const DIST = path.join(ROOT, 'dist');

const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
const relCfgPath = path.join(ROOT, 'release.config.json');
const relCfg = fs.existsSync(relCfgPath)
  ? JSON.parse(fs.readFileSync(relCfgPath, 'utf8'))
  : { demoMaxStage: 5, storeLinks: {} };

const version = pkg.version || '1.0.0';
const demoMaxStage = Number(relCfg.demoMaxStage) || 5;
const storeLinks = {
  itch: process.env.ITCH_URL || (relCfg.storeLinks && relCfg.storeLinks.itch) || '',
  booth: process.env.BOOTH_URL || (relCfg.storeLinks && relCfg.storeLinks.booth) || '',
  steam: process.env.STEAM_URL || (relCfg.storeLinks && relCfg.storeLinks.steam) || '',
  appStore: process.env.APP_STORE_URL || (relCfg.storeLinks && relCfg.storeLinks.appStore) || '',
  googlePlay: process.env.GOOGLE_PLAY_URL || (relCfg.storeLinks && relCfg.storeLinks.googlePlay) || '',
};

const RUNTIME_FILES = [
  'index.html',
  'manifest.webmanifest',
];

const RUNTIME_DIRS = [
  'css',
  'js',
  'assets/fonts',
  'assets/icons',
  'assets/pixel',
];

function copyRecursive(src, dest) {
  const stat = fs.statSync(src);
  if (stat.isDirectory()) {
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

function makeBuildConfigJs(edition) {
  const cfg = {
    version,
    edition,
    allowDebug: false,
    demoMaxStage,
    storeLinks,
  };
  return `(function (root) {
  'use strict';
  root.CHRONO_BUILD = Object.freeze(${JSON.stringify(cfg, null, 2)});
})(typeof globalThis !== 'undefined' ? globalThis : window);
`;
}

function makePlayerReadme(edition) {
  const isDemo = edition === 'demo';
  return `============================================================
CHRONO STREAK ${isDemo ? `無料体験版 (〜STAGE ${demoMaxStage})` : `製品版 (v${version})`}
懐中時計ビタ止め × 4択カードビルド × パチンコ射的ローグライク
============================================================

【遊び方 / How to Play】
・itch.io / Webサーバー版：ブラウザ上でそのままプレイできます。
・ローカルフォルダで開く場合：
  ブラウザのセキュリティ仕様（CORS）により、ローカルWebサーバー経由で開くと全機能が安定動作します。
  （例：Pythonがある場合はこのフォルダで \`python3 -m http.server 8080\` → http://localhost:8080 を開く）
・セーブデータの引き継ぎ・バックアップ：
  画面右上の「統計」ボタン →「💾 データ引継」から引き継ぎコードを発行・読込できます。
  無料体験版で集めたカード・PT・リューズキャップはそのまま製品版へ引き継げます！

【フォントライセンス表記 / Font Licenses】
・DotGothic16 (assets/fonts/OFL-DotGothic16.txt) — SIL Open Font License 1.1
・Press Start 2P (assets/fonts/OFL-PressStart2P.txt) — SIL Open Font License 1.1
`;
}

function buildEdition(edition, outDir) {
  fs.rmSync(outDir, { recursive: true, force: true });
  fs.mkdirSync(outDir, { recursive: true });

  for (const f of RUNTIME_FILES) {
    copyRecursive(path.join(ROOT, f), path.join(outDir, f));
  }
  for (const d of RUNTIME_DIRS) {
    copyRecursive(path.join(ROOT, d), path.join(outDir, d));
  }

  // Overwrite build_config.js with locked commercial/demo config (allowDebug: false!)
  fs.writeFileSync(path.join(outDir, 'js', 'build_config.js'), makeBuildConfigJs(edition), 'utf8');

  if (edition === 'demo') {
    const htmlPath = path.join(outDir, 'index.html');
    const html = fs
      .readFileSync(htmlPath, 'utf8')
      .replace(
        '<title>CHRONO STREAK — ドット絵ストップウォッチ ローグライク</title>',
        '<title>CHRONO STREAK（無料体験版）— ドット絵ストップウォッチ ローグライク</title>'
      );
    fs.writeFileSync(htmlPath, html, 'utf8');
  }

  fs.writeFileSync(path.join(outDir, 'README_FIRST.txt'), makePlayerReadme(edition), 'utf8');
}

function zipDirectory(srcDir, zipPath) {
  fs.rmSync(zipPath, { force: true });
  execFileSync('zip', ['-rq', zipPath, '.'], { cwd: srcDir });
}

fs.rmSync(DIST, { recursive: true, force: true });
fs.mkdirSync(DIST, { recursive: true });

const fullDir = path.join(DIST, 'full');
const demoDir = path.join(DIST, 'demo');
const storeDir = path.join(DIST, 'store-assets');

buildEdition('full', fullDir);
buildEdition('demo', demoDir);

const fullZip = path.join(DIST, `chrono-streak-v${version}-full.zip`);
const demoZip = path.join(DIST, `chrono-streak-v${version}-demo.zip`);
zipDirectory(fullDir, fullZip);
zipDirectory(demoDir, demoZip);

fs.mkdirSync(storeDir, { recursive: true });
copyRecursive(path.join(ROOT, 'assets/store/cover-630x500.png'), path.join(storeDir, 'cover-630x500.png'));
copyRecursive(path.join(ROOT, 'assets/store/screenshots'), path.join(storeDir, 'screenshots'));
copyRecursive(path.join(ROOT, 'assets/icons/icon-1024.png'), path.join(storeDir, 'icon-1024.png'));
copyRecursive(path.join(ROOT, 'assets/icons/icon-512.png'), path.join(storeDir, 'icon-512.png'));

const sizeMB = (p) => `${(fs.statSync(p).size / (1024 * 1024)).toFixed(2)} MB`;
console.log(`✅ Built CHRONO STREAK v${version} release packages:`);
console.log(`   • Full Commercial Package : ${fullZip} (${sizeMB(fullZip)})`);
console.log(`   • Free Trial Demo Package : ${demoZip} (${sizeMB(demoZip)})`);
console.log(`   • Store Cover & App Icons : ${storeDir}`);
