import { createIcon, el, type IconName } from './dom';

export type ButtonVariant =
  | 'primary'
  | 'bezeled'
  | 'secondary'
  | 'ghost'
  | 'danger'
  | 'danger-solid'
  | 'icon';
export type ButtonSize = 'xs' | 'sm' | 'md';

export interface ButtonOptions {
  label?: string;
  icon?: IconName;
  iconSize?: number;
  variant?: ButtonVariant;
  size?: ButtonSize;
  disabled?: boolean;
  title?: string;
  ariaLabel?: string;
  className?: string;
  type?: 'button' | 'submit' | 'reset';
  onClick?: (event: MouseEvent) => void;
}

export function createButton(options: ButtonOptions): HTMLButtonElement {
  const variant = options.variant ?? 'secondary';
  const size = options.size ?? 'sm';
  const classes = ['btn', `btn--${variant}`, `btn--${size}`];
  if (options.className) classes.push(options.className);

  const button = el('button', {
    className: classes.join(' '),
    title: options.title,
    attrs: {
      type: options.type ?? 'button',
      'aria-label': options.ariaLabel,
      disabled: options.disabled,
    },
  });

  if (options.icon) {
    const iconWrap = el('span', { className: 'btn__icon' }, [
      createIcon(
        options.icon,
        options.iconSize ?? (size === 'xs' ? 12 : size === 'sm' ? 13 : 15)
      ),
    ]);
    button.append(iconWrap);
  }

  if (options.label) {
    button.append(el('span', { text: options.label }));
  }

  if (options.onClick) {
    button.addEventListener('click', options.onClick);
  }

  return button;
}
