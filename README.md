# WannaV eラーニングシステム

VTuber育成スクール向けの動画ベースeラーニングポータルサイト

生徒ごとのX・YouTube週次データと環境変数は [SNS週次データ設定](docs/student-social-metrics.md) を参照。

動画・教材をRenderから配信しないための設定・既存動画の移行・ロールバックは [private Object Storage運用ガイド](docs/object-storage.md) を参照。

ユーザー進捗管理では学籍番号・生徒名の部分一致検索ができます。検索・クリアで先頭ページに戻り、検索中もページ切り替えに条件を保持します。対象生徒の条件と全体サマリーは変更しません。

生徒進捗・利用状況の「今月利用した生徒数」は、日本時間の当月初日から当日までのActive Dayに記録されたユニーク人数です。「ポータル利用人数」は最終ログイン記録がある人数、「ポータル移行率」はその人数÷アクティブ生徒数（小数1桁、対象0人なら0.0%）です。いずれも一覧と同じ対象（生徒権限、ステータスがアクティブまたはレッスン準備中、永久会員以外）を集計し、検索・ページ切り替えでは変わりません。既存の利用回数・延べActive Dayとは別指標です。

生徒進捗・利用状況では、[生徒ごとの最終利用端末と直近30日の端末別利用者数](docs/portal-kpi-payment.md#利用端末)も確認できます。

中央管理システムDBから生徒情報・予約状況を毎時取得する設定は [中央管理DB連携](docs/central-database.md) を参照。支払いは従来のスプレッドシート連携を維持します。

パスワード再設定用メールの登録・本人によるパスワード再設定と有効化手順は [メール登録の運用ガイド](docs/recovery-email.md) を参照。送信設定が完了するまで既定では無効です。

生徒用アカウント管理の一覧で、パスワード再設定用メールの「登録済み（受信確認済み）」「確認待ち」「未登録」を確認できます。管理者に限り、登録済み・確認待ちの保存された再設定用メールアドレスも表示します。管理者以外への一覧API応答にはこのアドレスを含めず、確認コードはどの一覧にも返しません。

## 🎯 プロジェクト概要

- **プロジェクト名**: WannaV eラーニング
- **目的**: VTuber育成スクール（WannaV）の生徒向けに動画教材を提供し、進捗管理を行う
- **主な機能**:
  - 動画レッスン視聴
  - レッスンごとの小テスト（3問）
  - 進捗管理・可視化
  - 3日間未進展の生徒へのDiscord通知
  - 管理者による全体管理

## 🚀 主要機能

### ✅ 完了済み機能

1. **認証システム**
   - JWT認証
   - 役割ベースのアクセス制御（管理者/クルー/生徒）

2. **レッスン管理**
   - 動画アップロード（最大500MB）
   - レッスンの順序制御
   - 順次解禁コースでは、管理者以外はそれ以前の全レッスンの完了（小テストがあれば合格）まで後続をロック。途中への追加・並べ替えでも既存の完了記録は保持

3. **進捗管理**
   - ユーザーごとの進捗追跡
   - 完了率の可視化
   - 生徒のアプリ利用回数を日次・月次・生徒別に集計
   - 小テスト全問正解で次へ進む

4. **管理者機能**
   - アカウント管理（追加/削除/権限編集）
   - コンテンツ管理（コース/レッスン/クイズ作成）
   - ユーザー進捗管理

5. **自動通知システム**
   - 3日間進展がない生徒へのDiscord Webhook通知
   - レッスン完了時のお祝いメッセージ（損失回避バイアス活用）

### 📋 画面構成

- **ログインページ** (`/`)
- **ダッシュボード** (`/dashboard`) - ユーザー情報と進捗表示
  - 管理者が期間と任意のURLを設定できる[重要メッセージ](docs/important-message.md)を表示
  - キャラクター未選択の生徒は、具体的なレッスン開始日（未設定時はNotionの開始月）が2026年10月以降、または開始日未設定の場合に選択可能。2026年9月以前は選択ボタンを表示しない。既存の選択結果は表示する。
- **レッスン視聴画面** (`/lesson/:id`) - 動画視聴とクイズ
- **ツール一覧** (`/tools`) - 6つの個人のChatGPT向けプロンプトと、プロジェクト設定の画像付きガイド。WannaVの旧ツールは[移行期間中](docs/tool-pricing.md#旧ツールの移行終了)に利用できます。
- **アカウント管理** (`/admin/accounts`) - 管理者のみ
- **コンテンツ管理** (`/admin/contents`) - 管理者のみ
- **ユーザー進捗管理** (`/admin/users`) - 管理者/クルー

## 🛠 技術スタック

- **Backend**: Node.js + Express
- **Database**: PostgreSQL (Render提供)
- **認証**: JWT + bcrypt
- **動画**: Multer（ファイルアップロード）
- **通知**: Discord Webhook
- **スケジューラ**: node-cron
- **フロントエンド**: HTML/CSS/JavaScript (VTuberカラーデザイン)

## 📊 データ構造

Portal Visit・学習KPI・支払い同期の定義と段階導入手順は
[運用ガイド](docs/portal-kpi-payment.md) を参照してください。

### データベーステーブル

1. **users** - ユーザー情報
2. **courses** - コース情報
3. **lessons** - レッスン（動画）情報
4. **quiz_questions** - クイズ問題
5. **user_progress** - ユーザー進捗
6. **app_usage_daily** - 生徒の日別アプリ利用回数
7. **notifications** - 通知ログ

## 🎨 デザイン

- **カラースキーム**: VTuberをイメージしたピンク/パープル/ブルー
- **視認性**: 高コントラスト、大きなボタン（最小48px高さ）
- **クリッカビリティ**: タッチフレンドリーなUI
- **アニメーション**: グラデーション、ホバーエフェクト

## 📦 インストールと起動

### 1. 依存パッケージのインストール

```bash
npm install
```

### 2. 環境変数の設定

`.env`ファイルを作成し、以下を設定：

```env
PORT=3000
DATABASE_URL=postgresql://user:password@host:5432/database
JWT_SECRET=your-secret-key
DISCORD_WEBHOOK_URL=https://discord.com/api/webhooks/your-webhook
ADMIN_EMAIL=admin@wannav.com
ADMIN_PASSWORD=admin123
```

### 3. サーバー起動

```bash
npm start
```

サーバーは`http://localhost:3000`で起動します。

## 🚢 Renderへのデプロイ

### 1. GitHubにプッシュ

```bash
git add .
git commit -m "Initial commit"
git remote add origin https://github.com/username/wannav-elearning.git
git push -u origin main
```

### 2. Renderでデプロイ

1. [Render](https://render.com/)にログイン
2. **New +** → **Web Service**を選択
3. GitHubリポジトリを接続
4. 以下の設定:
   - **Build Command**: `npm install`
   - **Start Command**: `npm start`
   - **Environment Variables**: `.env`の内容を設定

### 3. PostgreSQLデータベース作成

1. Renderで **New +** → **PostgreSQL**を選択
2. データベース作成後、`DATABASE_URL`をコピー
3. Web ServiceのEnvironment Variablesに`DATABASE_URL`を追加

## 🔐 デフォルトアカウント

初回起動時に以下の管理者アカウントが自動作成されます：

- **メール**: `admin@wannav.com`
- **パスワード**: `admin123`

**本番環境では必ずパスワードを変更してください！**

## 📱 使い方

### 生徒向け

1. ログイン
2. ダッシュボードでレッスン一覧を確認
3. レッスン開始（順番にロック解除）
4. 動画視聴後、クイズに全問正解で次へ進む
5. 進捗率を確認

### 管理者向け

1. ログイン
2. **アカウント管理**: 生徒/クルーのアカウント作成・編集
3. **コンテンツ管理**: コース/レッスン作成、動画アップロード、クイズ作成
4. **ユーザー進捗管理**: 全生徒の進捗をリアルタイム確認

## 🔔 自動通知システム

- **実行時間**: 毎日10:00 AM（日本時間の場合は調整が必要）
- **条件**: 3日間レッスン進展がない生徒
- **通知先**: Discord Webhook
- **メッセージ**: 損失回避バイアスを活用した励ましメッセージ

## 🌐 URL情報

- **本番環境**: (Renderデプロイ後に更新)
- **GitHub**: https://github.com/kyo10310415/WannaV_EP

## 📋 今後の開発推奨事項

1. パスワードリセット機能
2. メール通知の追加（Discord併用）
3. レッスン動画のストリーミング最適化
4. モバイルアプリ化
5. 学習分析ダッシュボード
6. コメント・質問機能
7. 証明書発行機能

## 🤝 サポート

問題が発生した場合は、GitHubのIssuesでご報告ください。

## 📝 ライセンス

ISC

---

**開発者**: AI Developer
**作成日**: 2026-03-18
**ステータス**: ✅ 完成 - Renderデプロイ準備完了

## 2026-10 security verification

HTTP JSON/form parsers reject compressed request bodies (`Content-Encoding`) with 415; uncompressed request contracts remain unchanged. This prevents the vulnerable decompression path in CVE-2026-111181 without changing body limits. Clients must send uncompressed JSON/form bodies. Multer is locked to the patched 2.5.x line; existing disk upload authentication and content filters remain in place. Run `node --test test/compressed-body-security.test.js` without starting the production server or migrations. Real DB/provider and deployed upload checks remain separate.

Multipart array field indices above 100 are rejected. Existing scalar form fields and file-size limits are retained.
