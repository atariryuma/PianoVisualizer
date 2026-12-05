# iOS ビルドと実機への入れ方

iOS アプリは `packages/web` を `--mode mobile`（Service
Worker なし・リモートログなし）でビルドしたものを、Capacitor で包んだものです。アプリ専用のコードは
`packages/mobile` にありません。

## 最初の 1 回

1. `nvm use && corepack enable && pnpm install`
2. CocoaPods が無ければ `brew install cocoapods`
3. Xcode に Apple ID を入れる（Settings →
   Accounts）。無料の個人チームで実機に入れられます。

## 毎回

```bash
pnpm deploy:ios                  # ビルド → 署名 → インストール → 起動
pnpm deploy:ios --device <udid>  # 端末が複数つながっているとき
pnpm deploy:ios --sim            # シミュレータ（MIDI は使えない。画面の確認用）
pnpm cap:open:ios                # Xcode を開くだけ
```

必ずリポジトリのルートから実行します。`pnpm verify` が作るのは
`packages/web/dist` で、実機に入るのは `packages/mobile/dist`
です。main にマージしただけでは iPad は変わりません。

## つまずきやすいところ

| 出る文面                                               | 本当の原因                                                          | 対処                                                                                 |
| ------------------------------------------------------ | ------------------------------------------------------------------- | ------------------------------------------------------------------------------------ |
| `No profiles for 'com.pianovisualizer.app' were found` | 無料チームのプロファイルは 7 日で切れる（期限切れとは表示されない） | `pnpm deploy:ios` が作り直す。`cap run ios` は作り直さない                           |
| `The developer disk image could not be mounted`        | iPad がロックされている                                             | ロックを外し、画面を点けたままにする                                                 |
| `profile has not been explicitly trusted`              | iPad 側で開発元を信頼していない                                     | 設定 → 一般 → VPN とデバイス管理                                                     |
| iOS 27 で起動直後に落ちる                              | UIScene のライフサイクルが無い                                      | `SceneDelegate.swift` と `Info.plist` で対応済み（`native-scene-lifecycle.test.ts`） |
| `capacitor-piano-midi` が解決できない                  | プラグインの `dist/` は Git に無い                                  | ルートからビルドする（turbo が先にビルドする）                                       |

## 実機で確かめてあること

- マイク：`getUserMedia` が動き、演奏に反応する。
- Bluetooth MIDI（Roland GO:PIANO88）：アプリの ⚙ → Bluetooth ボタン →
  OS 標準のペアリング画面でつなぐ。**iOS の「設定 →
  Bluetooth」からはペアリングしない。**
- ネイティブの MIDI は `packages/web/src/midi/native-midi-polyfill.ts` が
  `navigator.requestMIDIAccess`
  として見せるので、シェルはブラウザと同じ経路で動く。
- 「ネットワーク Session
  1」（RTP-MIDI の仮想ポート）はネイティブ側で除外している。
- Google ドライブの同期：サインインと通信はネイティブ側（`GoogleDriveBridge.swift`）で行い、トークンは WebView に入らない。設定は
  [GOOGLE-SYNC.md](GOOGLE-SYNC.md)。

まだ確かめていないこと：USB-MIDI（ケーブルが無い）、Android 一式。

## ストアに出すとき

有料の Apple Developer Program が要るのは TestFlight と App
Store に出すときだけです。手順は [COMPLIANCE.md](COMPLIANCE.md) と
[SUBMISSION.md](SUBMISSION.md)。
