# 開発環境に加えた変更

エージェントが、リポジトリの外（PC のシステム）に加えた変更と、元に戻す手順を記録します。

## 画面の自動テスト用のライブラリ（2026-12-31、Ubuntu 24.04 / WSL）

ユーザーの許可（[questions.md](questions.md) の Q11）を受けて導入した。導入前後のパッケージ一覧を比べ、増えたのは次の 4 つだけだった。既存のパッケージは更新していない。

| パッケージ | 版 | 備考 |
|---|---|---|
| `libasound2t64` | 1.2.11-1ubuntu0.6 | |
| `libasound2-data` | 1.2.11-1ubuntu0.6 | `libasound2t64` の依存 |
| `libnspr4` | 2:4.35-1.1build1 | |
| `libnss3` | 2:3.98-1ubuntu0.3 | |

導入:

```bash
sudo apt-get install --no-install-recommends libasound2t64 libnspr4 libnss3
```

削除:

```bash
# 先に試算し、消えるのが上の 4 つだけであることを確かめる
apt-get purge -s libasound2t64 libasound2-data libnspr4 libnss3
sudo apt-get purge libasound2t64 libasound2-data libnspr4 libnss3
```

- 導入直後の試算では、削除されるのはこの 4 つだけだった。その後に入れたほかのソフトがこれらを使う場合は、一緒に削除の対象になる。
- 削除すると `npm run test:e2e` が動かなくなる。ゲーム、単体テスト、ビルドには影響しない。
