# Changelog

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
