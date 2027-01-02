# Changelog

## [0.9.0](https://github.com/tglazar/tab-echo/compare/v0.8.0...v0.9.0) (2027-01-02)


### Features

* **bulk:** add move selected tabs to existing group or new window ([#56](https://github.com/tglazar/tab-echo/issues/56)) ([22bd505](https://github.com/tglazar/tab-echo/commit/22bd50551fc4238696123fd4abc92bcdc70dad70))
* **options:** add live URL normalizer tester and sticky table of contents ([#37](https://github.com/tglazar/tab-echo/issues/37)) ([fb8487a](https://github.com/tglazar/tab-echo/commit/fb8487ad835f71191c31cf2f0dec24905f6afffc))
* **sessions:** add replace window with session action and undo ([#55](https://github.com/tglazar/tab-echo/issues/55)) ([f825325](https://github.com/tglazar/tab-echo/commit/f825325d6fe3bef2240dfb565722db408eeba6ee))
* **sessions:** allow pinning saved sessions with eviction protection ([#53](https://github.com/tglazar/tab-echo/issues/53)) ([ff77212](https://github.com/tglazar/tab-echo/commit/ff77212c2b6c4193f974d70f848895240dd5a890))
* **snapshots:** add crash backup UI, command palette actions, and EN/PL i18n ([#50](https://github.com/tglazar/tab-echo/issues/50)) ([4779e9e](https://github.com/tglazar/tab-echo/commit/4779e9ead19b88bdc468dd53153cfdc6f86420fd))
* **snapshots:** add Options settings, JSON export, and privacy docs ([#51](https://github.com/tglazar/tab-echo/issues/51)) ([8e7cd3a](https://github.com/tglazar/tab-echo/commit/8e7cd3a03385abb5edfec2a78a438e0a619c5286))
* **snapshots:** add periodic local crash backup core ([#48](https://github.com/tglazar/tab-echo/issues/48)) ([dfbd8ae](https://github.com/tglazar/tab-echo/commit/dfbd8ae2e988a8038b4bd79e9aadfa8705a83f38))
* **snapshots:** add shared multi-window restore engine and session promote ([#49](https://github.com/tglazar/tab-echo/issues/49)) ([db188d1](https://github.com/tglazar/tab-echo/commit/db188d17f02c0ceb592b6c8e1fa385d319bbb26a))
* **tabs:** add domain, title, and recency sorting for windows and groups with undo ([#57](https://github.com/tglazar/tab-echo/issues/57)) ([09caeec](https://github.com/tglazar/tab-echo/commit/09caeec66dbf67a78d234f99551f8ab5347aa9b9))
* **ui:** add collapsible window/tab groups, calmer stale toolbar, and side-panel kbd hints ([#41](https://github.com/tglazar/tab-echo/issues/41)) ([f180908](https://github.com/tglazar/tab-echo/commit/f18090820c9fb9cf10bc5666574eaa21ff3fb2e2))
* **ui:** add drag-to-select across tab checkboxes and instant uncheck ([#47](https://github.com/tglazar/tab-echo/issues/47)) ([9e2a6ea](https://github.com/tglazar/tab-echo/commit/9e2a6eac194754cf4cc94b474e2519f8c2b7c113))
* **ui:** add sliding segmented tab indicator and width-stable text swap ([#46](https://github.com/tglazar/tab-echo/issues/46)) ([99c071f](https://github.com/tglazar/tab-echo/commit/99c071fc9222fb54c93907d50baf49cf1526aeaf))
* **ui:** adopt container queries, scroll shadows, content-visibility, and view transitions ([#38](https://github.com/tglazar/tab-echo/issues/38)) ([892adfa](https://github.com/tglazar/tab-echo/commit/892adfa1fbda94884cdce2ffe6cf06a41b474354))
* **ui:** redesign tab rows with two-line metadata, favicon contrast ring, and hover actions ([#39](https://github.com/tglazar/tab-echo/issues/39)) ([92b671a](https://github.com/tglazar/tab-echo/commit/92b671a27314b422341c5314d4a69092e2842a09))
* **windows:** add custom window naming with inline rename and snapshot support ([#54](https://github.com/tglazar/tab-echo/issues/54)) ([5d658e2](https://github.com/tglazar/tab-echo/commit/5d658e2dd9fe69fca1bbfd2e541f0c5aa4560b87))


### Bug Fixes

* **options:** highlight inactive domain rules notice and align preset actions ([#42](https://github.com/tglazar/tab-echo/issues/42)) ([4ecab2e](https://github.com/tglazar/tab-echo/commit/4ecab2eb03a506e4623dd0d752964316cbfd7f3d))
* **ui:** balance view-tab padding with content-proportional widths ([#44](https://github.com/tglazar/tab-echo/issues/44)) ([74459a5](https://github.com/tglazar/tab-echo/commit/74459a5ddec69ebf488470bd941da94372525f67))


### Code Refactoring

* **ui:** move stale filter thresholds to popover and unify bulk select-all ([#43](https://github.com/tglazar/tab-echo/issues/43)) ([0362410](https://github.com/tglazar/tab-echo/commit/036241051f37ef6d947677a3cc6de7ce99711bc6))
* **ui:** replace colored accent borders with calmer surface hierarchy ([#45](https://github.com/tglazar/tab-echo/issues/45)) ([bd3b98a](https://github.com/tglazar/tab-echo/commit/bd3b98afbce0a3ee5c383e067a991d8678c45dfb))

## [0.8.0](https://github.com/tglazar/tab-echo/compare/v0.7.0...v0.8.0) (2026-12-29)


### Features

* **dedup:** add quick close-domain and session ignore-group actions ([#29](https://github.com/tglazar/tab-echo/issues/29)) ([eaef4b8](https://github.com/tglazar/tab-echo/commit/eaef4b89e969a0c2392e574a4504334c72bec39b))
* **matching:** allow editing keepParams on built-in domain presets ([#33](https://github.com/tglazar/tab-echo/issues/33)) ([11cfadc](https://github.com/tglazar/tab-echo/commit/11cfadcb5f9014dbd5eeb95deca6a81c698c6b34))
* **matching:** normalize www./trailing slash and add per-domain query param rules ([#25](https://github.com/tglazar/tab-echo/issues/25)) ([212121e](https://github.com/tglazar/tab-echo/commit/212121e71045916a2a524cf8106addf8b64f1af7))
* **sessions:** tab groups lazy restore ([#26](https://github.com/tglazar/tab-echo/issues/26)) ([0112cac](https://github.com/tglazar/tab-echo/commit/0112cac504a40f615a7344df015dfcef5d62ad22))
* **stale:** add stale tabs view with &gt;3d/&gt;7d/&gt;30d thresholds and quick actions ([#28](https://github.com/tglazar/tab-echo/issues/28)) ([f6234c5](https://github.com/tglazar/tab-echo/commit/f6234c5a5ce471a961bcd1afbca5b8b1dbf19e91))


### Bug Fixes

* **privacy:** partition incognito and normal tabs in all-windows dedup ([#31](https://github.com/tglazar/tab-echo/issues/31)) ([94c56ed](https://github.com/tglazar/tab-echo/commit/94c56edee930ae4dc2c5389a0fdd4fc900f80d54))
* **search:** align older filter and stale counts by excluding active tabs ([#32](https://github.com/tglazar/tab-echo/issues/32)) ([56aa3ab](https://github.com/tglazar/tab-echo/commit/56aa3abb6ac512f9873c45c60ad4f1360af4ec53))
* **sessions:** invalidate popup cache after restoring saved session ([#30](https://github.com/tglazar/tab-echo/issues/30)) ([910aa1a](https://github.com/tglazar/tab-echo/commit/910aa1ae44eb937711f3e3cae2e058a7bf80d029))
* **stale:** replace technical &gt;Nd labels with natural N+ days copy ([#35](https://github.com/tglazar/tab-echo/issues/35)) ([142ab77](https://github.com/tglazar/tab-echo/commit/142ab774c05756af8ad50d3a451e42dc6700d986))
* **ui:** stabilize empty-state height and refine view-tab count badges ([#34](https://github.com/tglazar/tab-echo/issues/34)) ([f48c0ac](https://github.com/tglazar/tab-echo/commit/f48c0acbcafd52f133334a9e1e3ff97115d8a295))


### Code Refactoring

* **ui:** fold stale tabs into All view as contextual preset ([#36](https://github.com/tglazar/tab-echo/issues/36)) ([9bcbc8b](https://github.com/tglazar/tab-echo/commit/9bcbc8b7bb4a48b079f31eb27b8e9e2fa2ee64dc))

## [0.7.0](https://github.com/tglazar/tab-echo/compare/v0.6.0...v0.7.0) (2026-12-28)


### Features

* add last-accessed keep strategy and protect split-view tabs ([#19](https://github.com/tglazar/tab-echo/issues/19)) ([0ac051b](https://github.com/tglazar/tab-echo/commit/0ac051bb391cd7ee47e482fc3d72da67e2e5a93d))
* add search filter popover and harden filtering ([#22](https://github.com/tglazar/tab-echo/issues/22)) ([73b2884](https://github.com/tglazar/tab-echo/commit/73b2884943512341687bc567a790f0796122bab3))
* add search filter tokens (is:, in:, site:, older:) ([#21](https://github.com/tglazar/tab-echo/issues/21)) ([c6c03f1](https://github.com/tglazar/tab-echo/commit/c6c03f162d06ea310b50eaba098d3223198a1253))
* add session restore dedup, session export/import, and v0.7 docs ([#24](https://github.com/tglazar/tab-echo/issues/24)) ([774789e](https://github.com/tglazar/tab-echo/commit/774789ef6dd366728eb0c2ad1a74b2247b0446f7))
* add tab discarding and sleeping/frozen indicators ([#23](https://github.com/tglazar/tab-echo/issues/23)) ([ebeda82](https://github.com/tglazar/tab-echo/commit/ebeda829cdf59d3baf83a9bc18e68634f2b61d7e))

## [0.6.0](https://github.com/tglazar/tab-echo/compare/v0.5.0...v0.6.0) (2026-12-22)


### Features

* add lightweight local saved sessions (save & close) ([#17](https://github.com/tglazar/tab-echo/issues/17)) ([f43b550](https://github.com/tglazar/tab-echo/commit/f43b550b45295950ad5a1cb2653941a321adb27d))

## [0.5.0](https://github.com/tglazar/tab-echo/compare/v0.4.0...v0.5.0) (2026-12-22)


### Features

* add EN/PL localization and redesign options appearance card ([#16](https://github.com/tglazar/tab-echo/issues/16)) ([e9b2420](https://github.com/tglazar/tab-echo/commit/e9b242025a885ebabb0db4f16411fa0e8385d675))
* add quoted exact-phrase search without fuzzy fallback ([#14](https://github.com/tglazar/tab-echo/issues/14)) ([c729b54](https://github.com/tglazar/tab-echo/commit/c729b547be1bc181f191f131ad9840f30a09325e))
* add undo history with selective restore and local export/import ([#15](https://github.com/tglazar/tab-echo/issues/15)) ([f683fc4](https://github.com/tglazar/tab-echo/commit/f683fc4767f1aec62ba9b2677aab714f32babc9f))


### Bug Fixes

* guard chrome.alarms.onAlarm access in service worker ([#12](https://github.com/tglazar/tab-echo/issues/12)) ([b30c7a8](https://github.com/tglazar/tab-echo/commit/b30c7a83aa1d53931e17c1809f112d46ced44b3c))

## [0.4.0](https://github.com/tglazar/tab-echo/compare/v0.3.0...v0.4.0) (2026-12-22)


### Features

* add view density mode, zero-latency popup cache, and UX polish ([#10](https://github.com/tglazar/tab-echo/issues/10)) ([82486cf](https://github.com/tglazar/tab-echo/commit/82486cf90c85be7a551c3f6028922027fa65d4b2))

## [0.3.0](https://github.com/tglazar/tab-echo/compare/v0.2.0...v0.3.0) (2026-12-22)


### Features

* add multi-select and bulk tab operations ([#8](https://github.com/tglazar/tab-echo/issues/8)) ([4f88455](https://github.com/tglazar/tab-echo/commit/4f88455061fe76a78897721df3c1a61c594adbfa))

## [0.2.0](https://github.com/tglazar/tab-echo/compare/v0.1.0...v0.2.0) (2026-12-21)


### Features

* add fuzzy tab search and command palette ([fff538a](https://github.com/tglazar/tab-echo/commit/fff538ac76eebab699b3ac64eca7ff02cb6b5711))
* add fuzzy tab search and command palette ([bf7aa26](https://github.com/tglazar/tab-echo/commit/bf7aa26c786e08641dd574a9d87c7129af1df6b0))
