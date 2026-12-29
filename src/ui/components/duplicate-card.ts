import { getTabDisplayTitle, type TabFuzzyMatch } from '../../shared/fuzzy';
import { t, tCount } from '../../shared/i18n';
import type { DuplicateGroup, TabSnapshot } from '../../shared/types';
import { formatDisplayUrl, isGroupableHttpUrl } from '../../shared/url-normalizer';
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
  matchedTabIds?: ReadonlySet<number>;
  selectedTabIds?: ReadonlySet<number>;
  domainClosableCount?: number;
  domainProtectedCount?: number;
  busy?: boolean;
  onHighlight: (group: DuplicateGroup) => void;
  onCloseGroup: (group: DuplicateGroup) => void;
  onIgnoreGroup?: (group: DuplicateGroup) => void;
  onCloseDomain?: (domain: string) => void;
  onSwitchTab: (tab: TabSnapshot) => void;
  onCloseTab: (tab: TabSnapshot) => void;
  onDiscardTab?: (tab: TabSnapshot) => void;
  onCopyTabUrl?: (tab: TabSnapshot) => void;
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
    options.cardTitle ??
    (keeperTab ? getTabDisplayTitle(keeperTab) : group.hostname || t('common.page'));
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
          title: t('card.copyCountTitle', { count: group.tabs.length }),
        }),
        group.protectedIds.length > 0
          ? el('span', {
              className: 'pill pill--warning',
              text: t('card.protectedPill', { count: group.protectedIds.length }),
              title: t('card.protectedPillTitle'),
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
      title: isMultiWindow ? t('card.highlightMultiTitle') : t('card.highlightTitle'),
      ariaLabel: t('card.highlightAria', { title: cardTitle }),
      onClick: () => options.onHighlight(group),
    }),
    createButton({
      label:
        closableCount > 0
          ? t('card.closeLabel', { count: closableCount })
          : t('card.protectedLabel'),
      icon: closableCount > 0 ? 'trash' : 'shield',
      variant: closableCount > 0 ? 'danger' : 'ghost',
      size: 'sm',
      disabled: closableCount === 0,
      ariaLabel:
        closableCount > 0
          ? t('card.closeAria', {
              count: tCount(closableCount, 'duplicate'),
              title: cardTitle,
            })
          : t('card.protectedAria', { title: cardTitle }),
      title:
        closableCount > 0
          ? t('card.closeTitle', {
              count: tCount(closableCount, 'extraTab'),
              reason: options.keeperReason,
            })
          : t('card.protectedTitle'),
      onClick: () => options.onCloseGroup(group),
    }),
  ]);

  const header = el('div', { className: 'dup-card__header' }, [headerLead, headerActions]);

  const quickButtons: HTMLElement[] = [];
  if (options.onIgnoreGroup) {
    quickButtons.push(
      createButton({
        label: t('card.ignoreGroupLabel'),
        icon: 'eye-off',
        iconSize: 12,
        variant: 'ghost',
        size: 'xs',
        className: 'dup-card__quick-btn',
        disabled: options.busy,
        title: t('card.ignoreGroupTitle'),
        ariaLabel: t('card.ignoreGroupAria', { title: cardTitle }),
        onClick: () => options.onIgnoreGroup?.(group),
      })
    );
  }
  if (options.onCloseDomain && group.hostname && keeperTab && isGroupableHttpUrl(keeperTab.url)) {
    const domainClosable = options.domainClosableCount ?? 0;
    const domainProtected = options.domainProtectedCount ?? 0;
    const closeDomainBtn = createButton({
      label: t('card.closeDomainLabel', { domain: group.hostname, count: domainClosable }),
      icon: 'globe-x',
      iconSize: 12,
      variant: 'ghost',
      size: 'xs',
      className:
        domainClosable > 0
          ? 'dup-card__quick-btn dup-card__quick-btn--domain dup-card__quick-btn--danger'
          : 'dup-card__quick-btn dup-card__quick-btn--domain',
      disabled: options.busy || domainClosable === 0,
      title:
        domainClosable === 0
          ? t('card.closeDomainDisabledTitle', {
              domain: group.hostname,
              protected: domainProtected,
            })
          : domainProtected > 0
            ? t('card.closeDomainTitleProtected', {
                domain: group.hostname,
                count: tCount(domainClosable, 'tab'),
                protected: domainProtected,
              })
            : t('card.closeDomainTitle', {
                domain: group.hostname,
                count: tCount(domainClosable, 'tab'),
              }),
      ariaLabel:
        domainClosable === 0
          ? t('card.closeDomainDisabledAria', { domain: group.hostname })
          : t('card.closeDomainAria', {
              domain: group.hostname,
              count: tCount(domainClosable, 'tab'),
            }),
      onClick: () => options.onCloseDomain?.(group.hostname),
    });
    quickButtons.push(closeDomainBtn);
  }

  const quickBar =
    quickButtons.length > 0 ? el('div', { className: 'dup-card__quick-bar' }, quickButtons) : null;

  const list = el(
    'ul',
    { className: 'dup-card__list', attrs: { role: 'list' } },
    group.tabs.map((tab) => {
      const isKeeper = tab.id === group.keeperId;
      const tabMatch = options.tabMatches?.get(tab.id);
      const row = createTabRow({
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
        onDiscard: options.onDiscardTab,
        onCopyUrl: options.onCopyTabUrl,
        onMakeKeeper: !isKeeper ? (target) => options.onMakeKeeper(group, target) : undefined,
        onToggleSelect: options.onToggleSelect,
      });
      if (options.matchedTabIds && !options.matchedTabIds.has(tab.id)) {
        row.classList.add('tab-row--filter-muted');
      }
      return row;
    })
  );

  return el('article', { className: 'dup-card', attrs: { 'data-group-key': group.key } }, [
    header,
    quickBar,
    list,
  ]);
}
