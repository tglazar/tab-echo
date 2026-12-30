import { el } from './dom';

export interface SegmentedIndicatorOptions {
  itemSelector?: string;
  activeSelector?: string;
}

export interface SegmentedIndicatorController {
  element: HTMLElement;
  sync: (options?: { instant?: boolean }) => void;
  destroy: () => void;
}

const DEFAULT_ITEM_SELECTOR = '.segmented-control__item';
const DEFAULT_ACTIVE_SELECTOR = '[aria-selected="true"], [aria-checked="true"]';

export function attachSegmentedIndicator(
  container: HTMLElement,
  options?: SegmentedIndicatorOptions
): SegmentedIndicatorController {
  const itemSelector = options?.itemSelector ?? DEFAULT_ITEM_SELECTOR;
  const activeSelector = options?.activeSelector ?? DEFAULT_ACTIVE_SELECTOR;

  const indicator = el('span', {
    className: 'segmented-control__indicator',
    attrs: { 'aria-hidden': 'true' },
  });

  container.classList.add('segmented-control--has-indicator');
  container.prepend(indicator);

  let hasPlacedOnce = false;
  let rafId: number | undefined;
  let disposed = false;

  const applyInstant = (instant: boolean) => {
    if (instant) {
      indicator.dataset.instant = 'true';
    } else {
      delete indicator.dataset.instant;
    }
  };

  const sync = (syncOptions?: { instant?: boolean }) => {
    if (disposed) return;

    const activeItem = Array.from(container.querySelectorAll<HTMLElement>(itemSelector)).find(
      (item) => item.matches(activeSelector)
    );

    if (!activeItem) {
      delete indicator.dataset.ready;
      return;
    }

    const containerRect = container.getBoundingClientRect();
    const itemRect = activeItem.getBoundingClientRect();
    if (containerRect.width <= 0 || itemRect.width <= 0) {
      delete indicator.dataset.ready;
      return;
    }

    const scaleX = container.offsetWidth > 0 ? containerRect.width / container.offsetWidth : 1;
    const x =
      (itemRect.left - containerRect.left + container.scrollLeft) / scaleX - container.clientLeft;
    const width = itemRect.width / scaleX;

    const shouldBeInstant = Boolean(syncOptions?.instant || !hasPlacedOnce);
    applyInstant(shouldBeInstant);

    indicator.style.width = `${width.toFixed(2)}px`;
    indicator.style.transform = `translateX(${x.toFixed(2)}px)`;
    indicator.dataset.ready = 'true';

    if (shouldBeInstant) {
      hasPlacedOnce = true;
      if (rafId !== undefined) {
        cancelAnimationFrame(rafId);
      }
      // Re-enable transitions on the next frame so initial placement/resizes never animate.
      if (typeof requestAnimationFrame === 'function') {
        rafId = requestAnimationFrame(() => {
          rafId = undefined;
          if (!disposed) {
            applyInstant(false);
          }
        });
      } else {
        applyInstant(false);
      }
    }
  };

  const resizeObserver =
    typeof ResizeObserver !== 'undefined'
      ? new ResizeObserver(() => {
          sync({ instant: true });
        })
      : null;
  resizeObserver?.observe(container);

  if (typeof requestAnimationFrame === 'function') {
    rafId = requestAnimationFrame(() => {
      rafId = undefined;
      sync({ instant: true });
    });
  }

  return {
    element: indicator,
    sync,
    destroy() {
      disposed = true;
      if (rafId !== undefined) {
        cancelAnimationFrame(rafId);
        rafId = undefined;
      }
      resizeObserver?.disconnect();
      indicator.remove();
      container.classList.remove('segmented-control--has-indicator');
    },
  };
}
