# birdman

鳥人間コンテストを題材にした、飛行機を設計して飛ばすゲーム。

- [要件定義書](docs/requirements.md)
- [設計書](docs/design.md)
- [受け入れ基準](docs/acceptance.md)
- [開発の進め方（エージェント連携）](docs/dev/README.md)

現在は開発段階 0〜7 を順に実装しています。

## 動かし方

```bash
npm install
npm run dev        # 開発用サーバー
npm test           # 単体テスト
npm run build      # 公開用ファイルを dist/ に作る
npm run test:e2e   # 画面の自動テスト（先に build が必要）
```
