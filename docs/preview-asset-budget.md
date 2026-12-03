# 隔離プレビュー素材の軽量化（2026-11-18）

## 対象と結果

画像は既存の生成済み素材を再利用してWebP化し、元PNGを保持した。日本語フォントは全文字を保持したWOFF2に変換し、元TTFとOFL表記を保持した。アプリの依存関係・package.jsonは変更していない。

| 素材 | 変更前 bytes | 変更後 bytes | 出力サイズ |
| --- | ---: | ---: | --- |
| background.png → background.webp | 2,154,716 | 194,896 | 941×1672（元解像度維持） |
| navigator.png → navigator.webp | 2,016,825 | 218,076 | 838×1200 |
| menu-atlas.png → menu-atlas.webp | 2,817,857 | 413,026 | 900×888（3×3配置維持） |
| quest-frame.png → quest-frame.webp | 1,563,784 | 109,324 | 1200×400 |
| quest-title.png → quest-title.webp | 2,240,534 | 128,688 | 750×300 |
| special-banner.png → special-banner.webp | 1,926,169 | 152,696 | 1100×367 |
| regular.ttf → regular.woff2 | 3,389,564 | 1,016,728 | 全8201コードポイント維持 |
| bold.ttf → bold.woff2 | 3,542,384 | 1,109,532 | 全8201コードポイント維持 |
| **合計** | **19,651,833** | **3,342,966** | **83.0%削減** |

これは上記8素材の合計であり、ブラウザの初回画面で8点すべてが読み込まれるという意味ではない。HTML/JS/CSS、認証、教材、別のツール用サムネイル等はこの合計に含まない。体感速度・LCP・初回ページ全体の転送量は別途測定する必要がある。

## 検証

- 隔離プレビュー `http://127.0.0.1:3106` から変更前後の16リソースをHTTP取得し、200・実応答body bytesと表のファイルサイズの一致を確認。gzip等の通信ヘッダーやTLS分は含まない。
- WebPの5つの透過画像について、変換用に縮小したRGBA画像と復号後のαチャンネルの最大誤差は0。透過背景を保持した。
- menu-atlas.webpを実際に画像表示し、9種の日本語ラベルとアイコンの配置を確認。元より小さい出力のため、実際の各画面サイズでの可読性確認は必要。
- WOFF2を再読込し、両ウェイトのcmap（8201コードポイント）が元TTFと完全一致することを確認。代表的な日本語・数字・句読点の字形アウトラインも元と一致。
- フォントは `M PLUS Rounded 1c` の400/700ウェイト。`public/fonts/mplus-rounded/OFL.txt` は変更せず維持。文字のサブセット削除は行っていないため、動的な生徒名や教材名を狭い固定文字集合で欠落させない。
- 元素材を削除・上書きせず、新しい拡張子の兄弟ファイルとして保存した。

## 参照変更

- `public/images/student-studio/` 内の既存 `.png` 参照を対応する `.webp` へ変更する。他の画像ディレクトリは一括変更しない。
- `regular.ttf` / `bold.ttf` は `.woff2` とし、`@font-face` の `format('truetype')` は `format('woff2')` に変更する。
- 素材読み込み前でも主導線のテキストとリンクが利用できるフォールバックを維持する。
- 下部のバナーや非表示の相棒等は必要に応じて遅延読み込みする。単にdisplay:noneで隠したimgは、ブラウザが取得する場合があるため注意する。

## 変換方法

ローカルの既存Python/PillowでWebP変換。画像はLANCZOS縮小、WebP quality=82（背景）/86（ナビ）/90（その他）、method=6、alpha_quality=100。作業用fontTools/Brotliはリポジトリ外の `../../tool-test-runtime/python-assets` にのみインストールし、TTFontのflavor='woff2'で変換した。アプリ起動時にこの作業用ツールは不要。

詳細なサイズ・画質比較の測定値はリポジトリ外 `../../tool-browser-results/preview-assets-compression.json` に保存している。PSNRはリサイズ後の原画像と比較したもので、ブラウザの可読性や体感速度の合格基準ではない。
