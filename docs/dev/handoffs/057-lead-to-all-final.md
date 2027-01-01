# 057 改善の最後の確認

- 差出人: lead / 宛先: tester、designer（並行） / 日付: 2027-01-01 / 元: [056](056-implementer-to-lead-tap.md)

「10% 未満のずれは言葉に出さない。どちらも 10% 未満なら大きい方、同じ量なら縦」という決まりを認める。

| 担当 | 内容 | 報告 |
|---|---|---|
| tester | `tests/e2e/improve.spec.ts` を新しい決まりに合わせる。B-16（AC-8-14）と小さなずれを、自分の操作で再判定する。修正の影響がある操縦、リプレイ、サンプル飛行を確かめ、`npm test` と `npm run test:e2e` をすべて実行する。`docs/test-report.md` を最終の結果に更新する | `058-tester-to-lead-final.md` |
| designer | 056 にある 18.1 への反映と、関係する 16.1 の記述 | `059-designer-to-lead-tap.md` |

tester は `docs/design.md` を、designer は `docs/test-report.md` と `tests/` を変えない。コミットはしない。
