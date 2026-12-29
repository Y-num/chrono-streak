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

> どちらのコマンドも `dist/` を空にしてから作り直します。`npm run build` だけを実行すると Windows / Mac 版のZIPは消えるので、販売用には必ず `npm run build:desktop` を使ってください。

生成されるファイル（すべて `dist/` 配下・Git管理外）：
- **`dist/chrono-streak-v1.0.0-win64.zip`（Windows 10/11 64bit 製品版）**
  - 解凍して `CHRONO STREAK.exe` をダブルクリックするだけですぐ遊べるスタンドアロン版（カスタム懐中時計アイコン＆ASAR保護パッケージ済み）
- **`dist/chrono-streak-v1.0.0-mac-arm64.zip`（Mac Apple Silicon M1〜M4 製品版）**
  - `CHRONO STREAK.app` スタンドアロンアプリ版（Retinaアイコン＆ad-hoc署名済み）
- **`dist/chrono-streak-v1.0.0-mac-x64.zip`（Mac Intel 製品版）**
  - Intel Mac向け `CHRONO STREAK.app` スタンドアロンアプリ版
- **`dist/chrono-streak-v1.0.0-full.zip`（Web / モバイルラップ用 製品版）**
  - 全10ステージ ＋ 裏ステージ ＋ 全52種カード ＋ 5種ジェム ＋ 三大機構 ＋ 360°ボム射的 ＋ カード複製会社
  - デバッグモード完全無効化済み・フォント完全オフライン同梱済み
- **`dist/chrono-streak-v1.0.0-demo.zip`（ブラウザ公開用 無料体験版）**
  - 表 STAGE 5（精密の試練）クリアまでプレイ可能 ＋ 射的場 ＋ 装備編成
  - クリア画面に「製品版のご案内」リンク＆**ワンタップ引き継ぎコード発行ボタン**を自動表示
  - デバッグモード完全無効化済み
- **`dist/store-assets/`（ストア画像一式）**
  - `cover-630x500.png`：itch.io / BOOTH カバー画像（630×500px）
  - `icon-1024.png` / `icon-512.png`：App Store / Google Play / Steam / アプリアイコン
  - `screenshots/pc-*.png`（1920×1080）・`screenshots/phone-*.png`（1242×2208）：各7枚

---

## 2. 最重要：販売前に「無料で遊べる製品版」を閉じる

2026-12-29 時点で、次の2つが公開されたままの場合は必ず閉じてください。

- リポジトリ `github.com/Y-num/chrono-streak`（Public）
- 製品版そのものが遊べるページ `https://y-num.github.io/chrono-streak/`（GitHub Pages）

販売開始前に、GitHub の **Settings → Danger Zone → Change repository visibility** で **Private** に変更し、上のページが開けなくなったことを確認してください（開ける場合は **Settings → Pages → Unpublish site**）。体験版は itch.io に置くので、GitHub Pages は不要です。

---

## 3. 各ストアへの出品手順

おすすめの順番は **itch.io で体験版を公開 → BOOTH で製品版を販売 → 反応を見て Steam** です。

### A. itch.io（無料体験版をブラウザで公開）
itch.io はブラウザで遊ぶ版そのものを有料にできないという情報があるため、**体験版と製品版でページを分けます**。製品版の `full.zip` を「ブラウザで遊べる」設定にしないでください。

1. 体験版ページ：https://itch.io/game/new
   - **Kind of project**: `HTML` ／ **Pricing**: `No payments`
   - **Uploads**: `dist/chrono-streak-v1.0.0-demo.zip` → **This file will be played in the browser** にチェック
   - **Embed**: `480` × `840`、Mobile friendly と Fullscreen button にチェック
2. 製品版ページ（itch.io でも売る場合）
   - **Kind of project**: `Downloadable` ／ **Pricing**: `Paid`（`$3.99` 目安）
   - **Uploads**: `win64.zip`・`mac-arm64.zip`・`mac-x64.zip`
3. 画像は `dist/store-assets/cover-630x500.png` と `dist/store-assets/screenshots/pc-*.png`。

### B. BOOTH（国内向け・500円目安）
- 商品の種類は **ダウンロード商品**。ファイルは `win64.zip`・`mac-arm64.zip`・`mac-x64.zip`（約105〜119MB。容量上限は登録画面で確認）。
- 手数料は 5.6%＋45円（2025年10月改定）。300円なら約62円、500円なら約73円引かれます。
- 説明文の先頭に itch.io の体験版URLを貼る。

### 販売開始後
決まったURLを `release.config.json` の `storeLinks` に入れて `npm run build:desktop` をやり直し、体験版ZIPを差し替えると、体験版のクリア画面と「今日の一刻」の共有文に購入先リンクが載ります。

### 署名について
Windows版・Mac版とも開発者署名をしていないため、初回起動時に警告が出ます。商品説明に次の一文を入れてください。
> 初回起動時に警告が出た場合、Windowsは「詳細情報 → 実行」、Macは「システム設定 → プライバシーとセキュリティ → このまま開く」で起動できます。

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
針の見えない懐中時計を、頭の中で数えてピタリと止める。
連続で決めるほど得点は倍々に膨らみ、引いたカードが時計の動きも見え方も変えていく、ストップウォッチ・ローグライクです。

**■ 主な特徴**
- **ピタリ止めの真剣勝負**：1秒跳ね針・0.1秒刻み針・途中で消える紅の秒針・完全心眼（針なし）など、選ぶカードによって文字盤の見え方と戦略が激変！
- **全52種のTCGカード × 5色ビルド共鳴**：🟢初動・🔵中盤・🟣終盤・🟡技巧・🔴心眼の5属性と6枠のコスト制限で毎回異なるデッキを構築。保護スリーブや2倍ゴールドスリーブの駆け引きも搭載。
- **パチンコ射的場 ＆ 360°立体ボム射的**：稼いだポイントや余剰スコアを賭けてスリングショット射的！リューズを実際に換装できる「リューズキャップ」や新カードを狙い撃ち。
- **裏ステージ・5種ジェム・三大複雑機構**：表全10ステージ制覇で裏ステージが解禁。ミニッツリピーター、実時間・四季連動パーペチュアルカレンダー、トゥールビヨンなど本格機械式時計のロマンを凝縮。
- **秘密の「カード複製会社」＆偽造キメラ合成**：研究ツリーを進めて複製ライン・リサイクル炉・スリーブを自由配置し、自給自足の生産ラインや複数カードを混ぜ合わせる「偽造カード」も解禁。
- **幕間の「街の地図」と全78種の道中イベント**：ステージの合間に行き先を選択。札やキャップが手に入る出会いや、代償を払って第3話まで進めるとランの最後まで強力な見返りを得る連続イベントが展開。
- **3人のヒロインと複数の結末**：射的屋のナツメ、爆弾屋のロッカ、複製会社のシオン。幕間の会話や止め方の統計で関係とエンディングが分岐します。
- **今日の一刻**：全員共通の目標5つを1日1回だけ計測する日替わりチャレンジ。結果はコピーしてSNSで競えます。
- **体験版からのセーブ引き継ぎ対応**：無料体験版（STAGE 5まで）の進行データは「引き継ぎコード」で製品版へそのまま移行できます。

**■ 対応環境**
Windows 10/11（64bit）／ macOS（Apple Silicon・Intel）　日本語のみ　マウス・タッチ・キーボード対応　通信不要

### 【Steam等のAI生成コンテンツ開示欄 記載例】
Steamは2026年1月の改定で、プレイヤーが目にするもの（絵・音・文章・翻訳）が開示対象だと明確にしました。プログラムの補助に使ったツールは対象外です。**実際の制作方法に合わせて直してから**使ってください。
> ドット絵と、キャラクターの会話などゲーム内テキストの制作に生成AIを使用し、人の手で選定・調整しています。効果音はプログラムで合成しています。実行中に生成AIは使用しません。
