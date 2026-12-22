import { countTotalClosable } from '../shared/dedup';
import { planDomainGroups } from '../shared/domain-grouping';
import type { TabExportFormat, TabExportScope } from '../shared/export-import';
import { fuzzyMatchFields, prepareFuzzyQuery } from '../shared/fuzzy';
import { countLabelPl } from '../shared/pluralize';
import { getSelectionSummary } from '../shared/selection';
import {
  DENSITY_MODE_LABELS,
  SCOPE_LABELS,
  THEME_MODE_LABELS,
  WINDOW_ID_NONE,
  type DedupScope,
  type DensityMode,
  type DuplicateGroup,
  type PopupStatePayload,
  type ThemeMode,
} from '../shared/types';
import type { IconName } from '../ui/components/dom';
import type { ActiveView } from './state';

export interface CommandItem {
  id: string;
  label: string;
  description: string;
  keywords: string[];
  icon: IconName;
  shortcutHint?: string;
  badge?: string;
  tone?: 'default' | 'danger';
  disabled?: boolean;
  disabledReason?: string;
  run: () => void;
}

export interface FilteredCommandItem {
  command: CommandItem;
  score: number;
  labelIndices: number[];
  descIndices: number[];
}

export interface CommandActions {
  onCloseAll: () => void;
  onHighlightActiveDuplicates: () => void;
  onRestoreUndo: (batchId: string, recordIds?: string[]) => void;
  onGroupByDomain: (windowId?: number) => void;
  onUngroupAll: (windowId?: number) => void;
  onToggleAutoDedup: (enabled: boolean) => void;
  onSetScope: (scope: DedupScope) => void;
  onSwitchView: (view: ActiveView) => void;
  onSidePanelAction: () => void;
  onSetTheme: (theme: ThemeMode) => void;
  onSetDensity: (density: DensityMode) => void;
  onOpenOptions: () => void;
  onToggleSelectAllVisible: () => void;
  onClearSelection: () => void;
  onCloseSelected: () => void;
  onGroupSelected: () => void;
  onTogglePinSelected: () => void;
  onCopySelectedUrls: () => void;
  onCopySelectedMarkdown: () => void;
  onExportTabs: (scope: TabExportScope, format: TabExportFormat) => void;
  onClearUndoHistory: () => void;
}

export interface CommandContext extends CommandActions {
  data: PopupStatePayload;
  effectiveGroups: DuplicateGroup[];
  selectedTabIds: ReadonlySet<number>;
  visibleTabIds: readonly number[];
  isSidePanel: boolean;
  view: ActiveView;
  busy: boolean;
}

export function isCommandQuery(raw: string): boolean {
  return raw.trimStart().startsWith('>');
}

export function extractCommandQuery(raw: string): string {
  const trimmed = raw.trimStart();
  if (trimmed.startsWith('>')) {
    return trimmed.slice(1).trim();
  }
  return trimmed.trim();
}

export function buildCommands(ctx: CommandContext): CommandItem[] {
  const { data, effectiveGroups, isSidePanel, view, busy } = ctx;
  const closableTotal = countTotalClosable(effectiveGroups);
  const activeGroup =
    data.activeTabId !== null
      ? effectiveGroups.find((group) => group.tabs.some((tab) => tab.id === data.activeTabId))
      : undefined;

  const hasCurrentWindow = data.currentWindowId !== WINDOW_ID_NONE;
  const windowTabs = hasCurrentWindow
    ? data.allTabs.filter((tab) => tab.windowId === data.currentWindowId)
    : [];
  const plannedDomainGroups = hasCurrentWindow
    ? planDomainGroups(windowTabs, data.settings.domainGrouping)
    : [];
  const domainCount = plannedDomainGroups.length;
  const groupedTabCount = windowTabs.filter((tab) => tab.groupId > -1).length;
  const targetWindowId = hasCurrentWindow ? data.currentWindowId : undefined;

  const latestUndoBatch = data.undoBatches?.[0];
  const latestUndo = latestUndoBatch
    ? { id: latestUndoBatch.id, tabCount: latestUndoBatch.tabs.length }
    : undefined;
  const historyTabCount = data.undoBatches
    ? data.undoBatches.reduce((sum, batch) => sum + batch.tabs.length, 0)
    : 0;
  const autoEnabled = data.settings.autoDedup.enabled;
  const isPinnedSidePanel = isSidePanel && data.settings.openSurface === 'sidepanel';
  const selection = getSelectionSummary(ctx.selectedTabIds, ctx.visibleTabIds, data.allTabs);
  const uniqueVisibleCount = new Set(ctx.visibleTabIds).size;
  const hasSelection = selection.selectedCount > 0;
  const noSelectionReason = 'Najpierw zaznacz co najmniej jedną kartę';

  return [
    {
      id: 'close-duplicates',
      label: 'Zamknij wszystkie duplikaty',
      description:
        closableTotal > 0
          ? `Zamknij ${countLabelPl(closableTotal, ['nadmiarową kartę', 'nadmiarowe karty', 'nadmiarowych kart'])} z możliwością cofnięcia`
          : 'Brak duplikatów do zamknięcia w wybranym zakresie',
      keywords: [
        'close',
        'dedup',
        'cleanup',
        'clean',
        'trash',
        'remove',
        'duplikaty',
        'zamknij',
        'wyczysc',
        'usun',
      ],
      icon: 'trash',
      shortcutHint: 'Alt+Shift+D',
      badge: closableTotal > 0 ? String(closableTotal) : undefined,
      tone: 'danger',
      disabled: closableTotal === 0 || busy,
      disabledReason: busy ? 'Trwa wykonywanie innej akcji' : 'Brak duplikatów do zamknięcia',
      run: () => ctx.onCloseAll(),
    },
    {
      id: 'highlight-current-duplicates',
      label: 'Podświetl duplikaty bieżącej karty',
      description: activeGroup
        ? `Podświetl ${countLabelPl(activeGroup.tabs.length, ['kopię', 'kopie', 'kopii'])} na pasku zakładek`
        : 'Bieżąca karta nie ma duplikatów w wybranym zakresie',
      keywords: [
        'highlight',
        'find',
        'show',
        'podswietl',
        'zaznacz',
        'pokaz',
        'biezaca',
        'duplikaty',
      ],
      icon: 'highlight',
      shortcutHint: 'Alt+Shift+H',
      disabled: !activeGroup,
      disabledReason: 'Bieżąca karta nie ma duplikatów',
      run: () => ctx.onHighlightActiveDuplicates(),
    },
    {
      id: 'undo-last-close',
      label: 'Cofnij ostatnie zamknięcie',
      description: latestUndo
        ? `Przywróć ${countLabelPl(latestUndo.tabCount, ['ostatnio zamkniętą kartę', 'ostatnio zamknięte karty', 'ostatnio zamkniętych kart'])}`
        : 'Brak ostatnio zamkniętych kart do przywrócenia',
      keywords: ['undo', 'restore', 'reopen', 'cofnij', 'przywroc', 'ostatnie', 'zamkniete'],
      icon: 'undo',
      badge: latestUndo ? countLabelPl(latestUndo.tabCount, ['karta', 'karty', 'kart']) : undefined,
      disabled: !latestUndo || busy,
      disabledReason: busy
        ? 'Trwa wykonywanie innej akcji'
        : 'Brak ostatnio zamkniętych kart do przywrócenia',
      run: () => {
        if (latestUndo) ctx.onRestoreUndo(latestUndo.id);
      },
    },
    {
      id: 'group-by-domain',
      label: 'Grupuj karty według domeny',
      description:
        domainCount > 0
          ? `Utwórz lub zaktualizuj ${countLabelPl(domainCount, ['grupę', 'grupy', 'grup'])} w bieżącym oknie`
          : `Brak domen z min. ${data.settings.domainGrouping.minTabsPerDomain} kartami w tym oknie`,
      keywords: [
        'group',
        'domain',
        'organize',
        'sort',
        'grupuj',
        'domena',
        'domeny',
        'grupy',
        'porzadkuj',
      ],
      icon: 'folder',
      badge: domainCount > 0 ? String(domainCount) : undefined,
      disabled: domainCount === 0 || busy,
      disabledReason: busy
        ? 'Trwa wykonywanie innej akcji'
        : `Brak domen z min. ${data.settings.domainGrouping.minTabsPerDomain} kartami w tym oknie`,
      run: () => ctx.onGroupByDomain(targetWindowId),
    },
    {
      id: 'ungroup-all',
      label: 'Rozgrupuj wszystkie karty',
      description:
        groupedTabCount > 0
          ? `Usuń z grup ${countLabelPl(groupedTabCount, ['kartę', 'karty', 'kart'])} w bieżącym oknie`
          : 'Brak kart w grupach w bieżącym oknie',
      keywords: ['ungroup', 'flatten', 'rozgrupuj', 'odgrupuj', 'usun grupy'],
      icon: 'ungroup',
      disabled: groupedTabCount === 0 || busy,
      disabledReason: busy ? 'Trwa wykonywanie innej akcji' : 'Brak kart w grupach w tym oknie',
      run: () => ctx.onUngroupAll(targetWindowId),
    },
    {
      id: 'toggle-auto-dedup',
      label: autoEnabled ? 'Wyłącz auto-zamykanie duplikatów' : 'Włącz auto-zamykanie duplikatów',
      description: autoEnabled
        ? 'Przestań automatycznie zamykać nowo otwarte duplikaty'
        : 'Automatycznie zamykaj nowo otwarte duplikaty',
      keywords: ['auto', 'dedup', 'toggle', 'automatycznie', 'auto-zamykanie', 'wlacz', 'wylacz'],
      icon: 'sparkles',
      badge: autoEnabled ? 'Wł.' : 'Wył.',
      run: () => ctx.onToggleAutoDedup(!autoEnabled),
    },
    {
      id: 'side-panel-action',
      label: isSidePanel
        ? isPinnedSidePanel
          ? 'Przywróć popup jako domyślny'
          : 'Ustaw panel boczny jako domyślny'
        : 'Otwórz w panelu bocznym',
      description: isSidePanel
        ? 'Zmień domyślny widok po kliknięciu ikony rozszerzenia'
        : 'Przenieś TabEcho do natywnego panelu bocznego Chrome',
      keywords: ['sidepanel', 'side panel', 'sidebar', 'panel', 'boczny', 'popup', 'przypnij'],
      icon: 'side-panel',
      run: () => ctx.onSidePanelAction(),
    },
    {
      id: 'view-duplicates',
      label: 'Widok: Duplikaty',
      description: `Pokaż grupy duplikatów (${effectiveGroups.length})`,
      keywords: ['view', 'duplicates', 'widok', 'duplikaty', 'pokaz'],
      icon: 'copy',
      badge: view === 'duplicates' ? 'Aktywny' : undefined,
      run: () => ctx.onSwitchView('duplicates'),
    },
    {
      id: 'view-all',
      label: 'Widok: Wszystkie karty',
      description: `Pokaż listę wszystkich otwartych kart (${data.allTabs.length})`,
      keywords: ['view', 'all', 'tabs', 'widok', 'wszystkie', 'karty', 'lista'],
      icon: 'list',
      badge: view === 'all' ? 'Aktywny' : undefined,
      run: () => ctx.onSwitchView('all'),
    },
    {
      id: 'view-history',
      label: 'Widok: Historia zamkniętych',
      description:
        historyTabCount > 0
          ? `Przeglądaj i przywracaj ${countLabelPl(historyTabCount, ['ostatnio zamkniętą kartę', 'ostatnio zamknięte karty', 'ostatnio zamkniętych kart'])}`
          : 'Brak ostatnio zamkniętych kart w tej sesji',
      keywords: ['history', 'recent', 'recently closed', 'undo', 'historia', 'zamkniete', 'cofnij'],
      icon: 'history',
      badge:
        view === 'history' ? 'Aktywny' : historyTabCount > 0 ? String(historyTabCount) : undefined,
      run: () => ctx.onSwitchView('history'),
    },
    {
      id: 'clear-undo-history',
      label: 'Wyczyść historię zamkniętych',
      description:
        historyTabCount > 0
          ? `Usuń wszystkie partie z historii sesji (${countLabelPl(historyTabCount, ['karta', 'karty', 'kart'])})`
          : 'Historia zamkniętych kart jest już pusta',
      keywords: ['clear', 'history', 'undo', 'delete', 'wyczysc', 'historia', 'usun'],
      icon: 'trash',
      tone: 'danger',
      disabled: historyTabCount === 0 || busy,
      disabledReason: busy
        ? 'Trwa wykonywanie innej akcji'
        : 'Historia zamkniętych kart jest pusta',
      run: () => ctx.onClearUndoHistory(),
    },
    {
      id: 'scope-window',
      label: `Zakres: ${SCOPE_LABELS.window}`,
      description: 'Wykrywaj duplikaty tylko w aktywnym oknie',
      keywords: ['scope', 'window', 'zakres', 'biezace', 'okno'],
      icon: 'popup-window',
      badge: data.settings.scope === 'window' ? 'Aktywny' : undefined,
      run: () => ctx.onSetScope('window'),
    },
    {
      id: 'scope-tab-group',
      label: `Zakres: ${SCOPE_LABELS['tab-group']}`,
      description: 'Porównuj karty wyłącznie wewnątrz grup kart',
      keywords: ['scope', 'tab group', 'groups', 'zakres', 'grupy', 'grupach'],
      icon: 'layers',
      badge: data.settings.scope === 'tab-group' ? 'Aktywny' : undefined,
      run: () => ctx.onSetScope('tab-group'),
    },
    {
      id: 'scope-all-windows',
      label: `Zakres: ${SCOPE_LABELS['all-windows']}`,
      description: 'Wykrywaj duplikaty pomiędzy wszystkimi oknami Chrome',
      keywords: ['scope', 'all windows', 'zakres', 'wszystkie', 'okna'],
      icon: 'globe',
      badge: data.settings.scope === 'all-windows' ? 'Aktywny' : undefined,
      run: () => ctx.onSetScope('all-windows'),
    },
    {
      id: 'theme-system',
      label: `Motyw: ${THEME_MODE_LABELS.system}`,
      description: 'Dopasuj wygląd do ustawień systemu operacyjnego',
      keywords: ['theme', 'system', 'auto', 'motyw', 'systemowy', 'wyglad'],
      icon: 'monitor',
      badge: data.settings.theme === 'system' ? 'Aktywny' : undefined,
      run: () => ctx.onSetTheme('system'),
    },
    {
      id: 'theme-light',
      label: `Motyw: ${THEME_MODE_LABELS.light}`,
      description: 'Wymuś jasną kolorystykę interfejsu',
      keywords: ['theme', 'light', 'jasny', 'motyw', 'wyglad'],
      icon: 'sun',
      badge: data.settings.theme === 'light' ? 'Aktywny' : undefined,
      run: () => ctx.onSetTheme('light'),
    },
    {
      id: 'theme-dark',
      label: `Motyw: ${THEME_MODE_LABELS.dark}`,
      description: 'Wymuś ciemną kolorystykę interfejsu',
      keywords: ['theme', 'dark', 'ciemny', 'motyw', 'wyglad', 'night'],
      icon: 'moon',
      badge: data.settings.theme === 'dark' ? 'Aktywny' : undefined,
      run: () => ctx.onSetTheme('dark'),
    },
    {
      id: 'density-comfortable',
      label: `Gęstość: ${DENSITY_MODE_LABELS.comfortable}`,
      description: 'Więcej odstępów i większa czytelność wierszy',
      keywords: ['density', 'comfortable', 'gestosc', 'wygodny', 'widok', 'spacing'],
      icon: 'density-comfortable',
      badge: data.settings.density === 'comfortable' ? 'Aktywny' : undefined,
      run: () => ctx.onSetDensity('comfortable'),
    },
    {
      id: 'density-compact',
      label: `Gęstość: ${DENSITY_MODE_LABELS.compact}`,
      description: 'Więcej kart widocznych jednocześnie na ekranie',
      keywords: ['density', 'compact', 'gestosc', 'kompaktowy', 'ciasny', 'widok'],
      icon: 'density-compact',
      badge: data.settings.density === 'compact' ? 'Aktywny' : undefined,
      run: () => ctx.onSetDensity('compact'),
    },
    {
      id: 'select-all-visible',
      label: selection.allVisibleSelected
        ? 'Odznacz wszystkie widoczne karty'
        : 'Zaznacz wszystkie widoczne karty',
      description:
        uniqueVisibleCount > 0
          ? selection.allVisibleSelected
            ? `Usuń zaznaczenie z ${countLabelPl(uniqueVisibleCount, ['widocznej karty', 'widocznych kart', 'widocznych kart'])}`
            : `Zaznacz ${countLabelPl(uniqueVisibleCount, ['widoczną kartę', 'widoczne karty', 'widocznych kart'])} w tym widoku`
          : 'Brak widocznych kart do zaznaczenia',
      keywords: ['select', 'all', 'check', 'zaznacz', 'wszystkie', 'odznacz', 'bulk'],
      icon: 'check-square',
      shortcutHint: /mac/i.test(navigator.userAgent) ? '⌘A' : 'Ctrl+A',
      disabled: uniqueVisibleCount === 0,
      disabledReason: 'Brak widocznych kart do zaznaczenia',
      run: () => ctx.onToggleSelectAllVisible(),
    },
    {
      id: 'clear-selection',
      label: 'Wyczyść zaznaczenie',
      description: hasSelection
        ? `Odznacz ${countLabelPl(selection.selectedCount, ['zaznaczoną kartę', 'zaznaczone karty', 'zaznaczonych kart'])}`
        : 'Brak zaznaczonych kart',
      keywords: ['clear', 'deselect', 'unselect', 'wyczysc', 'odznacz', 'zaznaczenie'],
      icon: 'x',
      disabled: !hasSelection,
      disabledReason: noSelectionReason,
      run: () => ctx.onClearSelection(),
    },
    {
      id: 'bulk-close-selected',
      label: 'Zamknij zaznaczone karty',
      description: hasSelection
        ? `Zamknij ${countLabelPl(selection.selectedCount, ['zaznaczoną kartę', 'zaznaczone karty', 'zaznaczonych kart'])} z możliwością cofnięcia`
        : noSelectionReason,
      keywords: ['close', 'selected', 'bulk', 'remove', 'zamknij', 'zaznaczone', 'usun', 'masowe'],
      icon: 'trash',
      badge: hasSelection ? String(selection.selectedCount) : undefined,
      tone: 'danger',
      disabled: !hasSelection || busy,
      disabledReason: busy ? 'Trwa wykonywanie innej akcji' : noSelectionReason,
      run: () => ctx.onCloseSelected(),
    },
    {
      id: 'bulk-group-selected',
      label: 'Grupuj zaznaczone karty',
      description: !hasSelection
        ? noSelectionReason
        : selection.groupableCount === 0
          ? 'Przypiętych kart nie można grupować w Chrome'
          : `Utwórz grupę kart (${countLabelPl(selection.groupableCount, ['karta', 'karty', 'kart'])})`,
      keywords: ['group', 'selected', 'bulk', 'grupuj', 'zaznaczone', 'grupa'],
      icon: 'folder',
      badge: selection.groupableCount > 0 ? String(selection.groupableCount) : undefined,
      disabled: !hasSelection || selection.groupableCount === 0 || busy,
      disabledReason: busy
        ? 'Trwa wykonywanie innej akcji'
        : !hasSelection
          ? noSelectionReason
          : 'Przypiętych kart nie można grupować w Chrome',
      run: () => ctx.onGroupSelected(),
    },
    {
      id: 'bulk-pin-selected',
      label: selection.allSelectedPinned ? 'Odepnij zaznaczone karty' : 'Przypnij zaznaczone karty',
      description: hasSelection
        ? selection.allSelectedPinned
          ? `Odepnij ${countLabelPl(selection.selectedCount, ['kartę', 'karty', 'kart'])}`
          : `Przypnij ${countLabelPl(selection.selectedCount, ['kartę', 'karty', 'kart'])}`
        : noSelectionReason,
      keywords: ['pin', 'unpin', 'selected', 'bulk', 'przypnij', 'odepnij', 'zaznaczone'],
      icon: selection.allSelectedPinned ? 'pin-off' : 'pin',
      disabled: !hasSelection || busy,
      disabledReason: busy ? 'Trwa wykonywanie innej akcji' : noSelectionReason,
      run: () => ctx.onTogglePinSelected(),
    },
    {
      id: 'bulk-copy-urls',
      label: 'Kopiuj zaznaczone jako listę URL',
      description: hasSelection
        ? `Skopiuj ${countLabelPl(selection.selectedCount, ['adres URL', 'adresy URL', 'adresów URL'])} do schowka`
        : noSelectionReason,
      keywords: ['copy', 'url', 'links', 'clipboard', 'kopiuj', 'adresy', 'linki', 'schowek'],
      icon: 'link',
      disabled: !hasSelection,
      disabledReason: noSelectionReason,
      run: () => ctx.onCopySelectedUrls(),
    },
    {
      id: 'bulk-copy-markdown',
      label: 'Kopiuj zaznaczone jako Markdown',
      description: hasSelection
        ? `Skopiuj ${countLabelPl(selection.selectedCount, ['kartę', 'karty', 'kart'])} jako listę Markdown`
        : noSelectionReason,
      keywords: ['copy', 'markdown', 'md', 'export', 'kopiuj', 'lista', 'schowek'],
      icon: 'file-text',
      disabled: !hasSelection,
      disabledReason: noSelectionReason,
      run: () => ctx.onCopySelectedMarkdown(),
    },
    {
      id: 'bulk-export-json',
      label: 'Eksportuj zaznaczone jako JSON (.json)',
      description: hasSelection
        ? `Pobierz ${countLabelPl(selection.selectedCount, ['zaznaczoną kartę', 'zaznaczone karty', 'zaznaczonych kart'])} jako plik JSON`
        : noSelectionReason,
      keywords: ['export', 'selected', 'json', 'download', 'eksportuj', 'zaznaczone', 'pobierz'],
      icon: 'file-json',
      disabled: !hasSelection,
      disabledReason: noSelectionReason,
      run: () => ctx.onExportTabs('selected', 'json'),
    },
    {
      id: 'export-tabs-markdown',
      label: 'Eksportuj otwarte karty jako Markdown (.md)',
      description:
        data.allTabs.length > 0
          ? `Pobierz ${countLabelPl(data.allTabs.length, ['otwartą kartę', 'otwarte karty', 'otwartych kart'])} jako plik .md`
          : 'Brak otwartych kart do eksportu',
      keywords: ['export', 'markdown', 'md', 'tabs', 'download', 'eksportuj', 'karty', 'pobierz'],
      icon: 'download',
      disabled: data.allTabs.length === 0,
      disabledReason: 'Brak otwartych kart do eksportu',
      run: () => ctx.onExportTabs('all', 'markdown'),
    },
    {
      id: 'export-tabs-urls',
      label: 'Eksportuj otwarte karty jako listę URL (.txt)',
      description:
        data.allTabs.length > 0
          ? `Pobierz ${countLabelPl(data.allTabs.length, ['adres URL', 'adresy URL', 'adresów URL'])} jako plik .txt`
          : 'Brak otwartych kart do eksportu',
      keywords: ['export', 'url', 'txt', 'links', 'download', 'eksportuj', 'adresy', 'pobierz'],
      icon: 'download',
      disabled: data.allTabs.length === 0,
      disabledReason: 'Brak otwartych kart do eksportu',
      run: () => ctx.onExportTabs('all', 'urls'),
    },
    {
      id: 'export-tabs-json',
      label: 'Eksportuj otwarte karty jako JSON (.json)',
      description:
        data.allTabs.length > 0
          ? `Pobierz ${countLabelPl(data.allTabs.length, ['otwartą kartę', 'otwarte karty', 'otwartych kart'])} jako plik .json`
          : 'Brak otwartych kart do eksportu',
      keywords: ['export', 'json', 'tabs', 'download', 'backup', 'eksportuj', 'karty', 'pobierz'],
      icon: 'file-json',
      disabled: data.allTabs.length === 0,
      disabledReason: 'Brak otwartych kart do eksportu',
      run: () => ctx.onExportTabs('all', 'json'),
    },
    {
      id: 'export-duplicates-markdown',
      label: 'Eksportuj duplikaty jako Markdown (.md)',
      description:
        effectiveGroups.length > 0
          ? `Pobierz ${countLabelPl(effectiveGroups.length, ['grupę duplikatów', 'grupy duplikatów', 'grup duplikatów'])} jako plik .md`
          : 'Brak grup duplikatów do eksportu',
      keywords: ['export', 'duplicates', 'markdown', 'md', 'eksportuj', 'duplikaty', 'pobierz'],
      icon: 'download',
      disabled: effectiveGroups.length === 0,
      disabledReason: 'Brak grup duplikatów do eksportu',
      run: () => ctx.onExportTabs('duplicates', 'markdown'),
    },
    {
      id: 'export-duplicates-json',
      label: 'Eksportuj duplikaty jako JSON (.json)',
      description:
        effectiveGroups.length > 0
          ? `Pobierz ${countLabelPl(effectiveGroups.length, ['grupę duplikatów', 'grupy duplikatów', 'grup duplikatów'])} jako plik .json`
          : 'Brak grup duplikatów do eksportu',
      keywords: ['export', 'duplicates', 'json', 'eksportuj', 'duplikaty', 'pobierz'],
      icon: 'file-json',
      disabled: effectiveGroups.length === 0,
      disabledReason: 'Brak grup duplikatów do eksportu',
      run: () => ctx.onExportTabs('duplicates', 'json'),
    },
    {
      id: 'open-options',
      label: 'Otwórz ustawienia',
      description: 'Konfiguracja reguł dopasowania, wyjątków i whitelisty',
      keywords: [
        'settings',
        'options',
        'preferences',
        'ustawienia',
        'opcje',
        'konfiguracja',
        'whitelist',
      ],
      icon: 'settings',
      run: () => ctx.onOpenOptions(),
    },
  ];
}

export function filterCommands(commands: CommandItem[], rawQuery: string): FilteredCommandItem[] {
  const trimmedStart = rawQuery.trimStart();
  const query = trimmedStart.startsWith('>') ? trimmedStart.slice(1).trimStart() : trimmedStart;
  const prepared = prepareFuzzyQuery(query);

  if (prepared.tokens.length === 0) {
    const enabled = commands.filter((c) => !c.disabled);
    const disabled = commands.filter((c) => c.disabled);
    return [...enabled, ...disabled].map((command) => ({
      command,
      score: 0,
      labelIndices: [],
      descIndices: [],
    }));
  }

  const results: FilteredCommandItem[] = [];
  for (const command of commands) {
    const match = fuzzyMatchFields(prepared, [
      { text: command.label, weight: 1.4 },
      { text: command.keywords.join(' '), weight: 1.1 },
      { text: command.description, weight: 0.9 },
    ]);
    if (!match) continue;

    results.push({
      command,
      score: match.score,
      labelIndices: match.fieldIndices[0] ?? [],
      descIndices: match.fieldIndices[2] ?? [],
    });
  }

  // Always keep actionable commands above disabled ones, then rank by score.
  results.sort((a, b) => {
    const aDisabled = Boolean(a.command.disabled);
    const bDisabled = Boolean(b.command.disabled);
    if (aDisabled !== bDisabled) {
      return aDisabled ? 1 : -1;
    }
    return b.score - a.score;
  });

  return results;
}

export function getDefaultCommandIndex(items: CommandItem[]): number {
  if (items.length === 0) return -1;
  const firstEnabled = items.findIndex((item) => !item.disabled);
  return firstEnabled >= 0 ? firstEnabled : 0;
}

export function getNextCommandIndex(
  items: CommandItem[],
  currentIndex: number,
  direction: 'down' | 'up'
): number {
  if (items.length === 0) return -1;
  const base = currentIndex >= 0 ? currentIndex : getDefaultCommandIndex(items);
  if (direction === 'down') {
    return Math.min(items.length - 1, base + 1);
  }
  return Math.max(0, base - 1);
}
