# 021 修正結果の反映

- 差出人: lead / 宛先: requirements、designer / 日付: 2026-12-31

`docs/dev/handoffs/018` を踏まえて反映する。まとめ役は型検査、ビルド、`npm test`（191/192。残る 1 件は AC-3-03 の古い基準）、`npm run test:e2e`（32/32）を確かめた。

- requirements: `docs/acceptance.md` の AC-2-09 の期限を「操作の開始から 5 秒以内。それまでの逆振れが 0.5 度以内なら 10 秒以内」に改める。機体の傾きは、操作の直後から操作した側であることを条件に加える。実測の後に緩めた基準であることと理由を、報告に書く。報告は `022-requirements-to-lead-fix1.md`。
- designer: 018 の「設計から変えた点」と B-1 の対処を `docs/design.md` に反映し、AC-4-22 を対応表に加える。「中断」の確認画面は入れない。実装担当が並行して段階 4〜5 を作っているため、20 章以降の未実装の設計は変えない。報告は `023-designer-to-lead-fix1.md`。

どちらも `src/` と `tests/` には触れない。
