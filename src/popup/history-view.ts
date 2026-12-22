import { countLabelPl } from '../shared/pluralize';
import type { UndoBatch, UndoBatchSource } from '../shared/types';
import { createButton } from '../ui/components/button';
import { createHighlightedText, createIcon, el } from '../ui/components/dom';
import { formatExactDateTimePl, formatRelativeTimePl } from '../ui/time';
import { getFilteredUndoBatches, type UiState } from './state';

const SOURCE_LABELS: Record<UndoBatchSource, string> = {
  duplicates: 'Duplikaty',
  bulk: 'Zaznaczone',
  single: 'Zamknięta karta',
};

export interface RenderHistoryViewParams {
  ui: UiState;
  batches: readonly UndoBatch[];
  hasQuery: boolean;
  onRestoreUndo: (batchId: string, recordIds?: string[]) => void;
  onDeleteUndoBatch: (batchId: string) => void;
  onRequestClearHistory: () => void;
  onCancelClearHistory: () => void;
  onClearUndoHistory: () => void;
  renderEmptyState: (
    title: string,
    desc: string,
    tone?: 'success' | 'neutral',
    icon?: 'sparkles' | 'search' | 'undo'
  ) => HTMLElement;
}

export function renderHistoryView(params: RenderHistoryViewParams): Node[] {
  const {
    ui,
    batches,
    hasQuery,
    onRestoreUndo,
    onDeleteUndoBatch,
    onRequestClearHistory,
    onCancelClearHistory,
    onClearUndoHistory,
    renderEmptyState,
  } = params;

  if (batches.length === 0) {
    return [
      renderEmptyState(
        'Brak historii zamkniętych kart',
        'Karty zamknięte przez TabEcho trafią tutaj na czas bieżącej sesji Chrome — przywrócisz je pojedynczo lub całymi partiami.',
        'neutral',
        'undo'
      ),
    ];
  }

  const filtered = getFilteredUndoBatches(batches, ui.query);
  if (filtered.length === 0) {
    return [
      renderEmptyState(
        'Brak pasujących kart w historii',
        `Żadna ostatnio zamknięta karta nie pasuje do frazy „${ui.query.trim()}”.`,
        'neutral',
        'search'
      ),
    ];
  }

  const nodes: Node[] = [];
  if (!hasQuery) {
    const totalTabs = batches.reduce((sum, batch) => sum + batch.tabs.length, 0);
    const summaryActions = (() => {
      if (ui.confirmClearHistory) {
        const cancelBtn = createButton({
          label: 'Anuluj',
          variant: 'ghost',
          size: 'xs',
          disabled: ui.busy,
          onClick: onCancelClearHistory,
        });
        cancelBtn.dataset.historyAction = 'cancel';

        const confirmBtn = createButton({
          label: 'Potwierdź',
          variant: 'danger-solid',
          size: 'xs',
          disabled: ui.busy,
          onClick: onClearUndoHistory,
        });
        confirmBtn.dataset.historyAction = 'confirm';

        return el('div', { className: 'history-summary__actions' }, [cancelBtn, confirmBtn]);
      }

      const clearBtn = createButton({
        label: 'Wyczyść',
        icon: 'trash',
        variant: 'ghost',
        size: 'xs',
        disabled: ui.busy,
        ariaLabel: 'Wyczyść historię zamkniętych kart',
        onClick: onRequestClearHistory,
      });
      clearBtn.dataset.historyAction = 'clear';
      return el('div', { className: 'history-summary__actions' }, [clearBtn]);
    })();

    nodes.push(
      el('div', { className: 'summary-line history-summary' }, [
        el('span', {
          text: `${countLabelPl(batches.length, ['partia', 'partie', 'partii'])} · ${countLabelPl(totalTabs, ['karta', 'karty', 'kart'])}`,
        }),
        summaryActions,
      ])
    );
  }

  for (const match of filtered) {
    const { batch, records } = match;
    const isPartialMatch = hasQuery && records.length < batch.tabs.length;
    const sourceLabel = batch.source ? SOURCE_LABELS[batch.source] : 'Zamknięte';
    const relativeTime = formatRelativeTimePl(batch.createdAt);
    const exactTime = formatExactDateTimePl(batch.createdAt);
    const isoTime = new Date(batch.createdAt).toISOString();

    const restoreLabel = isPartialMatch
      ? `Przywróć pasujące (${records.length})`
      : batch.tabs.length === 1
        ? 'Przywróć'
        : 'Przywróć wszystko';

    const header = el('div', { className: 'dup-card__header history-card__header' }, [
      el('div', { className: 'dup-card__meta history-card__meta' }, [
        el('div', { className: 'dup-card__host-row' }, [
          el('h2', { className: 'dup-card__title history-card__title', text: sourceLabel }),
          el('span', {
            className: 'pill pill--neutral',
            text: batch.tabs.length > 1 ? `${batch.tabs.length}×` : '1',
            title: countLabelPl(batch.tabs.length, [
              'karta w partii',
              'karty w partii',
              'kart w partii',
            ]),
          }),
        ]),
        el('time', {
          className: 'history-card__time',
          text: relativeTime,
          title: exactTime,
          attrs: { datetime: isoTime },
        }),
      ]),
      el('div', { className: 'dup-card__actions' }, [
        createButton({
          label: restoreLabel,
          icon: 'undo',
          variant: 'bezeled',
          size: 'xs',
          disabled: ui.busy,
          ariaLabel: `${restoreLabel} z partii ${sourceLabel} (${relativeTime})`,
          onClick: () =>
            onRestoreUndo(
              batch.id,
              isPartialMatch ? records.map((entry) => entry.record.id) : undefined
            ),
        }),
        createButton({
          icon: 'x',
          iconSize: 13,
          variant: 'icon',
          size: 'xs',
          disabled: ui.busy,
          title: 'Usuń partię z historii',
          ariaLabel: `Usuń partię ${sourceLabel} (${relativeTime}) z historii`,
          onClick: () => onDeleteUndoBatch(batch.id),
        }),
      ]),
    ]);

    const list = el(
      'ul',
      { className: 'dup-card__list', attrs: { role: 'list' } },
      records.map((entry) => {
        const { record, displayTitle, displayUrl, titleIndices, urlIndices } = entry;

        const titleEl = el('span', { className: 'tab-row__title' });
        if (titleIndices.length > 0) {
          titleEl.append(createHighlightedText(displayTitle, titleIndices));
        } else {
          titleEl.textContent = displayTitle;
        }

        const urlEl = el('span', { className: 'tab-row__url' });
        if (urlIndices.length > 0) {
          urlEl.append(createHighlightedText(displayUrl, urlIndices));
        } else {
          urlEl.textContent = displayUrl;
        }

        const mainBtn = el(
          'button',
          {
            className: 'tab-row__main',
            title: `Przywróć kartę: ${displayTitle}\n${record.url}`,
            attrs: { type: 'button', disabled: ui.busy },
          },
          [
            el('span', { className: 'history-row__icon', attrs: { 'aria-hidden': 'true' } }, [
              createIcon('undo', 13),
            ]),
            el('span', { className: 'tab-row__content' }, [
              el('span', { className: 'tab-row__title-line' }, [
                el('span', { className: 'visually-hidden', text: 'Przywróć kartę: ' }),
                titleEl,
              ]),
              urlEl,
            ]),
          ]
        );
        mainBtn.addEventListener('click', () => onRestoreUndo(batch.id, [record.id]));

        const row = el(
          'li',
          {
            className: 'tab-row history-row',
            attrs: {
              'data-batch-id': batch.id,
              'data-record-id': record.id,
            },
          },
          [mainBtn]
        );

        if (record.pinned) {
          row.append(
            el('div', { className: 'tab-row__pills' }, [
              el('span', { className: 'pill pill--warning', text: 'Przypięta' }),
            ])
          );
        }

        return row;
      })
    );

    nodes.push(
      el(
        'article',
        { className: 'dup-card history-card', attrs: { 'data-history-batch-id': batch.id } },
        [header, list]
      )
    );
  }

  return nodes;
}
