# CHRONO STREAK — 販売・リリース手順ガイド

`npm run build` を1回実行するだけで、すぐにストアへアップロード可能な **「製品版パッケージ」** と **「無料体験版パッケージ」** が `dist/` に生成される構成になっています。

---

## 1. パッケージ生成コマンド

ストアURLが決まったら [release.config.json](./release.config.json) の `storeLinks` にURLを入力して以下を実行します（未入力のままでもビルド可能です）：

```bash
# Web版（製品版ZIP＋無料体験版ZIP）のみ再生成する場合
npm run build

# Windows(.exe)・Mac(.app)・Web版の全配布ZIPを一括生成する場合
npm run build:desktop
```

生成されるファイル（すべて `dist/` 配下・Git管理外）：
- **`dist/chrono-streak-v1.0.0-win64.zip`（Windows 10/11 64bit 製品版）**
  - 解凍して `CHRONO STREAK.exe` をダブルクリックするだけですぐ遊べるスタンドアロン版（カスタム懐中時計アイコン＆ASAR保護パッケージ済み）
- **`dist/chrono-streak-v1.0.0-mac-arm64.zip`（Mac Apple Silicon M1〜M4 製品版）**
  - `CHRONO STREAK.app` スタンドアロンアプリ版（Retinaアイコン＆ad-hoc署名済み）
- **`dist/chrono-streak-v1.0.0-mac-x64.zip`（Mac Intel 製品版）**
  - Intel Mac向け `CHRONO STREAK.app` スタンドアロンアプリ版
- **`dist/chrono-streak-v1.0.0-full.zip`（Web / モバイルラップ用 製品版）**
  - 全10ステージ ＋ 裏ステージ ＋ 全40種カード ＋ 5種ジェム ＋ 三大機構 ＋ 360°ボム射的 ＋ カード複製会社
  - デバッグモード完全無効化済み・フォント完全オフライン同梱済み
- **`dist/chrono-streak-v1.0.0-demo.zip`（ブラウザ公開用 無料体験版）**
  - 表 STAGE 5（精密の試練）クリアまでプレイ可能 ＋ 射的場 ＋ 装備編成
  - クリア画面に「製品版のご案内」リンク＆**ワンタップ引き継ぎコード発行ボタン**を自動表示
  - デバッグモード完全無効化済み
- **`dist/store-assets/`（ストア画像一式）**
  - `cover-630x500.png`：itch.io / BOOTH カバー画像（630×500px）
  - `icon-1024.png` / `icon-512.png`：App Store / Google Play / Steam / アプリアイコン

---

## 2. 最重要：GitHub リポジトリの非公開化と体験版公開

現在 `github.com/Y-num/chrono-streak` が Public のままだと、製品版が無料で遊べてソースも閲覧できてしまいます。販売開始前に以下を行ってください：

1. GitHub のリポジトリ設定 **Settings → Danger Zone → Change repository visibility** から **`Private`（非公開）** に変更する。
2. Web上で無料体験版を公開したい場合は、別途 `chrono-streak-demo` という空の Public リポジトリを作り、`dist/demo/` の中身だけを置いて GitHub Pages を有効化する（または itch.io のブラウザ埋め込み機能に `chrono-streak-v1.0.0-demo.zip` をそのままアップロードするだけでOKです）。

---

## 3. 各ストアへの出品手順

### A. itch.io（最速・無料体験版＋製品版の同時販売に最適）
1. https://itch.io/game/new で新規プロジェクトを作成
   - **Kind of project**: `HTML`
   - **Cover image**: `dist/store-assets/cover-630x500.png`
   - **Pricing**: `$3.99`（または `$2.99`〜`$4.99`）
2. **Uploads（ファイル2つ登録）**：
   - 1つ目：`dist/chrono-streak-v1.0.0-demo.zip` をアップロード → **`This file will be played in the browser`** と **`Mark this file as a demo (free)`** の両方にチェック！（誰でもブラウザ上で無料体験版を即プレイ可能になります）
   - 2つ目：`dist/chrono-streak-v1.0.0-full.zip`（または後述のWindows/Mac実行ファイル版）をアップロード → 購入者専用ダウンロードに設定
3. **Embed Options**：Viewport dimensions を **`480` × `840`**（Mobile friendly・Fullscreen button にチェック）に設定。

### B. BOOTH / DLsite（国内向け販売：300円〜500円推奨）
- サムネイルに `dist/store-assets/cover-630x500.png`（または `icon-1024.png`）を設定。
- 無料体験版URL（itch.io または GitHub Pages 体験版URL）を商品説明の先頭に貼る（「体験版のセーブデータは引き継ぎコードでそのまま製品版へ引き継げます！」と記載）。
- 販売ファイルとして **PCデスクトップ版（下記 D で作成）** または `dist/chrono-streak-v1.0.0-full.zip` を登録。

### C. iOS (App Store) / Android (Google Play) アプリ化（Capacitor設定済み）
[capacitor.config.json](./capacitor.config.json) を設定済みです。以下の手順でネイティブアプリプロジェクトが生成されます：

```bash
npm install @capacitor/core @capacitor/cli @capacitor/ios @capacitor/android
npm run build
npx cap add ios
npx cap add android
npx cap sync
```
- `npx cap open ios` で Xcode、`npx cap open android` で Android Studio が開き、そのまま実機ビルド＆ストア申請用アーカイブを作成できます（アイコンは `dist/store-assets/icon-1024.png` を使用）。

### D. Windows (.exe) / Mac (.app) / Steam デスクトップ版（一括ビルド対応済み）
[scripts/build-desktop.mjs](./scripts/build-desktop.mjs) と [desktop/main.cjs](./desktop/main.cjs) により、以下の1コマンドで Windows 64bit (`.exe`)・Mac Apple Silicon (`.app`)・Mac Intel (`.app`) の全ZIPが `dist/` に生成されます：

```bash
npm run build:desktop
```

---

## 4. コピペで使えるストア紹介文テンプレート

### 【キャッチコピー】
> **文字盤の針と鼓動だけで「ビタ止め」せよ。**
> **16bit懐中時計ストップウォッチ × TCGカードビルド × パチンコ射的ローグライク『CHRONO STREAK』**

### 【ゲーム紹介文（BOOTH / itch.io / Steam / アプリストア共通）】
デジタル数字はいっさい存在しない、機械式アンティーク懐中時計。
秒針の動き・目盛り・カチカチと刻まれる脱進機の音だけを頼りに目標秒数を射抜く、緊張感と中毒性のストップウォッチ・ローグライクです。

**■ 主な特徴**
- **純アナログ文字盤の真剣勝負**：1秒跳ね針・0.1秒刻み針・途中で消える紅の秒針・完全心眼（針なし）など、選ぶカードによって文字盤の見え方と戦略が激変！
- **全40種のTCGカード × 5色ビルド共鳴**：🟢初動・🔵中盤・🟣終盤・🟡技巧・🔴心眼の5属性と6枠のコスト制限で毎回異なるデッキを構築。保護スリーブや2倍ゴールドスリーブの駆け引きも搭載。
- **パチンコ射的場 ＆ 360°立体ボム射的**：稼いだポイントや余剰スコアを賭けてスリングショット射的！リューズを実際に換装できる「リューズキャップ」や新カードを狙い撃ち。
- **裏ステージ・5種ジェム・三大複雑機構**：表全10ステージ制覇で裏ステージが解禁。ミニッツリピーター、実時間・四季連動パーペチュアルカレンダー、トゥールビヨンなど本格機械式時計のロマンを凝縮。
- **秘密の「カード複製会社」自動化工場**：研究ツリーを進めて複製ライン・リサイクル炉・スリーブを自由配置し、自給自足のカード生産ラインを構築可能。
- **体験版からのセーブ引き継ぎ対応**：無料体験版（STAGE 5まで）の進行データは「引き継ぎコード」で製品版へそのまま移行できます。

### 【Steam等のAI生成アセット開示欄（AI Disclosure）記載例】
> 一部のドット絵画像アセット制作補助に画像生成AIを使用し、ゲーム仕様に合わせたピクセル加工・調整を行っています。ゲームプログラム・UI・Web Audioによる効果音合成はすべて独自実装されており、実行時に外部AIサービスとの通信は一切行いません。
