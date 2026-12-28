# Chrome Web Store Listing — TabEcho

> Last Updated: 2026-12-28

## Store Listing

**Extension Name** [REQUIRED]
TabEcho

**Short Description** [REQUIRED]
Find, sleep, save, and close duplicate Chrome tabs with smart filters, one-click undo, Side Panel mode, and domain grouping.

**Detailed Description** [REQUIRED]
Find, highlight, and close duplicate tabs in Chrome without losing your place.

FEATURES
• Flexible duplicate scanning — detect duplicates in the current window, inside individual tab groups, or across all open windows.
• Smart URL matching — match exact URLs, ignore #hash fragments, strip common tracking parameters (utm_*, fbclid, gclid), or ignore query strings completely.
• Keep the tab you want — automatically keep the active, most recently used, oldest, or newest tab, or pick a different tab to keep with one click.
• Tab protection — keep pinned tabs, tabs playing audio, tabs opened side by side in Chrome Split View, and whitelisted domains safe from accidental closure.
• One-click Undo & Recently Closed history — restore closed duplicate tabs right back to their original windows and tab groups, or browse the History tab to search and selectively restore individual tabs or entire batches from the current session.
• Saved Sessions (Save & Close) — stash selected tabs or the current window locally across browser restarts (Incognito tabs are never saved to disk), rename or restore individual tabs or whole sessions, automatically skip tabs that are already open when restoring, and export or import sessions in JSON, OneTab (URL | Title), or URL list format (with Undo).
• Local Export & Import — export and import settings and your domain whitelist as JSON (with Undo), and export open tabs, duplicate groups, or selected tabs as Markdown, URL lists, or JSON completely locally.
• English & Polish interface — follows your browser language by default or lets you switch manually between System, English (EN), and Polish (PL).
• Popup and Side Panel modes — open TabEcho as a compact toolbar popup or dock it in Chrome's Side Panel for continuous tab management.
• Optional auto-dedup — automatically close newly opened duplicate tabs and switch focus to the existing tab.
• Fuzzy search, smart filters & command palette — quickly find open tabs across titles, hostnames, and URLs, narrow results with exact quoted phrases, filter tokens (is:dup, is:pinned, is:audible, is:discarded, is:frozen, in:group, in:split, site:, older:, and -negations), or an interactive filter menu, and run quick actions from the built-in command palette.
• Multi-select & bulk actions — select multiple tabs to close them together (with Undo), put them to sleep to free memory, stash them as a saved session, group them into a tab group, pin/unpin them, or copy them as a URL list or Markdown.
• Memory-saving indicators — see Sleeping and Frozen tab states at a glance and put inactive background tabs to sleep from the command palette or bulk action bar.
• Optional domain grouping — organize open tabs into Chrome tab groups by domain while reusing existing groups.
• Tab-bar highlighting & keyboard shortcuts — highlight duplicates directly on your tab strip or trigger actions with Alt+Shift+D and Alt+Shift+H.
• Light, dark, and system themes with view density — match your browser appearance automatically and choose between comfortable or compact tab rows.

HOW TO USE

1. Click the TabEcho icon in the Chrome toolbar to view detected duplicate groups.
2. Highlight duplicates on the tab strip, choose which tab to keep, or close duplicates with a single click.
3. Click Undo in the confirmation banner if you want to restore recently closed tabs.
4. Open Options to customize URL matching rules, protected domains, auto-dedup, domain grouping, and Side Panel mode.

PRIVACY
TabEcho runs entirely in your browser with no external servers, analytics, or tracking. Your preferences are saved using your browser's built-in settings storage, and tab URLs are only inspected locally to detect duplicates and organize tab groups.

PERMISSIONS
• Read your browsing tabs — needed to compare open tab URLs, detect sleeping/frozen/Split View states, put inactive tabs to sleep to free memory, highlight duplicates, switch to existing tabs, and close or restore duplicates.
• Storage — needed to save your preferences, whitelisted domains, and user-initiated local saved sessions.
• Context menus — needed to add quick right-click actions for closing duplicates and opening the Side Panel.
• Tab groups — needed to scan duplicates within tab groups, group tabs by domain, and restore closed tabs to their original groups.
• Alarms — needed to schedule lightweight cleanup of temporary undo history.
• Side Panel — needed to let you open and pin TabEcho inside Chrome's Side Panel.

SUPPORT
Found a bug or have a feature request? Open an issue at https://github.com/tglazar/tab-echo/issues or email t.glazar@gmail.com.

Version 0.7.0 — Duplicate detection, last-accessed keep strategy, Split View protection, smart search filter tokens & popover, tab sleeping with Sleeping/Frozen indicators, local Saved Sessions (with skip-already-open restore and JSON/OneTab/URL export & import), EN/PL interface, Side Panel mode, optional auto-dedup, and domain grouping.

**Category** [REQUIRED]
Productivity

**Single Purpose** [REQUIRED]
Detects, highlights, and closes duplicate browser tabs with optional domain-based tab grouping.

**Primary Language** [REQUIRED]
English

## Graphics & Assets

| Asset                          | Dimensions          | Status         | Filename                    |
| ------------------------------ | ------------------- | -------------- | --------------------------- |
| Store Icon [REQUIRED]          | 128×128 PNG         | ✅ Ready       | `public/icons/icon-128.png` |
| Screenshot 1 [REQUIRED]        | 1280×800 or 640×400 | ⬜ Not created |                             |
| Screenshot 2 [RECOMMENDED]     | 1280×800 or 640×400 | ⬜ Not created |                             |
| Screenshot 3 [RECOMMENDED]     | 1280×800 or 640×400 | ⬜ Not created |                             |
| Small Promo Tile [RECOMMENDED] | 440×280             | ⬜ Not created |                             |
| Marquee Promo Tile             | 1400×560            | ⬜ Not created |                             |

### Screenshot Notes

- **Screenshot 1 (Popup — Duplicate List):** Show Chrome with several duplicate tabs open and the TabEcho popup listing grouped duplicates with the "Close duplicates" button and keeper badge.
- **Screenshot 2 (Side Panel Mode):** Show TabEcho docked in Chrome's Side Panel alongside open tabs, highlighting duplicates and demonstrating light or dark theme.
- **Screenshot 3 (Options Page):** Show URL matching modes, tab protection toggles (pinned/audible/whitelist), auto-dedup, and domain grouping settings.

## Permissions Justification

| Permission     | Type        | Justification                                                                                                                                                                                                                                                                                                                           |
| -------------- | ----------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `tabs`         | permissions | Required to read open tab URLs, titles, pinned/audible/discarded/frozen/Split View states, and window/group membership so TabEcho can detect duplicate tabs across windows or groups, put inactive tabs to sleep to free memory, highlight duplicates on the tab strip, focus existing tabs, close duplicates, and reopen them on undo. |
| `storage`      | permissions | Required to save user settings (URL matching mode, scope, keep strategy, protected domains, theme, auto-dedup, and domain grouping options) across browser restarts, keep user-initiated local saved sessions (`chrome.storage.local`, excluding Incognito tabs), and store temporary session undo snapshots.                           |
| `contextMenus` | permissions | Required to add right-click menu entries allowing users to close duplicates, highlight duplicates of the current tab, or open TabEcho in the Side Panel.                                                                                                                                                                                |
| `tabGroups`    | permissions | Required to scope duplicate detection to individual tab groups, group open tabs by domain while reusing existing groups, and restore closed tabs back into their original tab groups during undo.                                                                                                                                       |
| `alarms`       | permissions | Required to schedule periodic expiration/cleanup of temporary undo batches and badge state in the background without keeping persistent timers running.                                                                                                                                                                                 |
| `sidePanel`    | permissions | Required to allow users to open TabEcho in Chrome's native Side Panel or configure the Side Panel as the default view when clicking the toolbar icon.                                                                                                                                                                                   |

## Privacy & Data Use

### Data Collection

**Does the extension collect user data?** No

TabEcho does not collect, transmit, or sell any personal data, browsing history, or telemetry to the developer or any third-party servers. All tab inspection happens strictly locally in the user's browser. User preferences (theme, matching mode, domain whitelist, and feature toggles) are stored via Chrome's built-in `chrome.storage.sync` (synced only through the user's own Chrome profile if Chrome Sync is enabled), temporary undo history is stored only in `chrome.storage.session` (cleared when the browser closes), and user-initiated saved sessions are stored strictly locally in `chrome.storage.local` (Incognito tabs are never persisted to disk and sessions can be deleted anytime from the Saved tab).

### Data Use Certification

- [x] Data is NOT sold to third parties
- [x] Data is NOT used for purposes unrelated to the extension's core functionality
- [x] Data is NOT used for creditworthiness or lending purposes

## Privacy Policy

**Privacy Policy URL** [REQUIRED]
https://github.com/tglazar/tab-echo/blob/main/PRIVACY.md

## Distribution

**Visibility**: Public
**Regions**: All regions

## Developer Info

**Publisher Name** [REQUIRED]
Tobiasz Glazar

**Contact Email** [REQUIRED]
t.glazar@gmail.com

**Support URL / Email** [RECOMMENDED]
https://github.com/tglazar/tab-echo/issues

**Homepage URL** [RECOMMENDED]
https://github.com/tglazar/tab-echo

## Version History

| Version | Date       | Changes                                                                                                                                                                                                                                 | Status            |
| ------- | ---------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------- |
| 0.7.0   | 2026-12-28 | Added last-accessed keep strategy, Split View protection, search filter tokens and filter popover, tab sleeping with Sleeping/Frozen indicators, skip-already-open session restore, and session export/import (JSON, OneTab, URL list). | Ready for release |
| 0.6.0   | 2026-12-22 | Added lightweight local Saved Sessions (Save & Close, selective restore, inline rename, Incognito isolation).                                                                                                                           | Released          |
| 0.5.0   | 2026-12-22 | Added EN/PL localization, quoted exact-phrase search, Recently Closed history tab with selective restore, and local settings/tab export & import.                                                                                       | Released          |
| 0.4.0   | 2026-12-22 | View density mode, zero-latency popup cache, and UX polish.                                                                                                                                                                             | Released          |
| 0.3.0   | 2026-12-22 | Multi-select and bulk operations: close with Undo, create tab groups, pin/unpin, copy as URL list or Markdown, and command palette actions.                                                                                             | Released          |
| 0.2.0   | 2026-12-21 | Added fuzzy tab search (with diacritic folding) and built-in command palette.                                                                                                                                                           | Released          |
| 0.1.0   | 2026-12-21 | Initial release: duplicate detection, URL normalization, tab protection, atomic undo, Side Panel mode, optional auto-dedup and domain grouping.                                                                                         | Released          |

## Review Notes

### Known Issues / Limitations

- At least one 1280×800 or 640×400 screenshot must be added before submitting to the Chrome Web Store.

### Rejection History

_None._
