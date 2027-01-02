import { afterEach, beforeEach, describe, expect, it, vi } from 'vite-plus/test';
import {
  buildCommands,
  extractCommandQuery,
  filterCommands,
  getDefaultCommandIndex,
  getNextCommandIndex,
  isCommandQuery,
  type CommandContext,
} from '../src/popup/commands';
import { isTextEntryElement } from '../src/popup/keyboard';
import { createInitialUiState, getVisibleTabIds } from '../src/popup/state';
import { setLocale } from '../src/shared/i18n';
import { DEFAULT_SETTINGS } from '../src/shared/settings';
import {
  WINDOW_ID_NONE,
  type DuplicateGroup,
  type PopupStatePayload,
  type TabSnapshot,
} from '../src/shared/types';

function makeTab(overrides: Partial<TabSnapshot> & { id: number; url: string }): TabSnapshot {
  return {
    windowId: 1,
    index: overrides.id,
    title: `Tab ${overrides.id}`,
    active: false,
    pinned: false,
    audible: false,
    groupId: -1,
    ...overrides,
  };
}

function makeContext(overrides?: Partial<CommandContext>): CommandContext {
  const tabs = [
    makeTab({ id: 1, url: 'https://github.com/a', active: true }),
    makeTab({ id: 2, url: 'https://github.com/a' }),
    makeTab({ id: 3, url: 'https://github.com/b', groupId: 10 }),
  ];
  const group: DuplicateGroup = {
    key: 'https://github.com/a',
    displayUrl: 'https://github.com/a',
    hostname: 'github.com',
    tabs: [tabs[0]!, tabs[1]!],
    keeperId: 1,
    closableIds: [2],
    protectedIds: [],
    windowIds: [1],
  };

  const data: PopupStatePayload = {
    settings: structuredClone(DEFAULT_SETTINGS),
    currentWindowId: 1,
    activeTabId: 1,
    groups: [group],
    totalDuplicateCount: 1,
    allWindowsDuplicateCount: 1,
    allTabs: tabs,
    undoBatches: [
      {
        id: 'batch-1',
        createdAt: 1000,
        source: 'duplicates',
        tabs: [
          {
            id: 'batch-1:0',
            url: 'https://one.example/',
            windowId: 1,
            index: 0,
            pinned: false,
            groupId: -1,
          },
          {
            id: 'batch-1:1',
            url: 'https://two.example/',
            windowId: 1,
            index: 1,
            pinned: false,
            groupId: -1,
          },
        ],
      },
    ],
  };

  return {
    data,
    effectiveGroups: [group],
    selectedTabIds: new Set(),
    visibleTabIds: [1, 2, 3],
    isSidePanel: false,
    view: 'duplicates',
    busy: false,
    onCloseAll: vi.fn(),
    onHighlightActiveDuplicates: vi.fn(),
    onRestoreIgnoredGroups: vi.fn(),
    onCloseDomain: vi.fn(),
    onRestoreUndo: vi.fn(),
    onGroupByDomain: vi.fn(),
    onUngroupAll: vi.fn(),
    onToggleAutoDedup: vi.fn(),
    onToggleSkipAlreadyOpen: vi.fn(),
    onToggleLazyRestore: vi.fn(),
    onSetScope: vi.fn(),
    onSwitchView: vi.fn(),
    onViewSavedSessions: vi.fn(),
    onCaptureSnapshot: vi.fn(),
    onViewSnapshots: vi.fn(),
    onRestoreLatestSnapshot: vi.fn(),
    onToggleAutoSnapshots: vi.fn(),
    onApplySearchFilter: vi.fn(),
    onSidePanelAction: vi.fn(),
    onSetLanguage: vi.fn(),
    onSetTheme: vi.fn(),
    onSetDensity: vi.fn(),
    onOpenOptions: vi.fn(),
    onToggleSelectAllVisible: vi.fn(),
    onClearSelection: vi.fn(),
    onCloseSelected: vi.fn(),
    onSaveAndCloseSelected: vi.fn(),
    onSaveWindowSession: vi.fn(),
    onReplaceWindowWithSession: vi.fn(),
    onTogglePinSavedSession: vi.fn(),
    onStartRenameWindow: vi.fn(),
    onClearWindowName: vi.fn(),
    onSortWindowTabs: vi.fn(),
    onDiscardSelected: vi.fn(),
    onDiscardInactiveTabs: vi.fn(),
    onOpenStalePreset: vi.fn(),
    onSleepStaleTabs: vi.fn(),
    onSaveAndCloseStaleTabs: vi.fn(),
    onCloseStaleTabs: vi.fn(),
    onGroupSelected: vi.fn(),
    onMoveSelectedToNewWindow: vi.fn(),
    onTogglePinSelected: vi.fn(),
    onCopySelectedUrls: vi.fn(),
    onCopySelectedMarkdown: vi.fn(),
    onExportTabs: vi.fn(),
    onExportSessions: vi.fn(),
    onImportSessions: vi.fn(),
    onClearUndoHistory: vi.fn(),
    ...overrides,
  };
}

describe('command query parsing', () => {
  it('accepts only > prefix and leaves URL path searches alone', () => {
    expect(isCommandQuery('>')).toBe(true);
    expect(isCommandQuery('  >zamknij')).toBe(true);
    expect(isCommandQuery('">foo"')).toBe(false);
    expect(isCommandQuery('/pulls')).toBe(false);
    expect(isCommandQuery('/settings')).toBe(false);
    expect(isCommandQuery('  /api')).toBe(false);
    expect(isCommandQuery('github')).toBe(false);
    expect(isCommandQuery('')).toBe(false);
  });

  it('extracts trimmed command query text', () => {
    expect(extractCommandQuery('>  zamknij duplikaty  ')).toBe('zamknij duplikaty');
    expect(extractCommandQuery('>')).toBe('');
  });
});

describe('buildCommands', () => {
  beforeEach(() => {
    setLocale('pl');
  });

  afterEach(() => {
    setLocale('en');
  });

  it('enables actions when duplicates, active group, grouped tabs, and undo batch exist', () => {
    const ctx = makeContext();
    const commands = buildCommands(ctx);
    const byId = new Map(commands.map((c) => [c.id, c]));

    expect(byId.get('close-duplicates')?.disabled).toBe(false);
    expect(byId.get('close-duplicates')?.badge).toBe('1');
    expect(byId.get('highlight-current-duplicates')?.disabled).toBe(false);
    expect(byId.get('undo-last-close')?.disabled).toBe(false);
    expect(byId.get('undo-last-close')?.badge).toBe('2 karty');
    expect(byId.get('ungroup-all')?.disabled).toBe(false);
    expect(byId.get('side-panel-action')?.label).toBe('Otwórz w panelu bocznym');
    expect(byId.get('view-duplicates')?.icon).toBe('copy');
    expect(byId.get('view-all')?.icon).toBe('list');
    expect(byId.get('scope-window')?.icon).toBe('popup-window');
    expect(byId.get('scope-tab-group')?.icon).toBe('layers');
    expect(byId.get('scope-all-windows')?.icon).toBe('globe');
    expect(byId.get('scope-window')?.badge).toBe('Aktywny');
    expect(byId.get('theme-system')?.badge).toBe('Aktywny');
    expect(byId.get('language-system')?.badge).toBe('Aktywny');
    expect(byId.get('language-en')?.badge).toBeUndefined();
    expect(byId.get('language-pl')?.badge).toBeUndefined();
    expect(byId.get('density-comfortable')?.badge).toBe('Aktywny');
    expect(byId.get('density-compact')?.badge).toBeUndefined();
    expect(byId.get('view-history')?.disabled).toBeFalsy();
    expect(byId.get('clear-undo-history')?.disabled).toBe(false);
    expect(byId.get('export-tabs-markdown')?.disabled).toBe(false);
    expect(byId.get('export-tabs-urls')?.disabled).toBe(false);
    expect(byId.get('export-tabs-json')?.disabled).toBe(false);
    expect(byId.get('export-duplicates-markdown')?.disabled).toBe(false);
    expect(byId.get('export-duplicates-json')?.disabled).toBe(false);
    expect(byId.get('bulk-export-json')?.disabled).toBe(true);
  });

  it('disables contextual actions when unavailable and updates side panel label', () => {
    const ctx = makeContext({
      isSidePanel: true,
      effectiveGroups: [],
    });
    ctx.data.groups = [];
    ctx.data.totalDuplicateCount = 0;
    ctx.data.undoBatches = [];
    ctx.data.allTabs = [makeTab({ id: 1, url: 'https://example.com', active: true, groupId: -1 })];
    ctx.data.settings.openSurface = 'sidepanel';

    const byId = new Map(buildCommands(ctx).map((c) => [c.id, c]));

    expect(byId.get('close-duplicates')?.disabled).toBe(true);
    expect(byId.get('highlight-current-duplicates')?.disabled).toBe(true);
    expect(byId.get('undo-last-close')?.disabled).toBe(true);
    expect(byId.get('clear-undo-history')?.disabled).toBe(true);
    expect(byId.get('export-duplicates-markdown')?.disabled).toBe(true);
    expect(byId.get('export-duplicates-json')?.disabled).toBe(true);
    expect(byId.get('ungroup-all')?.disabled).toBe(true);
    expect(byId.get('side-panel-action')?.label).toBe('Przywróć popup jako domyślny');
  });

  it('enables and adapts bulk selection commands based on selected tabs', () => {
    const ctxEmpty = makeContext({ selectedTabIds: new Set() });
    const emptyMap = new Map(buildCommands(ctxEmpty).map((c) => [c.id, c]));
    expect(emptyMap.get('select-all-visible')?.disabled).toBe(false);
    expect(emptyMap.get('clear-selection')?.disabled).toBe(true);
    expect(emptyMap.get('bulk-close-selected')?.disabled).toBe(true);
    expect(emptyMap.get('bulk-group-selected')?.disabled).toBe(true);
    expect(emptyMap.get('bulk-pin-selected')?.label).toBe('Przypnij zaznaczone karty');
    expect(emptyMap.get('bulk-copy-urls')?.disabled).toBe(true);
    expect(emptyMap.get('bulk-copy-markdown')?.disabled).toBe(true);

    // Pinned-only selection disables grouping and switches pin label to unpin
    const ctxPinned = makeContext({ selectedTabIds: new Set([1]) });
    ctxPinned.data.allTabs[0]!.pinned = true;
    const pinnedMap = new Map(buildCommands(ctxPinned).map((c) => [c.id, c]));
    expect(pinnedMap.get('bulk-close-selected')?.disabled).toBe(false);
    expect(pinnedMap.get('bulk-group-selected')?.disabled).toBe(true);
    expect(pinnedMap.get('bulk-pin-selected')?.label).toBe('Odepnij zaznaczone karty');
    expect(pinnedMap.get('bulk-pin-selected')?.icon).toBe('pin-off');
    expect(pinnedMap.get('bulk-copy-urls')?.disabled).toBe(false);
    expect(pinnedMap.get('bulk-copy-markdown')?.disabled).toBe(false);
  });

  it('renders localized English command labels and badgeTone metadata', () => {
    setLocale('en');
    const byId = new Map(buildCommands(makeContext()).map((c) => [c.id, c]));
    expect(byId.get('side-panel-action')?.label).toBe('Open in Side Panel');
    expect(byId.get('undo-last-close')?.badge).toBe('2 tabs');
    expect(byId.get('scope-window')?.badge).toBe('Active');
    expect(byId.get('scope-window')?.badgeTone).toBe('brand');
    expect(byId.get('language-system')?.badgeTone).toBe('brand');
    expect(byId.get('close-duplicates')?.badgeTone).toBe('danger');
  });
});

describe('filterCommands', () => {
  beforeEach(() => {
    setLocale('pl');
  });

  afterEach(() => {
    setLocale('en');
  });

  it('partitions enabled commands before disabled ones for empty query', () => {
    const ctx = makeContext({ effectiveGroups: [] });
    ctx.data.groups = [];
    ctx.data.totalDuplicateCount = 0;
    ctx.data.undoBatches = [];
    ctx.data.allTabs = [makeTab({ id: 1, url: 'https://example.com', active: true, groupId: -1 })];

    const commands = buildCommands(ctx);
    const filtered = filterCommands(commands, '>');
    expect(filtered.length).toBe(commands.length);
    expect(filtered[0]?.command.disabled).toBeFalsy();

    const firstDisabledIdx = filtered.findIndex((item) => item.command.disabled);
    expect(firstDisabledIdx).toBeGreaterThan(0);
    expect(filtered.slice(firstDisabledIdx).every((item) => item.command.disabled)).toBe(true);
  });

  it('keeps enabled matches above disabled matches even on filtered queries', () => {
    const ctx = makeContext({ effectiveGroups: [] });
    ctx.data.groups = [];
    ctx.data.totalDuplicateCount = 0;
    ctx.data.allTabs = [makeTab({ id: 1, url: 'https://example.com', active: true, groupId: -1 })];

    const filtered = filterCommands(buildCommands(ctx), '>duplikat');
    expect(filtered.length).toBeGreaterThan(1);
    const firstDisabledIdx = filtered.findIndex((item) => item.command.disabled);
    if (firstDisabledIdx !== -1) {
      expect(filtered.slice(0, firstDisabledIdx).every((r) => !r.command.disabled)).toBe(true);
      expect(filtered.slice(firstDisabledIdx).every((r) => r.command.disabled)).toBe(true);
    }
  });

  it('matches Polish commands without diacritics, English keywords, and cross-field highlighting', () => {
    const commands = buildCommands(makeContext());

    const polishClose = filterCommands(commands, '>zamknij');
    expect(polishClose[0]?.command.id).toBe('close-duplicates');

    const polishUngroup = filterCommands(commands, '>rozgrupuj');
    expect(polishUngroup[0]?.command.id).toBe('ungroup-all');

    const polishPanel = filterCommands(commands, '>panel');
    expect(polishPanel.some((r) => r.command.id === 'side-panel-action')).toBe(true);

    const engDark = filterCommands(commands, '>dark');
    expect(engDark[0]?.command.id).toBe('theme-dark');

    const densityCompact = filterCommands(commands, '>kompakt');
    expect(densityCompact[0]?.command.id).toBe('density-compact');

    const densityEn = filterCommands(commands, '>density');
    expect(densityEn.some((r) => r.command.id === 'density-compact')).toBe(true);

    const engUndo = filterCommands(commands, '>undo');
    expect(engUndo[0]?.command.id).toBe('undo-last-close');

    const bulkCopy = filterCommands(
      buildCommands(makeContext({ selectedTabIds: new Set([1, 2]) })),
      '>markdown'
    );
    expect(bulkCopy[0]?.command.id).toBe('bulk-copy-markdown');

    const crossField = filterCommands(commands, '>motyw ciemny');
    expect(crossField[0]?.command.id).toBe('theme-dark');
    const labelText = crossField[0]!.command.label;
    expect(crossField[0]!.labelIndices.map((i) => labelText[i]).join('')).toBe('MotywCiemny');
  });

  it('supports quoted exact-phrase matching without fuzzy fallback in command palette', () => {
    const commands = buildCommands(makeContext());

    const exactPhrase = filterCommands(commands, '>"wszystkie duplikaty"');
    expect(exactPhrase[0]?.command.id).toBe('close-duplicates');
    const closeLabel = exactPhrase[0]!.command.label;
    expect(exactPhrase[0]!.labelIndices.map((i) => closeLabel[i]).join('')).toBe(
      'wszystkie duplikaty'
    );

    expect(filterCommands(commands, '>"zmknj"')).toEqual([]);
    expect(filterCommands(commands, '>"')).toHaveLength(commands.length);
    expect(filterCommands(commands, '>""')).toHaveLength(commands.length);

    const custom = [
      {
        id: 'no-space',
        label: 'wszystkox',
        description: '',
        keywords: [],
        icon: 'copy' as const,
        run: vi.fn(),
      },
      {
        id: 'with-space',
        label: 'wszystko y',
        description: '',
        keywords: [],
        icon: 'copy' as const,
        run: vi.fn(),
      },
    ];
    expect(filterCommands(custom, '>"wszystko ').map((r) => r.command.id)).toEqual(['with-space']);
  });
});

describe('command navigation helpers', () => {
  it('picks first enabled command as default and advances immediately on ArrowDown', () => {
    const items = [
      {
        id: 'a',
        label: 'A',
        description: '',
        keywords: [],
        icon: 'copy' as const,
        disabled: true,
        run: vi.fn(),
      },
      { id: 'b', label: 'B', description: '', keywords: [], icon: 'list' as const, run: vi.fn() },
      { id: 'c', label: 'C', description: '', keywords: [], icon: 'globe' as const, run: vi.fn() },
    ];

    expect(getDefaultCommandIndex(items)).toBe(1);
    expect(getNextCommandIndex(items, -1, 'down')).toBe(2);
    expect(getNextCommandIndex(items, 2, 'down')).toBe(2);
    expect(getNextCommandIndex(items, -1, 'up')).toBe(0);
    expect(getNextCommandIndex(items, 0, 'up')).toBe(0);
  });

  it('handles empty and all-disabled lists safely', () => {
    expect(getDefaultCommandIndex([])).toBe(-1);
    expect(getNextCommandIndex([], -1, 'down')).toBe(-1);
    expect(
      getDefaultCommandIndex([
        {
          id: 'only',
          label: 'Only',
          description: '',
          keywords: [],
          icon: 'copy',
          disabled: true,
          run: vi.fn(),
        },
      ])
    ).toBe(0);
  });
});

describe('command palette selection integration & keyboard guards', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('keeps select-all-visible enabled when visibleTabIds comes from getVisibleTabIds during > query', () => {
    const baseCtx = makeContext();
    const ui = createInitialUiState();
    ui.data = baseCtx.data;
    ui.view = 'all';
    ui.query = '>';

    const visibleTabIds = getVisibleTabIds(ui, baseCtx.effectiveGroups);
    expect(visibleTabIds).toEqual([1, 2, 3]);

    const byId = new Map(buildCommands(makeContext({ visibleTabIds })).map((c) => [c.id, c]));
    expect(byId.get('select-all-visible')?.disabled).toBe(false);
  });

  it('treats only text entry elements as typing targets in isTextEntryElement', () => {
    class MockHTMLElement {
      isContentEditable = false;
    }
    class MockHTMLTextAreaElement extends MockHTMLElement {}
    class MockHTMLInputElement extends MockHTMLElement {
      type: string;
      constructor(type: string) {
        super();
        this.type = type;
      }
    }

    vi.stubGlobal('HTMLElement', MockHTMLElement);
    vi.stubGlobal('HTMLTextAreaElement', MockHTMLTextAreaElement);
    vi.stubGlobal('HTMLInputElement', MockHTMLInputElement);

    expect(isTextEntryElement(new MockHTMLInputElement('search') as unknown as Element)).toBe(true);
    expect(isTextEntryElement(new MockHTMLInputElement('text') as unknown as Element)).toBe(true);
    expect(isTextEntryElement(new MockHTMLTextAreaElement() as unknown as Element)).toBe(true);

    const editable = new MockHTMLElement();
    editable.isContentEditable = true;
    expect(isTextEntryElement(editable as unknown as Element)).toBe(true);

    expect(isTextEntryElement(new MockHTMLInputElement('checkbox') as unknown as Element)).toBe(
      false
    );
    expect(isTextEntryElement(new MockHTMLInputElement('radio') as unknown as Element)).toBe(false);
    expect(isTextEntryElement(new MockHTMLElement() as unknown as Element)).toBe(false);
    expect(isTextEntryElement(null)).toBe(false);
  });

  it('wires view-saved, save-close-selected, and save-window-session commands', () => {
    const onViewSavedSessions = vi.fn();
    const onSaveAndCloseSelected = vi.fn();
    const onSaveWindowSession = vi.fn();

    const base = makeContext({
      selectedTabIds: new Set([1, 2]),
      onViewSavedSessions,
      onSaveAndCloseSelected,
      onSaveWindowSession,
    });
    base.data.savedSessions = [
      {
        id: 's1',
        title: 'Work',
        createdAt: 1000,
        updatedAt: 1000,
        tabs: [{ id: 's1:0', url: 'https://a.example/', pinned: false }],
      },
    ];

    const byId = new Map(buildCommands(base).map((c) => [c.id, c]));
    const viewSaved = byId.get('view-saved');
    const saveSelected = byId.get('save-close-selected');
    const saveWindow = byId.get('save-window-session');

    expect(viewSaved?.badge).toBe('1');
    expect(saveSelected?.disabled).toBe(false);
    expect(saveWindow?.disabled).toBe(false);

    viewSaved?.run();
    saveSelected?.run();
    saveWindow?.run();

    expect(onViewSavedSessions).toHaveBeenCalledOnce();
    expect(onSaveAndCloseSelected).toHaveBeenCalledOnce();
    expect(onSaveWindowSession).toHaveBeenCalledWith(1);

    // Without selection, save-close-selected is disabled; incognito-only window disables both save commands.
    const incognitoCtx = makeContext({ selectedTabIds: new Set([1]) });
    incognitoCtx.data.allTabs = incognitoCtx.data.allTabs.map((t) => ({ ...t, incognito: true }));
    const incById = new Map(buildCommands(incognitoCtx).map((c) => [c.id, c]));
    expect(incById.get('save-close-selected')?.disabled).toBe(true);
    expect(incById.get('save-window-session')?.disabled).toBe(true);

    // Verify Polish and English count = 1 grammar.
    setLocale('pl');
    const plCtx = makeContext({ selectedTabIds: new Set([1]) });
    plCtx.data.savedSessions = base.data.savedSessions;
    const plById = new Map(buildCommands(plCtx).map((c) => [c.id, c]));
    expect(plById.get('view-saved')?.description).toBe('Przeglądaj i otwieraj 1 zapisaną sesję');
    expect(plById.get('save-close-selected')?.description).toBe(
      'Zapisz lokalnie i zamknij 1 zaznaczoną kartę'
    );

    setLocale('en');
    const enCtx = makeContext({ selectedTabIds: new Set([1]) });
    const enById = new Map(buildCommands(enCtx).map((c) => [c.id, c]));
    expect(enById.get('save-close-selected')?.description).toBe(
      'Save and close 1 selected tab locally'
    );
  });

  it('wires search filter commands with counts, disabled states, and localized Polish grammar', () => {
    const onApplySearchFilter = vi.fn();
    const staleTime = Date.now() - 10 * 86_400_000;
    const ctx = makeContext({ onApplySearchFilter });
    ctx.data.allTabs = [
      makeTab({ id: 1, url: 'https://a.example/', pinned: true, lastAccessed: staleTime }),
      makeTab({ id: 2, url: 'https://b.example/', audible: true, lastAccessed: 0 }),
      makeTab({ id: 3, url: 'https://c.example/', discarded: true, lastAccessed: staleTime }),
      makeTab({ id: 4, url: 'https://active-old.example/', active: true, lastAccessed: staleTime }),
    ];

    setLocale('en');
    const byId = new Map(buildCommands(ctx).map((c) => [c.id, c]));
    expect(byId.get('filter-pinned')?.badge).toBe('1');
    expect(byId.get('filter-audible')?.badge).toBe('1');
    expect(byId.get('filter-discarded')?.badge).toBe('1');
    expect(byId.get('filter-stale')?.badge).toBe('2');

    byId.get('filter-pinned')?.run();
    byId.get('filter-audible')?.run();
    byId.get('filter-discarded')?.run();
    byId.get('filter-stale')?.run();
    expect(onApplySearchFilter).toHaveBeenNthCalledWith(1, 'is:pinned');
    expect(onApplySearchFilter).toHaveBeenNthCalledWith(2, 'is:audible');
    expect(onApplySearchFilter).toHaveBeenNthCalledWith(3, 'is:discarded');
    expect(onApplySearchFilter).toHaveBeenNthCalledWith(4, 'older:7d');

    setLocale('pl');
    const plById = new Map(buildCommands(ctx).map((c) => [c.id, c]));
    expect(plById.get('filter-pinned')?.description).toBe('Pokaż przypięte (1 karta)');
    expect(plById.get('filter-audible')?.description).toBe('Pokaż z dźwiękiem (1 karta)');
    expect(plById.get('filter-discarded')?.description).toBe('Pokaż uśpione (1 karta)');
    expect(plById.get('filter-stale')?.description).toBe('Pokaż nieaktywne > 7 dni (2 karty)');

    const emptyCtx = makeContext();
    emptyCtx.data.allTabs = [
      makeTab({ id: 1, url: 'https://a.example/', lastAccessed: Date.now() }),
    ];
    const emptyById = new Map(buildCommands(emptyCtx).map((c) => [c.id, c]));
    expect(emptyById.get('filter-pinned')?.disabled).toBe(true);
    expect(emptyById.get('filter-audible')?.disabled).toBe(true);
    expect(emptyById.get('filter-discarded')?.disabled).toBe(true);
    expect(emptyById.get('filter-stale')?.disabled).toBe(true);
  });

  it('configures bulk-discard-selected and discard-inactive-tabs commands and supports EN/PL search', () => {
    const onDiscardSelected = vi.fn();
    const onDiscardInactiveTabs = vi.fn();

    const baseTabs = [
      makeTab({ id: 1, url: 'https://active.example/', active: true }),
      makeTab({ id: 2, url: 'https://discarded.example/', discarded: true }),
      makeTab({ id: 3, url: 'https://pinned.example/', pinned: true }),
      makeTab({ id: 4, url: 'https://audible.example/', audible: true }),
      makeTab({ id: 5, url: 'https://split.example/', splitViewId: 2 }),
      makeTab({ id: 6, url: 'https://idle-a.example/' }),
      makeTab({ id: 7, url: 'https://idle-b.example/' }),
    ];

    const makeDiscardCtx = (selected: number[]) => {
      const ctx = makeContext({
        selectedTabIds: new Set(selected),
        visibleTabIds: baseTabs.map((t) => t.id),
        onDiscardSelected,
        onDiscardInactiveTabs,
      });
      ctx.data.allTabs = baseTabs;
      return ctx;
    };

    // Empty selection disables bulk-discard-selected; inactive count skips active, discarded, and protected tabs.
    setLocale('en');
    const emptyById = new Map(buildCommands(makeDiscardCtx([])).map((c) => [c.id, c]));
    expect(emptyById.get('bulk-discard-selected')?.disabled).toBe(true);
    expect(emptyById.get('discard-inactive-tabs')?.disabled).toBe(false);
    expect(emptyById.get('discard-inactive-tabs')?.badge).toBe('2');
    emptyById.get('discard-inactive-tabs')?.run();
    expect(onDiscardInactiveTabs).toHaveBeenCalledWith(1);

    // Active-only selection
    const activeById = new Map(buildCommands(makeDiscardCtx([1])).map((c) => [c.id, c]));
    expect(activeById.get('bulk-discard-selected')?.disabled).toBe(true);
    expect(activeById.get('bulk-discard-selected')?.description).toBe(
      'Active tabs cannot be put to sleep'
    );

    // Discarded-only selection
    const discardedById = new Map(buildCommands(makeDiscardCtx([2])).map((c) => [c.id, c]));
    expect(discardedById.get('bulk-discard-selected')?.disabled).toBe(true);
    expect(discardedById.get('bulk-discard-selected')?.description).toBe(
      'Selected tabs are already sleeping'
    );

    // Mixed active + discarded selection
    const mixedUnavailable = new Map(buildCommands(makeDiscardCtx([1, 2])).map((c) => [c.id, c]));
    expect(mixedUnavailable.get('bulk-discard-selected')?.disabled).toBe(true);
    expect(mixedUnavailable.get('bulk-discard-selected')?.description).toBe(
      'Active or already sleeping tabs cannot be put to sleep'
    );

    // Discardable selection enables command and runs handler
    const discardable = new Map(buildCommands(makeDiscardCtx([1, 6, 7])).map((c) => [c.id, c]));
    expect(discardable.get('bulk-discard-selected')?.disabled).toBe(false);
    expect(discardable.get('bulk-discard-selected')?.badge).toBe('2');
    discardable.get('bulk-discard-selected')?.run();
    expect(onDiscardSelected).toHaveBeenCalledTimes(1);

    // Fuzzy search works in EN
    const enMatches = filterCommands(buildCommands(makeDiscardCtx([6])), '>sleep').map(
      (item) => item.command.id
    );
    expect(enMatches).toContain('discard-inactive-tabs');
    expect(enMatches).toContain('bulk-discard-selected');

    // Fuzzy search works in PL
    setLocale('pl');
    const plMatches = filterCommands(buildCommands(makeDiscardCtx([6])), '>uspij').map(
      (item) => item.command.id
    );
    expect(plMatches).toContain('discard-inactive-tabs');
    expect(plMatches).toContain('bulk-discard-selected');

    // Disable protectPinned & protectSplitView -> inactive count grows
    const unprotectedCtx = makeDiscardCtx([]);
    unprotectedCtx.data.settings.protectPinned = false;
    unprotectedCtx.data.settings.protectSplitView = false;
    const unprotectedById = new Map(buildCommands(unprotectedCtx).map((c) => [c.id, c]));
    expect(unprotectedById.get('discard-inactive-tabs')?.badge).toBe('4');

    // Polish plurals (1 kartę, 2 karty, 5 kart) and >free / >zwolnij keywords
    setLocale('en');
    const enFree = filterCommands(buildCommands(makeDiscardCtx([6])), '>free').map(
      (item) => item.command.id
    );
    expect(enFree).toContain('discard-inactive-tabs');
    expect(enFree).toContain('bulk-discard-selected');

    setLocale('pl');
    const plZwolnij = filterCommands(buildCommands(makeDiscardCtx([6])), '>zwolnij').map(
      (item) => item.command.id
    );
    expect(plZwolnij).toContain('discard-inactive-tabs');
    expect(plZwolnij).toContain('bulk-discard-selected');

    const plOne = new Map(buildCommands(makeDiscardCtx([6])).map((c) => [c.id, c]));
    expect(plOne.get('bulk-discard-selected')?.description).toBe(
      'Uśpij 1 kartę, aby zwolnić pamięć RAM'
    );
    const plTwo = new Map(buildCommands(makeDiscardCtx([6, 7])).map((c) => [c.id, c]));
    expect(plTwo.get('bulk-discard-selected')?.description).toBe(
      'Uśpij 2 karty, aby zwolnić pamięć RAM'
    );
    expect(plTwo.get('discard-inactive-tabs')?.description).toBe(
      'Uśpij 2 karty (pomija aktywne i chronione)'
    );

    const fiveTabs = [
      makeTab({ id: 1, url: 'https://a.example/' }),
      makeTab({ id: 2, url: 'https://b.example/' }),
      makeTab({ id: 3, url: 'https://c.example/' }),
      makeTab({ id: 4, url: 'https://d.example/' }),
      makeTab({ id: 5, url: 'https://e.example/' }),
    ];
    const fiveCtx = makeContext({
      selectedTabIds: new Set([1, 2, 3, 4, 5]),
      visibleTabIds: [1, 2, 3, 4, 5],
    });
    fiveCtx.data.allTabs = fiveTabs;
    const plFive = new Map(buildCommands(fiveCtx).map((c) => [c.id, c]));
    expect(plFive.get('bulk-discard-selected')?.description).toBe(
      'Uśpij 5 kart, aby zwolnić pamięć RAM'
    );

    // busy: true disables both commands with cmd.reason.busy
    setLocale('en');
    const busyCtx = makeDiscardCtx([6]);
    busyCtx.busy = true;
    const busyById = new Map(buildCommands(busyCtx).map((c) => [c.id, c]));
    expect(busyById.get('discard-inactive-tabs')?.disabled).toBe(true);
    expect(busyById.get('discard-inactive-tabs')?.disabledReason).toBe(
      'Another action is in progress'
    );
    expect(busyById.get('bulk-discard-selected')?.disabled).toBe(true);
    expect(busyById.get('bulk-discard-selected')?.disabledReason).toBe(
      'Another action is in progress'
    );

    // Empty inactiveDiscardableCount disables discard-inactive-tabs
    const noneInactiveCtx = makeContext();
    noneInactiveCtx.data.allTabs = [
      makeTab({ id: 1, url: 'https://active.example/', active: true }),
      makeTab({ id: 2, url: 'https://pinned.example/', pinned: true }),
    ];
    const noneInactiveById = new Map(buildCommands(noneInactiveCtx).map((c) => [c.id, c]));
    expect(noneInactiveById.get('discard-inactive-tabs')?.disabled).toBe(true);
    expect(noneInactiveById.get('discard-inactive-tabs')?.disabledReason).toBe(
      'No inactive tabs to put to sleep'
    );

    // WINDOW_ID_NONE passes undefined windowId to onDiscardInactiveTabs
    const noWinCb = vi.fn();
    const noWinCtx = makeDiscardCtx([]);
    noWinCtx.data.currentWindowId = WINDOW_ID_NONE;
    noWinCtx.onDiscardInactiveTabs = noWinCb;
    const noWinById = new Map(buildCommands(noWinCtx).map((c) => [c.id, c]));
    noWinById.get('discard-inactive-tabs')?.run();
    expect(noWinCb).toHaveBeenCalledWith(undefined);
  });

  it('wires toggle-skip-open-on-restore command with badge state, run(), and EN/PL search', () => {
    const onToggleSkipAlreadyOpen = vi.fn();

    setLocale('en');
    const onCtx = makeContext({ onToggleSkipAlreadyOpen });
    onCtx.data.settings.skipAlreadyOpenOnRestore = true;
    const onCmd = new Map(buildCommands(onCtx).map((c) => [c.id, c])).get(
      'toggle-skip-open-on-restore'
    );
    expect(onCmd?.badge).toBe('On');
    expect(onCmd?.badgeTone).toBe('brand');
    onCmd?.run();
    expect(onToggleSkipAlreadyOpen).toHaveBeenCalledWith(false);

    const enMatch = filterCommands(buildCommands(onCtx), '>skip open').map((r) => r.command.id);
    expect(enMatch).toContain('toggle-skip-open-on-restore');

    setLocale('pl');
    const offCtx = makeContext({ onToggleSkipAlreadyOpen });
    offCtx.data.settings.skipAlreadyOpenOnRestore = false;
    const offCmd = new Map(buildCommands(offCtx).map((c) => [c.id, c])).get(
      'toggle-skip-open-on-restore'
    );
    expect(offCmd?.badge).toBe('Wył.');
    expect(offCmd?.badgeTone).toBe('neutral');
    offCmd?.run();
    expect(onToggleSkipAlreadyOpen).toHaveBeenCalledWith(true);

    const plMatch = filterCommands(buildCommands(offCtx), '>pomin otwarte').map(
      (r) => r.command.id
    );
    expect(plMatch).toContain('toggle-skip-open-on-restore');
  });

  it('wires toggle-lazy-restore command with badge state, run(), and EN/PL search', () => {
    const onToggleLazyRestore = vi.fn();

    setLocale('en');
    const onCtx = makeContext({ onToggleLazyRestore });
    onCtx.data.settings.lazyRestoreOnLargeSessions = true;
    const onCmd = new Map(buildCommands(onCtx).map((c) => [c.id, c])).get('toggle-lazy-restore');
    expect(onCmd?.badge).toBe('On');
    expect(onCmd?.badgeTone).toBe('brand');
    onCmd?.run();
    expect(onToggleLazyRestore).toHaveBeenCalledWith(false);

    const enMatch = filterCommands(buildCommands(onCtx), '>lazy restore').map((r) => r.command.id);
    expect(enMatch).toContain('toggle-lazy-restore');

    setLocale('pl');
    const offCtx = makeContext({ onToggleLazyRestore });
    offCtx.data.settings.lazyRestoreOnLargeSessions = false;
    const offCmd = new Map(buildCommands(offCtx).map((c) => [c.id, c])).get('toggle-lazy-restore');
    expect(offCmd?.badge).toBe('Wył.');
    expect(offCmd?.badgeTone).toBe('neutral');
    offCmd?.run();
    expect(onToggleLazyRestore).toHaveBeenCalledWith(true);

    const plMatch = filterCommands(buildCommands(offCtx), '>leniwe').map((r) => r.command.id);
    expect(plMatch).toContain('toggle-lazy-restore');
  });

  it('wires saved session export & import commands with disabled states and EN/PL fuzzy search', () => {
    const onExportSessions = vi.fn();
    const onImportSessions = vi.fn();

    const emptyCtx = makeContext({ onExportSessions, onImportSessions });
    emptyCtx.data.savedSessions = [];
    const emptyById = new Map(buildCommands(emptyCtx).map((c) => [c.id, c]));
    expect(emptyById.get('export-sessions-json')?.disabled).toBe(true);
    expect(emptyById.get('export-sessions-onetab')?.disabled).toBe(true);
    expect(emptyById.get('export-sessions-urls')?.disabled).toBe(true);
    expect(emptyById.get('import-sessions')?.disabled).toBe(false);

    const ctx = makeContext({ onExportSessions, onImportSessions, isSidePanel: true });
    ctx.data.savedSessions = [
      {
        id: 's1',
        title: 'Work',
        createdAt: 1000,
        updatedAt: 1000,
        tabs: [{ id: 's1:0', url: 'https://a.example/', pinned: false }],
      },
    ];
    const byId = new Map(buildCommands(ctx).map((c) => [c.id, c]));
    expect(byId.get('export-sessions-json')?.disabled).toBe(false);
    expect(byId.get('export-sessions-onetab')?.disabled).toBe(false);
    expect(byId.get('export-sessions-urls')?.disabled).toBe(false);
    expect(byId.get('import-sessions')?.disabled).toBe(false);

    byId.get('export-sessions-json')?.run();
    byId.get('export-sessions-onetab')?.run();
    byId.get('export-sessions-urls')?.run();
    byId.get('import-sessions')?.run();
    expect(onExportSessions).toHaveBeenNthCalledWith(1, 'json');
    expect(onExportSessions).toHaveBeenNthCalledWith(2, 'onetab');
    expect(onExportSessions).toHaveBeenNthCalledWith(3, 'urls');
    expect(onImportSessions).toHaveBeenCalledTimes(1);

    setLocale('en');
    const enOneTab = filterCommands(buildCommands(ctx), '>onetab').map((r) => r.command.id);
    expect(enOneTab).toContain('export-sessions-onetab');
    expect(enOneTab).toContain('import-sessions');

    const enPopupCtx = makeContext({ isSidePanel: false });
    const enPopupById = new Map(buildCommands(enPopupCtx).map((c) => [c.id, c]));
    expect(enPopupById.get('import-sessions')?.description).toContain('Settings');

    setLocale('pl');
    const plImport = filterCommands(buildCommands(ctx), '>importuj sesje').map((r) => r.command.id);
    expect(plImport[0]).toBe('import-sessions');
    const plById = new Map(buildCommands(ctx).map((c) => [c.id, c]));
    expect(plById.get('export-sessions-json')?.description).toBe(
      'Pobierz 1 zapisaną sesję jako pełną kopię zapasową'
    );
    expect(plById.get('export-sessions-urls')?.description).toBe(
      'Pobierz adresy URL z 1 zapisanej sesji'
    );
    ctx.data.savedSessions.push({
      id: 's2',
      title: 'Personal',
      createdAt: 2000,
      updatedAt: 2000,
      tabs: [{ id: 's2:0', url: 'https://b.example/', pinned: false }],
    });
    const plTwoById = new Map(buildCommands(ctx).map((c) => [c.id, c]));
    expect(plTwoById.get('export-sessions-urls')?.description).toBe(
      'Pobierz adresy URL z 2 zapisanych sesji'
    );
  });

  it('wires view-stale, stale-sleep, stale-save-close, and stale-close commands with Incognito and protection guards', () => {
    const onOpenStalePreset = vi.fn();
    const onSleepStaleTabs = vi.fn();
    const onSaveAndCloseStaleTabs = vi.fn();
    const onCloseStaleTabs = vi.fn();
    const now = Date.now();
    const oldTs = now - 10 * 86_400_000;
    const veryOldTs = now - 40 * 86_400_000;

    const ctx = makeContext({
      staleThresholdDays: 7,
      onOpenStalePreset,
      onSleepStaleTabs,
      onSaveAndCloseStaleTabs,
      onCloseStaleTabs,
    });
    ctx.data.allTabs = [
      makeTab({ id: 1, url: 'https://active.example/', active: true, lastAccessed: veryOldTs }),
      makeTab({ id: 2, url: 'https://old.example/', lastAccessed: oldTs }),
      makeTab({ id: 3, url: 'https://sleeping.example/', discarded: true, lastAccessed: oldTs }),
      makeTab({ id: 4, url: 'https://pinned.example/', pinned: true, lastAccessed: oldTs }),
      makeTab({ id: 5, url: 'https://secret.example/', incognito: true, lastAccessed: oldTs }),
    ];

    setLocale('en');
    const byId = new Map(buildCommands(ctx).map((c) => [c.id, c]));
    expect(byId.get('view-stale')?.badge).toBe('4');
    expect(byId.get('stale-sleep')?.badge).toBe('2');
    expect(byId.get('stale-save-close')?.badge).toBe('2');
    expect(byId.get('stale-close')?.badge).toBe('3');

    byId.get('view-stale')?.run();
    byId.get('stale-sleep')?.run();
    byId.get('stale-save-close')?.run();
    byId.get('stale-close')?.run();

    expect(onOpenStalePreset).toHaveBeenCalledWith(7);
    expect(onSleepStaleTabs).toHaveBeenCalledWith([2, 5]);
    expect(onSaveAndCloseStaleTabs).toHaveBeenCalledWith([2, 3], 7);
    expect(onCloseStaleTabs).toHaveBeenCalledWith([2, 3, 5]);

    const activePresetCtx = makeContext({
      staleThresholdDays: 7,
      hasActiveStalePreset: true,
      view: 'all',
    });
    expect(
      new Map(buildCommands(activePresetCtx).map((c) => [c.id, c])).get('view-stale')?.badge
    ).toBe('Active');

    // Incognito-only stale tab disables stale-save-close with specific reason
    const incCtx = makeContext({ staleThresholdDays: 7 });
    incCtx.data.allTabs = [
      makeTab({ id: 9, url: 'https://secret.example/', incognito: true, lastAccessed: oldTs }),
    ];
    const incById = new Map(buildCommands(incCtx).map((c) => [c.id, c]));
    expect(incById.get('stale-save-close')?.disabled).toBe(true);
    expect(incById.get('stale-save-close')?.disabledReason).toBe(
      'Incognito tabs are never saved to sessions'
    );

    // Threshold 30d yields 0 stale tabs (active tab is excluded)
    const ctx30 = makeContext({ staleThresholdDays: 30 });
    ctx30.data.allTabs = ctx.data.allTabs;
    const byId30 = new Map(buildCommands(ctx30).map((c) => [c.id, c]));
    expect(byId30.get('stale-sleep')?.disabled).toBe(true);
    expect(byId30.get('stale-save-close')?.disabled).toBe(true);
    expect(byId30.get('stale-close')?.disabled).toBe(true);

    // Polish fuzzy search and grammar
    setLocale('pl');
    const plMatches = filterCommands(buildCommands(ctx), '>stare').map((r) => r.command.id);
    expect(plMatches).toContain('view-stale');
    expect(plMatches).toContain('stale-sleep');
    expect(plMatches).toContain('stale-save-close');
    expect(plMatches).toContain('stale-close');
    const plById = new Map(buildCommands(ctx).map((c) => [c.id, c]));
    expect(plById.get('view-stale')?.description).toBe('Nieaktywne 7+ dni: 4 karty');
    expect(plById.get('stale-sleep')?.description).toBe('Uśpij 2 karty (nieużywane 7+ dni)');
  });

  it('exposes restore-ignored-groups and close-active-domain commands with EN/PL labels', () => {
    const onRestoreIgnoredGroups = vi.fn();
    const onCloseDomain = vi.fn();

    const emptyCtx = makeContext({ onRestoreIgnoredGroups, onCloseDomain });
    const emptyById = new Map(buildCommands(emptyCtx).map((c) => [c.id, c]));
    expect(emptyById.get('restore-ignored-groups')?.disabled).toBe(true);
    expect(emptyById.get('close-active-domain')?.disabled).toBe(false);
    expect(emptyById.get('close-active-domain')?.badge).toBe('3');

    emptyById.get('close-active-domain')?.run();
    expect(onCloseDomain).toHaveBeenCalledWith('github.com');

    const ctx = makeContext({ onRestoreIgnoredGroups, onCloseDomain });
    ctx.data.ignoredGroups = [
      {
        key: 'w:1|https://github.com/a',
        displayUrl: 'https://github.com/a',
        hostname: 'github.com',
        createdAt: 1000,
      },
    ];
    setLocale('en');
    const enById = new Map(buildCommands(ctx).map((c) => [c.id, c]));
    expect(enById.get('restore-ignored-groups')?.disabled).toBe(false);
    expect(enById.get('restore-ignored-groups')?.badge).toBe('1');
    enById.get('restore-ignored-groups')?.run();
    expect(onRestoreIgnoredGroups).toHaveBeenCalledTimes(1);

    setLocale('pl');
    const plById = new Map(buildCommands(ctx).map((c) => [c.id, c]));
    expect(plById.get('restore-ignored-groups')?.description).toBe(
      'Pokaż ponownie 1 ignorowaną grupę z tej sesji'
    );
    expect(plById.get('close-active-domain')?.label).toBe('Zamknij wszystkie karty z github.com');

    // Non-HTTP(S) active tab disables close-active-domain
    const fileCtx = makeContext({ onRestoreIgnoredGroups, onCloseDomain });
    fileCtx.data.allTabs = [
      makeTab({ id: 50, url: 'file:///Users/me/doc.html', active: true }),
      makeTab({ id: 51, url: 'file:///Users/me/other.html' }),
    ];
    fileCtx.data.activeTabId = 50;
    const fileById = new Map(buildCommands(fileCtx).map((c) => [c.id, c]));
    expect(fileById.get('close-active-domain')?.disabled).toBe(true);
  });

  it('exposes crash backup snapshot commands with badges, disabled states, and EN/PL keywords', () => {
    const onCaptureSnapshot = vi.fn();
    const onViewSnapshots = vi.fn();
    const onRestoreLatestSnapshot = vi.fn();
    const onToggleAutoSnapshots = vi.fn();

    const emptyCtx = makeContext({
      onCaptureSnapshot,
      onViewSnapshots,
      onRestoreLatestSnapshot,
      onToggleAutoSnapshots,
    });
    emptyCtx.data.autoSnapshots = [];
    emptyCtx.data.settings.autoSnapshot.enabled = false;
    emptyCtx.data.settings.autoSnapshot.intervalMinutes = 30;

    setLocale('en');
    const emptyById = new Map(buildCommands(emptyCtx).map((c) => [c.id, c]));
    expect(emptyById.get('take-snapshot')?.disabled).toBe(false);
    // Outside scope='all-windows', badge is omitted so it doesn't mislead about global normal windows
    expect(emptyById.get('take-snapshot')?.badge).toBeUndefined();
    expect(emptyById.get('view-snapshots')?.disabled).toBeFalsy();
    expect(emptyById.get('view-snapshots')?.badge).toBeUndefined();
    expect(emptyById.get('restore-latest-snapshot')?.disabled).toBe(true);
    expect(emptyById.get('toggle-auto-snapshots')?.badge).toBe('Off');
    expect(emptyById.get('toggle-auto-snapshots')?.label).toBe('Enable auto-snapshots');

    emptyById.get('take-snapshot')?.run();
    emptyById.get('view-snapshots')?.run();
    emptyById.get('toggle-auto-snapshots')?.run();
    expect(onCaptureSnapshot).toHaveBeenCalledTimes(1);
    expect(onViewSnapshots).toHaveBeenCalledTimes(1);
    expect(onToggleAutoSnapshots).toHaveBeenCalledWith(true);

    // In all-windows scope (non-Incognito), badge reflects savable normal tabs and disables when 0
    const allWinCtx = makeContext({
      onCaptureSnapshot,
      onViewSnapshots,
      onRestoreLatestSnapshot,
      onToggleAutoSnapshots,
    });
    allWinCtx.data.settings.scope = 'all-windows';
    expect(
      new Map(buildCommands(allWinCtx).map((c) => [c.id, c])).get('take-snapshot')?.badge
    ).toBe('3');
    allWinCtx.data.allTabs = [makeTab({ id: 10, url: 'chrome://newtab/', active: true })];
    expect(
      new Map(buildCommands(allWinCtx).map((c) => [c.id, c])).get('take-snapshot')?.disabled
    ).toBe(true);

    // Incognito window does NOT falsely disable take-snapshot (normal windows can still exist)
    const incCtx = makeContext({
      onCaptureSnapshot,
      onViewSnapshots,
      onRestoreLatestSnapshot,
      onToggleAutoSnapshots,
    });
    incCtx.data.allTabs = [
      makeTab({ id: 9, url: 'https://secret.example/', incognito: true, active: true }),
    ];
    expect(
      new Map(buildCommands(incCtx).map((c) => [c.id, c])).get('take-snapshot')?.disabled
    ).toBe(false);

    // Populated snapshots & enabled auto-backup
    const populatedCtx = makeContext({
      view: 'saved',
      savedSubView: 'snapshots',
      onCaptureSnapshot,
      onViewSnapshots,
      onRestoreLatestSnapshot,
      onToggleAutoSnapshots,
    });
    populatedCtx.data.settings.autoSnapshot.enabled = true;
    populatedCtx.data.autoSnapshots = [
      {
        id: 'snap-1',
        createdAt: Date.now() - 60_000,
        reason: 'auto',
        signature: 'sig-1',
        windowCount: 2,
        tabCount: 4,
        windows: [
          {
            tabs: [
              { id: 'snap-1:w0:0', url: 'https://a.example/', title: 'A', pinned: false },
              { id: 'snap-1:w0:1', url: 'https://b.example/', title: 'B', pinned: false },
            ],
          },
          {
            tabs: [
              { id: 'snap-1:w1:0', url: 'https://c.example/', title: 'C', pinned: false },
              { id: 'snap-1:w1:1', url: 'https://d.example/', title: 'D', pinned: false },
            ],
          },
        ],
      },
    ];

    setLocale('pl');
    const plCommands = buildCommands(populatedCtx);
    const plById = new Map(plCommands.map((c) => [c.id, c]));
    expect(plById.get('view-snapshots')?.badge).toBe('Aktywny');
    expect(plById.get('view-saved')?.badge).toBeUndefined();
    expect(plById.get('restore-latest-snapshot')?.disabled).toBe(false);
    expect(plById.get('restore-latest-snapshot')?.badge).toBe('4');
    expect(plById.get('toggle-auto-snapshots')?.badge).toBe('Wł.');
    expect(plById.get('toggle-auto-snapshots')?.label).toBe('Wyłącz automatyczne snapshoty');

    plById.get('restore-latest-snapshot')?.run();
    plById.get('toggle-auto-snapshots')?.run();
    expect(onRestoreLatestSnapshot).toHaveBeenCalledTimes(1);
    expect(onToggleAutoSnapshots).toHaveBeenCalledWith(false);

    // Searchable via EN and PL keywords
    for (const kw of ['snapshot', 'backup', 'crash', 'recovery', 'kopia', 'awaria', 'migawka']) {
      const matchedIds = filterCommands(plCommands, `>${kw}`).map((r) => r.command.id);
      expect(matchedIds).toContain('take-snapshot');
      expect(matchedIds).toContain('view-snapshots');
      expect(matchedIds).toContain('restore-latest-snapshot');
      expect(matchedIds).toContain('toggle-auto-snapshots');
    }
  });

  it('targets the newest session by createdAt in pin-latest-session command', () => {
    setLocale('en');
    const onTogglePinSavedSession = vi.fn();

    const emptyCmd = buildCommands(makeContext({ onTogglePinSavedSession })).find(
      (c) => c.id === 'pin-latest-session'
    );
    expect(emptyCmd?.disabled).toBe(true);

    const ctx = makeContext({ onTogglePinSavedSession });
    // Older pinned session is placed at index 0, newer unpinned at index 1
    ctx.data.savedSessions = [
      {
        id: 'old-pinned',
        title: 'Old Pinned',
        createdAt: 1000,
        updatedAt: 1000,
        pinned: true,
        tabs: [{ id: 't1', url: 'https://old.example/', pinned: false }],
      },
      {
        id: 'newest-unpinned',
        title: 'Newest Unpinned',
        createdAt: 5000,
        updatedAt: 5000,
        tabs: [{ id: 't2', url: 'https://new.example/', pinned: false }],
      },
    ];

    const pinCmd = buildCommands(ctx).find((c) => c.id === 'pin-latest-session');
    expect(pinCmd?.disabled).toBe(false);
    expect(pinCmd?.label).toBe('Pin latest saved session');
    expect(pinCmd?.description).toContain('Newest Unpinned');
    pinCmd?.run();
    expect(onTogglePinSavedSession).toHaveBeenCalledWith('newest-unpinned', true);

    // When newest session is already pinned, offer Unpin
    ctx.data.savedSessions[1]!.pinned = true;
    const unpinCmd = buildCommands(ctx).find((c) => c.id === 'pin-latest-session');
    expect(unpinCmd?.label).toBe('Unpin latest saved session');
    unpinCmd?.run();
    expect(onTogglePinSavedSession).toHaveBeenCalledWith('newest-unpinned', false);
  });

  it('exposes rename-current-window and clear-window-name commands with state guards', () => {
    setLocale('en');
    const onStartRenameWindow = vi.fn();
    const onClearWindowName = vi.fn();

    const unnamedCtx = makeContext({ onStartRenameWindow, onClearWindowName });
    const unnamedCmds = buildCommands(unnamedCtx);
    const renameCmd = unnamedCmds.find((c) => c.id === 'rename-current-window');
    const clearUnnamedCmd = unnamedCmds.find((c) => c.id === 'clear-window-name');
    expect(renameCmd?.disabled).toBe(false);
    expect(clearUnnamedCmd?.disabled).toBe(true);
    renameCmd?.run();
    expect(onStartRenameWindow).toHaveBeenCalledWith(1);

    const namedCtx = makeContext({ onStartRenameWindow, onClearWindowName });
    namedCtx.data.windowNames = { 1: 'Sprint Review' };
    const namedCmds = buildCommands(namedCtx);
    const renameNamed = namedCmds.find((c) => c.id === 'rename-current-window');
    const clearNamed = namedCmds.find((c) => c.id === 'clear-window-name');
    expect(renameNamed?.description).toContain('Sprint Review');
    expect(clearNamed?.disabled).toBe(false);
    clearNamed?.run();
    expect(onClearWindowName).toHaveBeenCalledWith(1);
  });

  it('exposes replace-window-with-session command and disables it in incognito windows', () => {
    setLocale('en');
    const onReplaceWindowWithSession = vi.fn();

    const normalCtx = makeContext({ onReplaceWindowWithSession });
    const replaceCmd = buildCommands(normalCtx).find((c) => c.id === 'replace-window-with-session');
    expect(replaceCmd?.disabled).toBe(false);
    replaceCmd?.run();
    expect(onReplaceWindowWithSession).toHaveBeenCalledWith(1);

    const incCtx = makeContext({ onReplaceWindowWithSession });
    incCtx.data.allTabs = incCtx.data.allTabs.map((t) => ({ ...t, incognito: true }));
    const incCmd = buildCommands(incCtx).find((c) => c.id === 'replace-window-with-session');
    expect(incCmd?.disabled).toBe(true);
  });

  it('exposes bulk-move-new-window command when tabs are selected', () => {
    setLocale('en');
    const onMoveSelectedToNewWindow = vi.fn();

    const emptyCmd = buildCommands(makeContext({ onMoveSelectedToNewWindow })).find(
      (c) => c.id === 'bulk-move-new-window'
    );
    expect(emptyCmd?.disabled).toBe(true);

    const selCmd = buildCommands(
      makeContext({ selectedTabIds: new Set([1, 2]), onMoveSelectedToNewWindow })
    ).find((c) => c.id === 'bulk-move-new-window');
    expect(selCmd?.disabled).toBe(false);
    selCmd?.run();
    expect(onMoveSelectedToNewWindow).toHaveBeenCalledTimes(1);
  });

  it('exposes all four sort-window-* commands and passes expected sort options', () => {
    setLocale('en');
    const onSortWindowTabs = vi.fn();
    const ctx = makeContext({ onSortWindowTabs });
    const cmds = buildCommands(ctx);

    const byId = new Map(cmds.map((c) => [c.id, c]));
    byId.get('sort-window-domain')?.run();
    byId.get('sort-window-title')?.run();
    byId.get('sort-window-recent')?.run();
    byId.get('sort-window-oldest')?.run();

    expect(onSortWindowTabs).toHaveBeenNthCalledWith(1, 1, 'domain', 'asc');
    expect(onSortWindowTabs).toHaveBeenNthCalledWith(2, 1, 'title', 'asc');
    expect(onSortWindowTabs).toHaveBeenNthCalledWith(3, 1, 'lastAccessed', 'desc');
    expect(onSortWindowTabs).toHaveBeenNthCalledWith(4, 1, 'lastAccessed', 'asc');

    // Disabled when fewer than 2 unpinned tabs exist
    const pinnedCtx = makeContext({ onSortWindowTabs });
    pinnedCtx.data.allTabs = [makeTab({ id: 1, url: 'https://only.example/', pinned: true })];
    expect(buildCommands(pinnedCtx).find((c) => c.id === 'sort-window-domain')?.disabled).toBe(
      true
    );
  });
});
