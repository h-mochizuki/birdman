# birdman

鳥人間コンテストを題材にした、飛行機を設計して飛ばすゲーム。

**遊ぶ**: <https://h-mochizuki.github.io/birdman/>

- [要件定義書](docs/requirements.md)
- [設計書](docs/design.md)
- [受け入れ基準](docs/acceptance.md)
- [作業のまとめ](docs/reports/summary.md)
- [開発の進め方（エージェント連携）](docs/dev/README.md)

開発段階 0〜10 を実装済みです。実機のスマホと低スペック PC での動作と、音の聞こえ方は、まだ確かめていません。

## 動かし方

```bash
npm install
npm run dev        # 開発用サーバー
npm test           # 単体テスト
npm run build      # 公開用ファイルを dist/ に作る
npm run test:e2e   # 画面の自動テスト（先に build が必要）
```

## 公開

`main` に push すると、型検査、`npm test`、ビルドの後に、GitHub Pages へ自動で公開します（[pages.yml](.github/workflows/pages.yml)）。画面の自動テストは含まないため、push の前に手元で実行します。
