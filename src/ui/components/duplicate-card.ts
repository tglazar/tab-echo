import { getTabDisplayTitle, type TabFuzzyMatch } from '../../shared/fuzzy';
import { countLabelPl } from '../../shared/pluralize';
import type { DuplicateGroup, TabSnapshot } from '../../shared/types';
import { formatDisplayUrl } from '../../shared/url-normalizer';
import { createButton } from './button';
import { createHighlightedText, el } from './dom';
import { createFavicon, createTabRow } from './tab-row';

export interface DuplicateCardOptions {
  group: DuplicateGroup;
  keeperReason: string;
  showWindowBadge: boolean;
  windowLabels: Map<number, string>;
  cardTitle?: string;
  cardDisplayUrl?: string;
  cardTitleMatchIndices?: number[];
  cardUrlMatchIndices?: number[];
  tabMatches?: Map<number, TabFuzzyMatch>;
  selectedTabIds?: ReadonlySet<number>;
  onHighlight: (group: DuplicateGroup) => void;
  onCloseGroup: (group: DuplicateGroup) => void;
  onSwitchTab: (tab: TabSnapshot) => void;
  onCloseTab: (tab: TabSnapshot) => void;
  onMakeKeeper: (group: DuplicateGroup, tab: TabSnapshot) => void;
  onToggleSelect?: (tab: TabSnapshot, rangeSelect: boolean) => void;
}

export function createDuplicateCard(options: DuplicateCardOptions): HTMLElement {
  const { group } = options;
  const protectedSet = new Set(group.protectedIds);
  const closableCount = group.closableIds.length;
  const isMultiWindow = group.windowIds.length > 1;
  const showWindow = options.showWindowBadge || isMultiWindow;
  const allSameUrl = group.tabs.every((tab) => tab.url === group.tabs[0]?.url);

  const keeperTab = group.tabs.find((tab) => tab.id === group.keeperId) ?? group.tabs[0];
  const cardTitle =
    options.cardTitle ?? (keeperTab ? getTabDisplayTitle(keeperTab) : group.hostname || 'Strona');
  const cardDisplayUrl = options.cardDisplayUrl ?? formatDisplayUrl(group.displayUrl, 68);

  const titleEl = el('h2', { className: 'dup-card__title', title: cardTitle });
  if (options.cardTitleMatchIndices && options.cardTitleMatchIndices.length > 0) {
    titleEl.append(createHighlightedText(cardTitle, options.cardTitleMatchIndices));
  } else {
    titleEl.textContent = cardTitle;
  }

  const urlEl = el('span', { className: 'dup-card__url', title: group.displayUrl });
  if (options.cardUrlMatchIndices && options.cardUrlMatchIndices.length > 0) {
    urlEl.append(createHighlightedText(cardDisplayUrl, options.cardUrlMatchIndices));
  } else {
    urlEl.textContent = cardDisplayUrl;
  }

  const headerLead = el('div', { className: 'dup-card__lead' }, [
    keeperTab ? createFavicon(keeperTab) : null,
    el('div', { className: 'dup-card__meta' }, [
      el('div', { className: 'dup-card__host-row' }, [
        titleEl,
        el('span', {
          className: 'pill pill--danger',
          text: `${group.tabs.length}×`,
          title: `Liczba kopii: ${group.tabs.length}`,
        }),
        group.protectedIds.length > 0
          ? el('span', {
              className: 'pill pill--warning',
              text: `${group.protectedIds.length} chron.`,
              title: 'Karty przypięte lub odtwarzające dźwięk nie będą automatycznie zamknięte',
            })
          : null,
      ]),
      urlEl,
    ]),
  ]);

  const headerActions = el('div', { className: 'dup-card__actions' }, [
    createButton({
      icon: 'highlight',
      iconSize: 14,
      variant: 'bezeled',
      size: 'sm',
      className: 'btn--icon',
      title: isMultiWindow
        ? 'Podświetl duplikaty tej grupy we wszystkich oknach na paskach zakładek'
        : 'Podświetl duplikaty na pasku zakładek Chrome',
      ariaLabel: `Podświetl duplikaty: ${cardTitle}`,
      onClick: () => options.onHighlight(group),
    }),
    createButton({
      label: closableCount > 0 ? `Zamknij ${closableCount}` : 'Chronione',
      icon: closableCount > 0 ? 'trash' : 'shield',
      variant: closableCount > 0 ? 'danger' : 'ghost',
      size: 'sm',
      disabled: closableCount === 0,
      ariaLabel:
        closableCount > 0
          ? `Zamknij ${countLabelPl(closableCount, ['duplikat', 'duplikaty', 'duplikatów'])} dla ${cardTitle}`
          : `Wszystkie pozostałe kopie ${cardTitle} są chronione`,
      title:
        closableCount > 0
          ? `Zamknij ${countLabelPl(closableCount, [
              'nadmiarową kartę',
              'nadmiarowe karty',
              'nadmiarowych kart',
            ])} i zachowaj jedną (${options.keeperReason})`
          : 'Wszystkie pozostałe kopie są chronione (przypięte lub z dźwiękiem)',
      onClick: () => options.onCloseGroup(group),
    }),
  ]);

  const header = el('div', { className: 'dup-card__header' }, [headerLead, headerActions]);

  const list = el(
    'ul',
    { className: 'dup-card__list', attrs: { role: 'list' } },
    group.tabs.map((tab) => {
      const isKeeper = tab.id === group.keeperId;
      const tabMatch = options.tabMatches?.get(tab.id);
      return createTabRow({
        tab,
        isKeeper,
        keeperReason: isKeeper ? options.keeperReason : undefined,
        isProtected: protectedSet.has(tab.id),
        windowLabel: showWindow ? options.windowLabels.get(tab.windowId) : undefined,
        hideUrl: allSameUrl,
        hideFavicon: true,
        selected: options.selectedTabIds?.has(tab.id),
        titleMatchIndices: tabMatch?.titleIndices,
        urlMatchIndices: !allSameUrl ? tabMatch?.urlIndices : undefined,
        onSwitch: options.onSwitchTab,
        onClose: options.onCloseTab,
        onMakeKeeper: !isKeeper ? (target) => options.onMakeKeeper(group, target) : undefined,
        onToggleSelect: options.onToggleSelect,
      });
    })
  );

  return el('article', { className: 'dup-card', attrs: { 'data-group-key': group.key } }, [
    header,
    list,
  ]);
}
