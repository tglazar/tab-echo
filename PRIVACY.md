# Privacy Policy for TabEcho

**Last updated:** 2026-12-30

TabEcho is an open-source Chrome extension designed to detect, highlight, and close duplicate tabs. Your privacy is a core principle of this extension: **TabEcho does not collect, track, transmit, or sell your personal data or browsing history.**

## What Data Is Processed

To perform its core features, TabEcho reads the following information **strictly locally** inside your browser:

- **Open tab metadata** (tab URLs, titles, window IDs, tab group IDs, pinned state, and audio playback state) — used solely in real time to detect duplicate tabs, highlight them, protect pinned/audible tabs, and optionally group tabs by domain.
- **User preferences** (selected language, theme, density, URL matching mode, duplicate scope, keep strategy, whitelisted domains, auto-dedup settings, domain grouping settings, auto-snapshot settings (enabled state, interval, and snapshot limit), and popup/Side Panel preference).
- **Temporary undo history** (URLs, titles, window IDs, positions, and group IDs of tabs closed by TabEcho) — kept temporarily so you can restore accidentally closed tabs individually or in batches.
- **Saved sessions** (URLs, titles, and pinned state of tabs you explicitly save) — stored strictly locally when you use **Save & close** or **Save window**. Incognito tabs are never saved to disk.
- **Automatic local snapshots (optional crash backup)** (URLs, titles, pinned state, and tab group metadata of open normal windows) — off by default (opt-in). When enabled or triggered manually, snapshots are captured strictly locally to help you recover after a browser crash or accidental window closure. Incognito tabs are never recorded.

## How Data Is Stored

- **Settings (`chrome.storage.sync`)**: Your preferences and domain whitelist are stored using Chrome's built-in sync storage. If you are signed into Chrome with Sync enabled, Google's Chrome Sync service syncs these preferences across your devices under Google's own privacy policy. TabEcho's developer has no access to this data.
- **Temporary undo history (`chrome.storage.session`)**: Stored in browser session memory only and automatically cleared when you close your browser or when the undo window expires.
- **Saved sessions (`chrome.storage.local`)**: Stored strictly locally in your browser profile only when you explicitly save selected tabs or a window. Incognito tabs are excluded and never written to disk.
- **Automatic snapshots (`chrome.storage.local`)**: Optional (opt-in) local crash backups stored solely in your browser profile — never synced via `chrome.storage.sync` and never transmitted over the network. Snapshots are automatically rotated based on your configured snapshot limit and a 2 MiB local storage budget. Incognito tabs are excluded and never written to disk.
- **No external servers**: TabEcho makes **zero** network requests to any developer server or third-party service.

## Third-Party Services & Analytics

TabEcho does not use analytics, crash reporting, advertising SDKs, tracking pixels, cookies, or any third-party external APIs.

## Data Sharing

TabEcho does not share, sell, rent, or transfer any user data to third parties.

## Data Retention and Deletion

- Temporary undo history is automatically deleted when the browser session ends.
- You can delete individual saved sessions at any time from the Saved tab, reset or clear your saved preferences from the TabEcho Options page, or delete all stored extension data completely by uninstalling TabEcho from `chrome://extensions`.
- Automatic local snapshots are automatically rotated when the configured snapshot limit or 2 MiB storage budget is reached. You can disable automatic snapshots, delete individual snapshots, or clear all snapshots at any time from the **Saved → Snapshots** view or the **Backup & export** section on the TabEcho Options page.

## Changes to This Policy

If TabEcho's data handling practices ever change, this policy will be updated in the repository along with an updated "Last updated" date.

## Contact

If you have questions about this Privacy Policy, please open an issue at [https://github.com/tglazar/tab-echo/issues](https://github.com/tglazar/tab-echo/issues) or email **t.glazar@gmail.com**.
