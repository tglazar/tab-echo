import { isInSplitView } from '../../shared/dedup';
import { getTabDisplayTitle } from '../../shared/fuzzy';
import { t } from '../../shared/i18n';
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
  onMakeKeeper?: (tab: TabSnapshot) => void;
  onToggleSelect?: (tab: TabSnapshot, rangeSelect: boolean) => void;
}

export function createFavicon(tab: TabSnapshot): HTMLElement {
  const wrap = el('span', { className: 'tab-row__favicon-wrap' });
  const host = extractHostname(tab.url);
  const letter = (host || tab.title || '?').charAt(0).toUpperCase();
  const fallback = () => {
    wrap.replaceChildren(el('span', { className: 'tab-row__favicon-fallback', text: letter }));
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

  const pills: HTMLElement[] = [];
  if (tab.active) {
    pills.push(el('span', { className: 'pill pill--brand', text: t('tab.active') }));
  }
  if (options.isKeeper) {
    pills.push(
      el('span', {
        className: 'pill pill--success',
        text: t('tab.keep'),
        title: options.keeperReason
          ? t('tab.keepTitleWithReason', { reason: options.keeperReason })
          : t('tab.keepTitleDefault'),
      })
    );
  }
  if (tab.pinned) {
    pills.push(el('span', { className: 'pill pill--warning', text: t('tab.pinned') }));
  }
  if (tab.audible) {
    pills.push(el('span', { className: 'pill pill--warning', text: t('tab.audible') }));
  }
  if (isInSplitView(tab)) {
    pills.push(el('span', { className: 'pill pill--warning', text: t('tab.splitView') }));
  }
  if (options.isProtected && !tab.pinned && !tab.audible && !isInSplitView(tab)) {
    pills.push(el('span', { className: 'pill pill--neutral', text: t('tab.protected') }));
  }
  if (tab.discarded) {
    pills.push(
      el('span', { className: 'pill pill--sleeping', title: t('tab.discardedTitle') }, [
        createIcon('moon', 10),
        el('span', { className: 'pill__label', text: t('tab.discarded') }),
      ])
    );
  } else if (tab.frozen) {
    pills.push(
      el('span', { className: 'pill pill--frozen', title: t('tab.frozenTitle') }, [
        createIcon('snowflake', 10),
        el('span', { className: 'pill__label', text: t('tab.frozen') }),
      ])
    );
  }
  if (options.duplicateCount && options.duplicateCount > 1) {
    pills.push(
      el('span', {
        className: 'pill pill--danger',
        text: `×${options.duplicateCount}`,
        title: t('tab.dupCountTitle', { count: options.duplicateCount }),
      })
    );
  }
  if (options.agePill) {
    pills.push(
      el('span', { className: 'pill pill--age', title: options.agePill.title }, [
        createIcon('clock', 10),
        el('span', { text: options.agePill.label }),
      ])
    );
  }
  if (options.windowLabel) {
    pills.push(
      el('span', {
        className: 'pill pill--neutral',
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

  const contentChildren: HTMLElement[] = [
    el('span', { className: 'tab-row__title-line' }, [titleEl]),
  ];
  if (!options.hideUrl) {
    const urlEl = el('span', { className: 'tab-row__url' });
    if (options.urlMatchIndices && options.urlMatchIndices.length > 0) {
      urlEl.append(createHighlightedText(displayUrl, options.urlMatchIndices));
    } else {
      urlEl.textContent = displayUrl;
    }
    contentChildren.push(urlEl);
  }

  const selectedSr = options.onToggleSelect
    ? el('span', {
        className: 'visually-hidden tab-row__selected-sr',
        text: options.selected ? t('tab.selectedSr') : '',
      })
    : null;

  const pillsId = pills.length > 0 ? `tab-row-pills-${tab.id}` : undefined;

  const mainBtn = el(
    'button',
    {
      className: 'tab-row__main',
      title: t('tab.switchTitle', { title: titleText, url: tab.url }),
      attrs: {
        type: 'button',
        'aria-describedby': pillsId,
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
  if (options.hideUrl) rowClasses.push('tab-row--compact');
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
  rowChildren.push(mainBtn);

  const row = el(
    'li',
    {
      id: `tab-row-${tab.id}`,
      className: rowClasses.join(' '),
      attrs: { 'data-tab-id': tab.id },
    },
    rowChildren
  );
  if (pills.length > 0) {
    row.append(el('div', { id: pillsId, className: 'tab-row__pills' }, pills));
  }
  row.append(actions);
  return row;
}
