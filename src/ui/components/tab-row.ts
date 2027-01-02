import { isInSplitView } from '../../shared/dedup';
import { getTabDisplayTitle } from '../../shared/fuzzy';
import { t } from '../../shared/i18n';
import { isTabDiscardable } from '../../shared/selection';
import type { TabSnapshot } from '../../shared/types';
import { extractHostname, formatDisplayUrl } from '../../shared/url-normalizer';
import { createButton } from './button';
import { createHighlightedText, createIcon, el } from './dom';

export interface TabRowOptions {
  tab: TabSnapshot;
  isKeeper?: boolean;
  keeperReason?: string;
  isProtected?: boolean;
  duplicateCount?: number;
  windowLabel?: string;
  agePill?: { label: string; title: string };
  hideUrl?: boolean;
  hideFavicon?: boolean;
  selected?: boolean;
  titleMatchIndices?: number[];
  urlMatchIndices?: number[];
  onSwitch: (tab: TabSnapshot) => void;
  onClose: (tab: TabSnapshot) => void;
  onDiscard?: (tab: TabSnapshot) => void;
  onCopyUrl?: (tab: TabSnapshot) => void;
  onMakeKeeper?: (tab: TabSnapshot) => void;
  onToggleSelect?: (tab: TabSnapshot, rangeSelect: boolean) => void;
}

export function createFavicon(tab: TabSnapshot): HTMLElement {
  const wrap = el('span', { className: 'tab-row__favicon-wrap' });
  const host = extractHostname(tab.url);
  const letter = (host || tab.title || '?').charAt(0).toUpperCase();
  const statusBadge = tab.discarded
    ? el(
        'span',
        {
          className: 'tab-row__status-badge tab-row__status-badge--sleeping',
          title: t('tab.discardedTitle'),
          attrs: { 'aria-hidden': 'true' },
        },
        [createIcon('moon', 9)]
      )
    : tab.frozen
      ? el(
          'span',
          {
            className: 'tab-row__status-badge tab-row__status-badge--frozen',
            title: t('tab.frozenTitle'),
            attrs: { 'aria-hidden': 'true' },
          },
          [createIcon('snowflake', 9)]
        )
      : null;

  const fallback = () => {
    const children: HTMLElement[] = [
      el('span', { className: 'tab-row__favicon-fallback', text: letter }),
    ];
    if (statusBadge) children.push(statusBadge);
    wrap.replaceChildren(...children);
  };

  if (
    tab.favIconUrl &&
    (tab.favIconUrl.startsWith('http://') ||
      tab.favIconUrl.startsWith('https://') ||
      tab.favIconUrl.startsWith('data:image/'))
  ) {
    const img = el('img', {
      className: 'tab-row__favicon',
      attrs: { src: tab.favIconUrl, alt: '', loading: 'lazy', decoding: 'async' },
    });
    img.addEventListener('error', fallback, { once: true });
    wrap.append(img);
    if (statusBadge) wrap.append(statusBadge);
  } else {
    fallback();
  }

  return wrap;
}

function createIndexMarker(tab: TabSnapshot, isKeeper?: boolean): HTMLElement {
  const cls = ['tab-row__index'];
  if (isKeeper) cls.push('tab-row__index--keeper');
  else if (tab.active) cls.push('tab-row__index--active');

  return el(
    'span',
    { className: cls.join(' '), title: t('tab.indexTitle', { index: tab.index + 1 }) },
    [
      el('span', { className: 'tab-row__index-dot', attrs: { 'aria-hidden': 'true' } }),
      el('span', { text: `${tab.index + 1}` }),
    ]
  );
}

export function createTabRow(options: TabRowOptions): HTMLElement {
  const { tab } = options;
  const titleText = getTabDisplayTitle(tab);
  const displayUrl = formatDisplayUrl(tab.url, 60);

  const metaItems: HTMLElement[] = [];
  if (tab.active) {
    metaItems.push(
      el('span', {
        className: 'tab-row__meta-item tab-row__meta-item--brand',
        text: t('tab.active'),
      })
    );
  }
  if (options.isKeeper) {
    metaItems.push(
      el('span', {
        className: 'tab-row__meta-item tab-row__meta-item--success',
        text: t('tab.keep'),
        title: options.keeperReason
          ? t('tab.keepTitleWithReason', { reason: options.keeperReason })
          : t('tab.keepTitleDefault'),
      })
    );
  }
  if (tab.pinned) {
    metaItems.push(
      el('span', {
        className: 'tab-row__meta-item tab-row__meta-item--warning',
        text: t('tab.pinned'),
      })
    );
  }
  if (tab.audible) {
    metaItems.push(
      el('span', {
        className: 'tab-row__meta-item tab-row__meta-item--warning',
        text: t('tab.audible'),
      })
    );
  }
  if (isInSplitView(tab)) {
    metaItems.push(
      el('span', {
        className: 'tab-row__meta-item tab-row__meta-item--warning',
        text: t('tab.splitView'),
      })
    );
  }
  if (options.isProtected && !tab.pinned && !tab.audible && !isInSplitView(tab)) {
    metaItems.push(
      el('span', {
        className: 'tab-row__meta-item',
        text: t('tab.protected'),
      })
    );
  }
  if (tab.discarded) {
    metaItems.push(
      el(
        'span',
        {
          className: 'tab-row__meta-item tab-row__meta-item--sleeping',
          title: t('tab.discardedTitle'),
        },
        [createIcon('moon', 10), el('span', { text: t('tab.discarded') })]
      )
    );
  } else if (tab.frozen) {
    metaItems.push(
      el(
        'span',
        {
          className: 'tab-row__meta-item tab-row__meta-item--frozen',
          title: t('tab.frozenTitle'),
        },
        [createIcon('snowflake', 10), el('span', { text: t('tab.frozen') })]
      )
    );
  }
  if (options.duplicateCount && options.duplicateCount > 1) {
    metaItems.push(
      el('span', {
        className: 'tab-row__meta-item tab-row__meta-item--danger',
        text: `×${options.duplicateCount}`,
        title: t('tab.dupCountTitle', { count: options.duplicateCount }),
      })
    );
  }
  if (options.agePill) {
    metaItems.push(
      el(
        'span',
        {
          className: 'tab-row__meta-item tab-row__meta-item--age',
          title: options.agePill.title,
        },
        [createIcon('clock', 10), el('span', { text: options.agePill.label })]
      )
    );
  }
  if (options.windowLabel) {
    metaItems.push(
      el('span', {
        className: 'tab-row__meta-item tab-row__meta-item--window',
        title: options.windowLabel,
        text: options.windowLabel,
      })
    );
  }

  const titleEl = el('span', { className: 'tab-row__title' });
  if (options.titleMatchIndices && options.titleMatchIndices.length > 0) {
    titleEl.append(createHighlightedText(titleText, options.titleMatchIndices));
  } else {
    titleEl.textContent = titleText;
  }

  const metaId = metaItems.length > 0 ? `tab-row-meta-${tab.id}` : undefined;
  const sublineChildren: HTMLElement[] = [];
  if (!options.hideUrl) {
    const urlEl = el('span', { className: 'tab-row__url' });
    if (options.urlMatchIndices && options.urlMatchIndices.length > 0) {
      urlEl.append(createHighlightedText(displayUrl, options.urlMatchIndices));
    } else {
      urlEl.textContent = displayUrl;
    }
    sublineChildren.push(urlEl);
  }
  if (metaItems.length > 0) {
    sublineChildren.push(el('span', { id: metaId, className: 'tab-row__meta' }, metaItems));
  }

  const contentChildren: HTMLElement[] = [
    el('span', { className: 'tab-row__title-line' }, [titleEl]),
  ];
  if (sublineChildren.length > 0) {
    contentChildren.push(el('span', { className: 'tab-row__subline' }, sublineChildren));
  }

  const selectedSr = options.onToggleSelect
    ? el('span', {
        className: 'visually-hidden tab-row__selected-sr',
        text: options.selected ? t('tab.selectedSr') : '',
      })
    : null;

  const mainBtn = el(
    'button',
    {
      className: 'tab-row__main',
      title: t('tab.switchTitle', { title: titleText, url: tab.url }),
      attrs: {
        type: 'button',
        'aria-describedby': metaId,
      },
    },
    [
      options.hideFavicon ? createIndexMarker(tab, options.isKeeper) : createFavicon(tab),
      el('span', { className: 'tab-row__content' }, contentChildren),
      selectedSr,
    ]
  );
  mainBtn.addEventListener('click', (event) => {
    if (options.onToggleSelect && (event.shiftKey || event.metaKey || event.ctrlKey)) {
      event.preventDefault();
      window.getSelection()?.removeAllRanges();
      options.onToggleSelect(tab, event.shiftKey);
      return;
    }
    options.onSwitch(tab);
  });

  const actionButtons: HTMLButtonElement[] = [];
  if (options.onDiscard && isTabDiscardable(tab)) {
    actionButtons.push(
      createButton({
        icon: 'moon',
        iconSize: 13,
        variant: 'icon',
        size: 'xs',
        className: 'tab-row__action-subtle tab-row__action-sleep',
        title: t('tab.sleepTitle'),
        ariaLabel: t('tab.sleepAria', { title: titleText }),
        onClick: (event) => {
          event.stopPropagation();
          options.onDiscard?.(tab);
        },
      })
    );
  }
  if (options.onCopyUrl) {
    actionButtons.push(
      createButton({
        icon: 'copy',
        iconSize: 13,
        variant: 'icon',
        size: 'xs',
        className: 'tab-row__action-subtle tab-row__action-copy',
        title: t('tab.copyUrlTitle'),
        ariaLabel: t('tab.copyUrlAria', { title: titleText }),
        onClick: (event) => {
          event.stopPropagation();
          options.onCopyUrl?.(tab);
        },
      })
    );
  }
  if (options.onMakeKeeper && !options.isKeeper) {
    actionButtons.push(
      createButton({
        icon: 'keep',
        iconSize: 13,
        variant: 'icon',
        size: 'xs',
        className: 'tab-row__action-subtle tab-row__action-keep',
        title: t('tab.makeKeeperTitle'),
        ariaLabel: t('tab.makeKeeperAria', { title: titleText }),
        onClick: (event) => {
          event.stopPropagation();
          options.onMakeKeeper?.(tab);
        },
      })
    );
  }

  actionButtons.push(
    createButton({
      icon: 'x',
      iconSize: 13,
      variant: 'icon',
      size: 'xs',
      className: 'tab-row__action-subtle tab-row__action-close',
      title: t('tab.closeTitle'),
      ariaLabel: t('tab.closeAria', { title: titleText }),
      onClick: (event) => {
        event.stopPropagation();
        options.onClose(tab);
      },
    })
  );

  const actions = el('div', { className: 'tab-row__actions' }, actionButtons);
  const rowClasses = ['tab-row'];
  if (options.hideUrl && metaItems.length === 0) rowClasses.push('tab-row--compact');
  if (options.selected) rowClasses.push('tab-row--selected');
  if (tab.discarded) rowClasses.push('tab-row--discarded');
  else if (tab.frozen) rowClasses.push('tab-row--frozen');

  const rowChildren: HTMLElement[] = [];
  if (options.onToggleSelect) {
    const checkbox = el('input', {
      className: 'checkbox-input tab-row__checkbox',
      attrs: {
        type: 'checkbox',
        'aria-label': t('tab.selectAria', { title: titleText }),
      },
    });
    checkbox.checked = Boolean(options.selected);
    // Use click (not change) so event.shiftKey is available for range selection.
    checkbox.addEventListener('click', (event) => {
      event.stopPropagation();
      options.onToggleSelect?.(tab, event.shiftKey);
    });

    const selectWrap = el(
      'label',
      {
        className: 'tab-row__select',
        title: t('tab.selectWrapTitle'),
      },
      [checkbox]
    );
    rowChildren.push(selectWrap);
  }
  rowChildren.push(mainBtn, actions);

  return el(
    'li',
    {
      id: `tab-row-${tab.id}`,
      className: rowClasses.join(' '),
      attrs: { 'data-tab-id': tab.id },
    },
    rowChildren
  );
}
