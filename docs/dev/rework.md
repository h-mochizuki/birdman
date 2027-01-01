# 手戻りの記録

工程の差し戻しや、前の工程の成果物の修正を、まとめ役が記録します。

| 番号 | 検出した工程 | 戻した工程 | 内容と原因 | 対応 | 関連文書 |
|---|---|---|---|---|---|
| 1 | 確認（まとめ役） | 要件定義 | Q7 で、車輪とフロートを「重量と空気抵抗だけ」と仮置きしていたが、ユーザーの回答は「発進と着水にも効果を持たせる」だった | 要件定義書と受け入れ基準を修正する | [003](handoffs/003-lead-to-requirements-answers.md)、[004](handoffs/004-requirements-to-lead-answers.md)（完了） |
| 2 | 設計（ユーザーの指摘） | 要件定義、設計 | 折り返しの通過とみなす横の範囲が要件になく、設計で「問わない」としたため、目印を目指す必要がなかった。まとめ役の確認でも見落とした | 目印から左右 50 m 以内を条件とし、要件、受け入れ基準、設計を修正する | [009](handoffs/009-lead-to-requirements-turn.md)、[010](handoffs/010-requirements-to-lead-turn.md)、[011](handoffs/011-designer-to-lead-turn.md)、[027](handoffs/027-implementer-to-lead-stage6-7.md)（完了） |
| 3 | 実装（段階 0〜3） | 設計 | 手計算のつり合いが実際の計算とずれ、尾翼の角度、上反角などを変えた。タップを数える時刻なども、実装できる形に変えた | 実装を正として設計書を直す。折り返しの旋回で高度を失う問題の対処も設計する | [008](handoffs/008-implementer-to-lead-stage0-3.md)、[013](handoffs/013-lead-to-designer-feedback.md)、[015](handoffs/015-designer-to-lead-feedback.md)（完了） |
| 4 | テスト（1 回目） | 実装（段階 0〜3） | 不合格 3 件（AC-1-15、AC-2-09、AC-2-12）と、大きな翼で計算が発散する不具合 B-1 など。B-1 は、設計の物理の式に原因がある可能性がある | B-1〜B-4、B-6、B-7 と操作性を直し、再テストする | [014](handoffs/014-tester-to-lead-stage0-3.md)、[016](handoffs/016-lead-to-implementer-fix1.md)、[018](handoffs/018-implementer-to-lead-fix1.md)、[030](handoffs/030-tester-to-lead-all.md)（完了） |
| 5 | テスト（1 回目） | 要件定義 | AC-3-03 が惰性による推力を、AC-2-09 が短い逆振れを考慮していなかった | 条件を明確にする。AC-3-03 には、フライト全体の仕事の条件を加える | [017](handoffs/017-lead-to-requirements-criteria.md)、[019](handoffs/019-requirements-to-lead-criteria.md)（完了） |
| 6 | 修正（1 回目） | 要件定義、設計 | AC-2-09 の「5 秒以内」は、長い翼の舵なし機では不自然な力を加えないと満たせない（最長 7.9 秒、その間の逆振れは 0.25 度以下）。物理の式など、設計と変わった点もある | 基準を「5 秒以内、または逆振れ 0.5 度以内なら 10 秒以内」に改める。設計書に 018 の変更を反映する | [018](handoffs/018-implementer-to-lead-fix1.md)、[021](handoffs/021-lead-to-requirements-designer-fix1.md)、[022](handoffs/022-requirements-to-lead-fix1.md)、[023](handoffs/023-designer-to-lead-fix1.md)（完了） |
| 7 | 実装（段階 4〜5）の確認 | 実装 | AC-4-06 の「腕の羽の見え方が姿勢で変わる」が未達。腕を真横に広げるため、羽が視界に入らない | 基準は変えず、腕の構えを見直す | [025](handoffs/025-implementer-to-lead-stage4-5.md)、[026](handoffs/026-lead-to-implementer-stage6-7.md)、[027](handoffs/027-implementer-to-lead-stage6-7.md)、[030](handoffs/030-tester-to-lead-all.md)（完了） |
| 8 | テスト（2 回目） | 実装 | 不合格 2 件（AC-2-09、AC-4-18）と、基準外の不具合 2 件（B-10、B-11）。遊ぶ人が迷う点もある | B-8〜B-11 と、迷う点のうち影響の大きいものを直し、再テストする | [030](handoffs/030-tester-to-lead-all.md)、[032](handoffs/032-lead-to-implementer-fix2.md)、[033](handoffs/033-implementer-to-lead-fix2.md)、[035](handoffs/035-tester-to-lead-final.md)（完了） |
| 9 | テスト（最終） | 実装 | 手戻り 8 の修正で、飛行中に意味のない「↑」が出続けるようになった（B-12）。B-13、B-14 も見つかった | B-12〜B-14 を直す。B-15 は基準の対象外で、既知の問題として残す | [035](handoffs/035-tester-to-lead-final.md)、[037](handoffs/037-lead-to-implementer-fix3.md)、[038](handoffs/038-implementer-to-lead-fix3.md)、[042](handoffs/042-tester-to-lead-close.md)（完了） |
| 10 | ユーザーの確認 | 要件定義 | 開始前の準備時間、ボタン配置の統一、練習の手段が要件になかった | 要件、受け入れ基準から順に加える | [043](handoffs/043-lead-to-all-improve.md)、[058](handoffs/058-tester-to-lead-final.md)（完了） |
| 11 | 設計の確認（まとめ役） | 設計 | 「ホーム」「戻る」を左上、操作を下端に置く案で、ユーザーが指摘した「ホームのボタンだけ離れている」状態が残る | 飛行中を除く全画面で、ボタンを下端の 1 本の帯にまとめる | [049](handoffs/049-lead-to-designer-buttons.md)、[050](handoffs/050-designer-to-lead-buttons.md)（設計は完了） |
| 12 | 改善の判定（047） | 実装 | 指のタップが、リプレイでは触れた時から約 0.15 秒遅れて出る（B-16）。1 px の縦ずれでも「機首上げ」と出る | 触れた時刻を記録する。小さなずれは言葉に出さない | [055](handoffs/055-lead-to-implementer-tap.md)、[058](handoffs/058-tester-to-lead-final.md)（完了） |
| 13 | テスト（音） | 実装、要件定義 | AC-10-06 が不合格。体力が尽きた後と、自走の発進から約 4 秒間は、飛行に効かないタップでも漕ぎの音が鳴る（B-19） | 漕ぎと数えたタップだけで鳴らす。タップの表示は変えない。受け入れ基準にも例を加える | [071](handoffs/071-tester-to-lead-sound.md)、[074](handoffs/074-lead-to-all-pedal-sound.md)、[076](handoffs/076-implementer-to-lead-pedal-sound.md)、[077](handoffs/077-tester-to-lead-pedal-sound.md)（完了） |
