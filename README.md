<div align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="design/logo/tabecho-horizontal-on-dark.svg" />
    <source media="(prefers-color-scheme: light)" srcset="design/logo/tabecho-horizontal-color.svg" />
    <img alt="TabEcho" src="design/logo/tabecho-horizontal-color.svg" width="320" />
  </picture>

  <p>
    <strong>Opera-inspired Chrome extension (Manifest V3) to detect, highlight, and close duplicate tabs.</strong>
  </p>

  <p>
    <img alt="Manifest V3" src="https://img.shields.io/badge/Chrome-Manifest%20V3-4285F4?style=flat-square&logo=googlechrome&logoColor=white" />
    <img alt="TypeScript" src="https://img.shields.io/badge/TypeScript-5.9%20strict-3178C6?style=flat-square&logo=typescript&logoColor=white" />
    <img alt="Vite" src="https://img.shields.io/badge/Vite-7-646CFF?style=flat-square&logo=vite&logoColor=white" />
    <img alt="License: GPL-3.0" src="https://img.shields.io/badge/License-GPL--3.0-blue?style=flat-square" />
  </p>

  <p>
    <a href="#features">Features</a> •
    <a href="#keyboard-shortcuts">Shortcuts</a> •
    <a href="#installation">Installation</a> •
    <a href="#development">Development</a> •
    <a href="#permissions">Permissions</a> •
    <a href="#license">License</a>
  </p>
</div>

---

## Features

### Duplicate Detection & URL Matching

- **Flexible scope** — scan duplicates in the current window, within individual tab groups, or across all open windows.
- **Smart URL normalization** — choose how aggressively URLs are compared:

| Mode               | Behavior                                                                                |
| :----------------- | :-------------------------------------------------------------------------------------- |
| **Exact URL**      | Matches full URLs including query parameters and `#hash` fragments.                     |
| **Ignore `#hash`** | Treats URLs differing only by hash fragment as duplicates.                              |
| **Strip tracking** | Removes common tracking parameters (`utm_*`, `fbclid`, `gclid`, etc.) before comparing. |
| **Ignore query**   | Compares origin + pathname only, ignoring the entire query string.                      |

### Safety & Control

- **Keep strategies** — automatically keep the active, most recently used, oldest, or newest tab (`active-or-oldest`, `active-or-newest`, `last-accessed`, `oldest`, `newest`), with one-click manual keeper override per group in the UI.
- **Tab protection** — protect pinned tabs, audible (media-playing) tabs, Chrome Split View tabs (`protectSplitView`), and custom whitelisted domains from being closed.
- **Atomic Undo & Recently Closed history** — restore closed duplicate batches in one click (with best-effort restoration back into their original Chrome tab groups), or browse the **History** tab to search and selectively restore individual tabs or entire batches from the current session.
- **Saved Sessions (Save & Close)** — stash selected tabs or the current window locally in Chrome (Incognito tabs are never saved to disk), rename inline, restore individual tabs or entire sessions, automatically **skip already open tabs** on restore (focusing an existing tab when opening a single item), and export/import sessions in **JSON**, **OneTab (`URL | Title`)**, or **URL list** format with Undo.
- **Local Export & Import** — export and import settings and domain whitelist as JSON (with one-click undo), and export open tabs, duplicates, or selected tabs as Markdown (`.md`), URL lists (`.txt`), or JSON (`.json`) directly in the Options page or command palette — 100% locally.
- **English & Polish localization (i18n)** — switch instantly between **System**, **EN**, and **PL** in Options or the command palette (`>language`), with Chrome-native `_locales` metadata for `manifest.json` and zero-flicker `<html lang>` initialization.

### Productivity & Interface

- **Fuzzy search, smart filter tokens & command palette (`⌘K` / `>` / `⌘⇧P`)** — diacritic-aware fuzzy matching (including Polish `ą ć ę ł ń ó ś ź ż`) with highlighted matches across tab title, hostname, and URL, exact quoted phrase search (`"exact phrase"` without fuzzy fallback), filter tokens (`is:dup`, `is:pinned`, `is:audible`, `is:discarded`, `is:frozen`, `in:group`, `in:split`, `site:`, `older:7d`, and `-negations`) paired with an interactive filter popover, plus a built-in command palette triggered with `>` or `⌘⇧P` / `Ctrl+Shift+P`.
- **Tab sleeping & lifecycle indicators** — put selected or inactive background tabs to sleep (`chrome.tabs.discard`) from the bulk action bar or command palette to free memory, and spot `Sleeping` / `Frozen` tabs directly in the list.
- **Multi-select & bulk actions** — select multiple tabs with checkboxes, `Shift+Click`, `Space`, or `⌘A`/`Ctrl+A` in both views, then close (with one-click Undo), stash to a saved session, sleep (`discard`), create a Chrome tab group, pin/unpin, or copy as a URL list or Markdown.
- **Popup & Chrome Side Panel (`chrome.sidePanel`)** — switch to the Side Panel in one click from the popup header or context menu, or set it as the default toolbar action.
- **Auto-dedup (optional)** — automatically close newly opened duplicate tabs and optionally focus the existing tab.
- **Domain-based tab grouping (optional)** — group tabs by domain while reusing existing matching tab groups.
- **Tab-bar highlighting & context menus** — highlight duplicate tabs directly on Chrome's tab strip or trigger actions from the right-click menu.
- **Zero-flicker theming & density** — light, dark, and system themes plus comfortable/compact list density initialized synchronously before CSS loads, paired with a privacy-safe local popup cache (never used for Incognito windows) for instant rendering.

---

## Keyboard Shortcuts

### Global Chrome Shortcuts

| Shortcut      | Action                                  |
| :------------ | :-------------------------------------- |
| `Alt+Shift+D` | Close duplicate tabs                    |
| `Alt+Shift+H` | Highlight duplicates of the current tab |

> Global shortcuts can be customized anytime at `chrome://extensions/shortcuts`.

### Popup & Side Panel Shortcuts

| Shortcut                                           | Action                                                   |
| :------------------------------------------------- | :------------------------------------------------------- |
| `⌘K` / `Ctrl+K`                                    | Focus fuzzy tab search (wrap `"phrase"` for exact match) |
| `⌘⇧P` / `Ctrl+Shift+P`                             | Open command palette (or type `>`)                       |
| `↑` / `↓`                                          | Navigate tabs or commands                                |
| `Space` / `Shift+Click` / `⌘+Click` / `Ctrl+Click` | Toggle tab selection / select contiguous range           |
| `⌘A` / `Ctrl+A`                                    | Select or deselect all visible tabs                      |
| `Enter`                                            | Switch to selected tab or run selected command           |
| `Del` / `Backspace`                                | Close selected tabs (or focused tab when none selected)  |
| `Esc`                                              | Clear search / exit command palette / clear selection    |

---

## Installation

TabEcho is currently installed as an unpacked extension from source:

```bash
git clone https://github.com/tglazar/tab-echo.git
cd tab-echo
pnpm install
pnpm build
```

1. Open `chrome://extensions` in Chrome.
2. Enable **Developer mode** (top-right toggle).
3. Click **Load unpacked** and select the generated `dist/` directory.

---

## Development

### Tech Stack

- **TypeScript 5.9** (`strict` mode)
- **Vite+** (unified bundler, Vitest, Oxlint, and Oxfmt)
- **Vanilla DOM** + modern native CSS (`light-dark()`, `popover`, `base-select`)
- **Lucide Icons**
- **Chrome Extensions API (Manifest V3)**

### Commands

| Command          | Description                                          |
| :--------------- | :--------------------------------------------------- |
| `pnpm install`   | Install dependencies                                 |
| `pnpm dev`       | Build in watch mode to `dist/`                       |
| `pnpm check`     | Run format, lint, and type-aware checks (`vp check`) |
| `pnpm check:fix` | Auto-format and apply lint fixes (`vp check --fix`)  |
| `pnpm lint`      | Run Oxlint checks (`vp lint`)                        |
| `pnpm fmt`       | Format files with Oxfmt (`vp fmt`)                   |
| `pnpm fmt:check` | Verify formatting with Oxfmt (`vp fmt --check`)      |
| `pnpm typecheck` | Run TypeScript type checking (`tsc --noEmit`)        |
| `pnpm test`      | Run unit tests with Vitest (`vp test run`)           |
| `pnpm build`     | Create a production build in `dist/` (`vp build`)    |

### Project Structure

```text
src/
  background/   # MV3 service worker: actions, badge, undo, sessions, context menus, snapshots
  options/      # Extension settings page
  popup/        # Popup & Side Panel UI: state, views, filter menu, keyboard shortcuts, actions
  shared/       # Shared core: dedup, search query, sessions, export/import, i18n (EN/PL), types
  ui/           # DOM components, session I/O, messaging, theme & locale managers, CSS tokens & styles
public/
  _locales/     # Chrome-native localized manifest messages (en / pl)
  icons/        # Rendered PNG icons (16 / 32 / 48 / 128 px)
  manifest.json # Chrome Extension Manifest V3
  theme-init.js # Synchronous theme, density, and language initialization before CSS loads
design/
  logo/         # Source SVG logos and toolbar/app icons
tests/          # Vitest unit test suite
```

---

## Permissions

TabEcho requests only the permissions required for tab management and runs **100% locally** with no external network requests or telemetry:

| Permission     | Purpose                                                                                                                                                        |
| :------------- | :------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `tabs`         | Read open tabs (including Split View/discarded/frozen states), discard inactive tabs, highlight duplicates, focus existing tabs, and close/restore duplicates. |
| `storage`      | Persist user preferences, domain whitelist, temporary session undo snapshots, and user-initiated local saved sessions (excluding Incognito tabs).              |
| `contextMenus` | Provide quick right-click actions for deduplication and Side Panel access.                                                                                     |
| `tabGroups`    | Scope deduplication to tab groups, group tabs by domain, and restore closed tabs to their groups.                                                              |
| `alarms`       | Schedule background cleanup tasks in the MV3 service worker.                                                                                                   |
| `sidePanel`    | Support opening TabEcho in Chrome's native Side Panel.                                                                                                         |

---

## License

Licensed under the [GNU General Public License v3.0](LICENSE).
