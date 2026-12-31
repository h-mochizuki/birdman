# 009 折り返しの通過条件の反映

- 差出人: lead / 宛先: requirements、その後 designer / 日付: 2026-12-31

## 目的

`docs/dev/questions.md` の Q8 の回答を、要件、受け入れ基準、設計に反映する。

## 範囲

- requirements: `docs/requirements.md` 7.2 と `docs/acceptance.md`（AC-7-01、AC-7-02、必要なら基準の追加、対応表）。範囲内の通過、範囲外、通り直しを判定できるようにする。報告は `010-requirements-to-lead-turn.md`。
- designer（requirements の完了後）: `docs/design.md` の 14 章、17 章（目印の範囲が飛行中に見て分かる表示）、18 章（リプレイに保存する値）、調整値、21 章の対応表。線を越える位置は、前後の刻みの間を補間して判定する。報告は `011-designer-to-lead-turn.md`。

`src/` では実装担当が作業中のため、触らない。
