# ゲーミフィケーション・テスト版の引き継ぎ

更新日：2026-12-03。再開する人は、この文書を最初に読んでください。

## 対象と禁止事項

- リポジトリ： https://github.com/kyo10310415/WannaV_EP
- 再開ブランチ：`feat/student-app-preview`（mainではありません）。
- 本番へのマージ・デプロイ・Render設定変更は禁止。ブランチをRenderのデプロイ元へ指定しないこと。PRも今回作成していません。
- 生徒向け表示の改修です。採点・学習完了・解禁・権限・契約特典キャラクターの予約/確定判定は維持します。
- 本番DB・認証情報・ストレージ・外部連携を流用しないでください。`npm start`ではなく隔離ハーネスを使います。
- 本番mainには後日のメール登録/再設定や利用人数の更新があります。このブランチの基盤は`7e48039`です。本番最新と同一ではなく、今回mainの取り込みはしていません。統合が必要なら別途差分を調査し、テストしてください。

## 含まれる作業

明るい配信スタジオを背景にしたソシャゲ風の生徒ホームと各画面、画像メニュー、ナビゲーター、レスポンシブ調整を含みます。最新の追加は以下です。

- 新規テスト生徒への2段階案内（再開・スキップ・見直し）。既存生徒には強制しません。
- 閲覧可能で未完了の教材への主導線。途中教材を優先し、ロック/教材なし/全完了にも対応。
- サーバー完了確認後の100XP・称号・レベルアップ・次教材への導線。再受験や二重操作で重複獲得しません。
- 獲得実績はテスト専用JSONへ保存し、教材削除で減らさない設計。学習判定には使いません。
- 初回体験イベントのローカル計測。翌日再訪は既存Active Dayから算出。外部分析サービスは未接続。
- WebP/WOFF2への軽量化。元のPNG/TTFとフォントライセンスも保持。

相棒は仮素材1種類です。契約特典キャラクターとは別物。ガチャ・通貨・相棒選択は未実装です。AIツールはダミー応答で、本物のAPIを呼びません。

## 別ワークスペースで開く

既存の別作業に未コミット変更がある場合は、そのチェックアウトを切り替えず、新しいworktreeを作ってください。

```sh
git fetch origin
git worktree add ../WannaV_EP_app_preview origin/feat/student-app-preview
cd ../WannaV_EP_app_preview
git switch -c continue/student-app-preview
```

未作成のローカルブランチなら`git switch --track origin/feat/student-app-preview`でも構いません。上記worktreeの新ブランチは元ブランチを上書きせず続きを作るための例です。

## 起動準備

必要：Node.js 22.23.5以上・23未満、npm、Git、ffmpeg（libx264を利用可能でPATHに登録）。ブラウザテスト用の追加ツールは必須ではありません。

1. リポジトリで`npm ci`を実行（本番の環境変数・.envは置かない）。
2. リポジトリ外の任意の作業用フォルダにPGliteをインストール：

```sh
npm install --prefix /absolute/path/preview-runtime --no-save --package-lock=false @electric-sql/pglite@0.5.16
```

3. 以下のどちらかで起動。パスは移動先の実際の絶対パスに置き換えます。

PowerShell：

```powershell
$env:PGLITE_PREVIEW_MODULE='/absolute/path/preview-runtime/node_modules/@electric-sql/pglite'
node scripts/preview/start.js --mode candidate --port 3106
```

macOS/Linux：

```sh
PGLITE_PREVIEW_MODULE=/absolute/path/preview-runtime/node_modules/@electric-sql/pglite node scripts/preview/start.js --mode candidate --port 3106
```

CI環境では安全ガードにより起動を拒否します。CIの自動ジョブでは実行せず、開発用の対話ターミナルを使用してください（`CI`/`RENDER`や`NODE_ENV=production`が設定されている場合も拒否します）。安全ガードを削除しないでください。

`LOCAL_PREVIEW_READY`を確認し、 http://127.0.0.1:3106/ を開きます。DBはメモリ内、外部HTTP・同期・通知は停止し、設定は隔離ハーネスが生成します。

**保存先に注意：** 現在のハーネスは`repo/scripts/preview`から4階層上の`wannav-local-preview`を専用領域にします。元の構成は`<作業ルート>/work/<repo>`なので`<作業ルート>/wannav-local-preview`です。浅い場所へcloneすると保存先がルート直下になる場合があります。書き込み可能な専用作業ルートの下に`work/<repo>`を置く構成を推奨。起動ログに出るCredentials fileの場所を確認してください。共有フォルダや他人が読める場所を選ばないでください。

Windowsでは専用フォルダにACL、その他では0700を設定します。アカウントのランダムパスワードはその中の`accounts.private.json`に生成されます。画面には表示せず、Gitへ追加しないでください。

## 引き継がれないローカル情報

旧PCの実行中プロセス、共有トンネルURL・共有パスワード、テスト用アカウントのパスワード、保存済みXP/案内/イベント、スクリーンショット・実行ログ、node_modulesは含みません。移動先ではダミー状態を新規生成します。実在生徒のデータはありません。

旧共有URLは旧PC依存のため移動先で利用しないでください。他端末からの共有が必要なら、新環境の公開先・パスワード等のアクセス制限を確認して別途用意してください。認証なしでプレビューをインターネット公開しないこと。

## 確認順と初期化

- `demo_start`：初回案内→8秒ダミー動画→小テスト不合格→再挑戦で合格→XP/称号→次教材→実績。
- `demo_middle`：強制案内なしで続きから。`demo_complete`：全完了、既存実績は静かに取り込み。
- `demo_failed`/`demo_ready`：失敗・完了直前。`demo_old`：契約特典キャラクターの対象外。
- `preview_admin`/`preview_crew`/`preview_sales`：従来の各権限画面を確認。
- 320×640、390×844、768×1024、1440×900で文字・主導線・固定ナビの重なりを確認。

学習DBは再起動で初期化され、追加実績・案内はJSONに残ります。両方をリセットする場合だけ、停止後に次で起動します（既知のテスト用JSONのみ初期化）。

```sh
node scripts/preview/start.js --mode candidate --port 3106 --reset-journey
```

教材なし：`--scenario empty`、後続ロック：`--scenario locked`（`demo_locked`で確認）。これらの実績JSONは通常シナリオと分離されます。集計確認は`node scripts/preview/report-journey.js`。

## 回帰テスト

`PGLITE_TEST_MODULE`も上記PGliteの絶対パスへ設定し、`DATABASE_URL=postgresql://unused:unused@127.0.0.1:1/unused`、`JWT_SECRET=isolated-unit-test`をテスト用に設定します。本番値を使わないこと。

```sh
node --test --test-concurrency=1 test/preview-journey.test.js test/preview-journey.integration.test.js test/preview-safety.test.js test/student-app.test.js test/student-journey.test.js test/lesson-completion-rules.test.js test/character-selection.test.js test/app-usage.test.js test/media-playback.test.js test/game-session-storage.test.js test/tool-chat-routing.test.js
```

過去の実ブラウザ確認範囲・未確認範囲・通信量比較は下記資料を参照。自動テスト成功を実ブラウザ確認済みとは扱わないでください。新ワークスペースの起動/実端末確認は再実施が必要です。

## 関連資料・主なファイル

- `docs/preview-first-experience.md`：現在の初回体験、保存/冪等性、イベント、検証結果。
- `docs/student-journey-preview.md`：以前の設計経緯。現仕様はfirst-experienceを優先。
- `docs/preview-asset-budget.md`：素材サイズ・変換・ライセンス。
- `public/js/student-app.js`、`public/css/student-app.css`：ソシャゲ風画面の基盤。
- `public/js/student-journey.js`：既存進捗表示と追加フック。
- `public/js/preview-journey.js`、`public/css/preview-journey.css`：初回案内・実績・ミッションUI。
- `scripts/preview/start.js`、`fixtures.js`、`safety.js`、`tools.js`：隔離起動・ダミー教材/AI。
- `scripts/preview/journey.js`、`journey-store.js`：プレビュー専用API/実績。
- `scripts/preview/traffic.js`、`report-journey.js`：ローカル通信量比較/集計。

次の担当者はまず起動と主要フローを再現し、ユーザーの次のUI指示を待ってください。今回の引き継ぎは本番反映の承認ではありません。

引き継ぎ保存時の再検証（2026-12-03）：上記65テストすべて成功、スキップ0。秘密鍵・主要APIトークン形式の差分検査で検出0件。秘密情報・アカウント実パスワード・ローカル実績JSONはコミット対象外。今回ブラウザ再検証は行っていません。
