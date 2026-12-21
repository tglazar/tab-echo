import { getTabDisplayTitle } from '../../shared/fuzzy';
import type { TabSnapshot } from '../../shared/types';
import { extractHostname, formatDisplayUrl } from '../../shared/url-normalizer';
import { createButton } from './button';
import { createHighlightedText, el } from './dom';

export interface TabRowOptions {
  tab: TabSnapshot;
  isKeeper?: boolean;
  keeperReason?: string;
  isProtected?: boolean;
  duplicateCount?: number;
  windowLabel?: string;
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

  return el('span', { className: cls.join(' '), title: `Pozycja na pasku: ${tab.index + 1}` }, [
    el('span', { className: 'tab-row__index-dot', attrs: { 'aria-hidden': 'true' } }),
    el('span', { text: `${tab.index + 1}` }),
  ]);
}

export function createTabRow(options: TabRowOptions): HTMLElement {
  const { tab } = options;
  const titleText = getTabDisplayTitle(tab);
  const displayUrl = formatDisplayUrl(tab.url, 60);

  const pills: HTMLElement[] = [];
  if (tab.active) {
    pills.push(el('span', { className: 'pill pill--brand', text: 'Aktywna' }));
  }
  if (options.isKeeper) {
    pills.push(
      el('span', {
        className: 'pill pill--success',
        text: 'Zachowaj',
        title: options.keeperReason
          ? `Zostanie zachowana (${options.keeperReason})`
          : 'Ta karta pozostanie otwarta',
      })
    );
  }
  if (tab.pinned) {
    pills.push(el('span', { className: 'pill pill--warning', text: 'Przypięta' }));
  }
  if (tab.audible) {
    pills.push(el('span', { className: 'pill pill--warning', text: 'Dźwięk' }));
  }
  if (options.isProtected && !tab.pinned && !tab.audible) {
    pills.push(el('span', { className: 'pill pill--neutral', text: 'Chroniona' }));
  }
  if (options.duplicateCount && options.duplicateCount > 1) {
    pills.push(
      el('span', {
        className: 'pill pill--danger',
        text: `×${options.duplicateCount}`,
        title: `Liczba identycznych kart: ${options.duplicateCount}`,
      })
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
        text: options.selected ? ', zaznaczona' : '',
      })
    : null;

  const mainBtn = el(
    'button',
    {
      className: 'tab-row__main',
      title: `Przejdź do: ${titleText}\n${tab.url}`,
      attrs: { type: 'button' },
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
        title: 'Zachowaj tę kopię zamiast pozostałych',
        ariaLabel: `Zachowaj kartę ${titleText}`,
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
      title: 'Zamknij kartę',
      ariaLabel: `Zamknij kartę ${titleText}`,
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

  const rowChildren: HTMLElement[] = [];
  if (options.onToggleSelect) {
    const checkbox = el('input', {
      className: 'checkbox-input tab-row__checkbox',
      attrs: {
        type: 'checkbox',
        'aria-label': `Zaznacz kartę: ${titleText}`,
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
        title: 'Zaznacz kartę (Shift+klik — zakres, ⌘/Ctrl+klik na wierszu)',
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
    row.append(el('div', { className: 'tab-row__pills' }, pills));
  }
  row.append(actions);
  return row;
}
