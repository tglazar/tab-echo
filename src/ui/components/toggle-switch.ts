import { el } from './dom';

export interface ToggleRowOptions {
  id: string;
  label: string;
  description?: string;
  checked: boolean;
  compact?: boolean;
  disabled?: boolean;
  onChange: (checked: boolean) => void;
}

export interface ToggleRowController {
  element: HTMLLabelElement;
  input: HTMLInputElement;
  setChecked: (checked: boolean) => void;
}

export function createToggleRow(options: ToggleRowOptions): ToggleRowController {
  const input = el('input', {
    id: options.id,
    className: 'switch-input',
    attrs: {
      type: 'checkbox',
      role: 'switch',
      checked: options.checked,
      disabled: options.disabled,
    },
  });

  input.addEventListener('change', () => {
    options.onChange(input.checked);
  });

  const textChildren = [el('span', { className: 'toggle-row__label', text: options.label })];
  if (options.description) {
    textChildren.push(
      el('span', { className: 'toggle-row__desc', text: options.description })
    );
  }

  const label = el(
    'label',
    {
      className: options.compact ? 'toggle-row toggle-row--compact' : 'toggle-row',
      attrs: { for: options.id },
    },
    [el('span', { className: 'toggle-row__text' }, textChildren), input]
  );

  return {
    element: label,
    input,
    setChecked(checked: boolean) {
      input.checked = checked;
    },
  };
}
