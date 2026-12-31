# 開発の進め方（エージェント連携の取り決め）

birdman を、まとめ役と 4 つの担当エージェントで開発するための取り決めです。エージェントの定義は `.claude/agents/` にあります。

## 体制

| エージェント | 役割 | 主な成果物 |
|---|---|---|
| `birdman-lead` | まとめ役。割り振り、確認、ユーザーとの窓口、コミットと push | `docs/dev/`、`docs/reports/` |
| `birdman-requirements` | 要件定義 | `docs/requirements.md`、`docs/acceptance.md` |
| `birdman-designer` | 設計 | `docs/design.md` |
| `birdman-implementer` | 実装 | `src/`、`tests/unit/` |
| `birdman-tester` | テスト | `tests/acceptance/`、`tests/e2e/`、`docs/test-report.md` |

起動方法: `claude --agent birdman-lead`

## 情報の受け渡し

- 依頼と報告は `docs/dev/handoffs/` の文書で行う。口頭（エージェントの応答）は、書いた文書のパスと 5 行以内の要点だけにする。
- ファイル名は `<3桁の連番>-<差出人>-to-<宛先>-<主題>.md`。差出人と宛先は `lead`、`requirements`、`designer`、`implementer`、`tester` を使う。例: `001-lead-to-requirements-acceptance.md`
- 連番は、既存の最大値の次を使う。
- 送った文書は履歴として残し、後から書き換えない。訂正は新しい文書で行う。
- 他の担当の成果物は直接直さず、まとめ役へ報告する。

依頼には、目的、入力、範囲、完了条件を書く。報告には、次を書く。

- 結論
- 変更したファイル（既存の文書を変えた場合は、箇所と理由）
- 確認した方法と結果
- 設計や要件からの変更点
- 残った課題と、次の担当への申し送り

## 質問

- 担当は、ユーザーに直接質問しない。`docs/dev/questions.md` の末尾に起票し、まとめ役に知らせる。
- 起票には、質問、選択肢と影響、推奨案を書く。推奨案で仮に進められる場合は、仮置きして作業を続け、その旨を書く。
- 回答はまとめ役が同じ項目に書く。

## 優先順位

ユーザーの指示、`docs/requirements.md`、`docs/acceptance.md`、`docs/design.md`、コードの順とする。

## 許可されている依存パッケージ

- 実行時: `three`
- 開発時: `typescript`、`vite`、`vitest`、`@playwright/test`、`@types/three`、`@types/node`

これ以外が必要なときは、質問として起票する。一時的なスクリプトでも、`npx` などで一覧にないパッケージを取得しない（使う場合は `npx --no-install` とする）。
