import { el } from './dom';

export interface TextSwapLabelsController {
  element: HTMLElement;
  setState: (state: 0 | 1) => void;
  setLabels: (primary: string, secondary: string) => void;
}

export function createTextSwapLabels(
  primaryText: string,
  secondaryText: string,
  options?: { className?: string; initialState?: 0 | 1 }
): TextSwapLabelsController {
  const primaryLayer = el('span', {
    className: 'text-swap__layer text-swap__layer--primary',
    text: primaryText,
  });
  const secondaryLayer = el('span', {
    className: 'text-swap__layer text-swap__layer--secondary',
    text: secondaryText,
  });

  const classes = ['text-swap__labels'];
  if (options?.className) {
    classes.push(options.className);
  }

  const element = el(
    'span',
    {
      className: classes.join(' '),
      attrs: {
        'aria-hidden': 'true',
        'data-swap-state': String(options?.initialState ?? 0),
      },
    },
    [primaryLayer, secondaryLayer]
  );

  return {
    element,
    setState(state: 0 | 1) {
      element.dataset.swapState = String(state);
    },
    setLabels(primary: string, secondary: string) {
      primaryLayer.textContent = primary;
      secondaryLayer.textContent = secondary;
    },
  };
}
