import { t } from '../../shared/i18n';
import { createIcon, el, type IconName } from './dom';

export type ToastTone = 'info' | 'success' | 'error';

export interface ToastAction {
  label: string;
  icon?: IconName | null;
  restoreFocus?: boolean;
  onClick: () => void | Promise<void>;
}

export interface ToastShowOptions {
  durationMs?: number;
  action?: ToastAction;
}

export interface ToastController {
  show: (message: string, tone?: ToastTone, options?: number | ToastShowOptions) => void;
}

type DocumentWithAriaNotify = Document & {
  ariaNotify?: (text: string, options?: { priority?: 'normal' | 'high' }) => void;
};

export function createToastController(parent: HTMLElement): ToastController {
  const container = el('div', {
    className: 'toast-container',
    attrs: { role: 'region', 'aria-label': t('toast.regionLabel') },
  });
  const liveFallback = el('div', {
    className: 'visually-hidden',
    attrs: { 'aria-live': 'polite', 'aria-atomic': 'true' },
  });
  parent.append(container, liveFallback);

  let activeToast: HTMLElement | null = null;
  let hideTimer: number | undefined;
  let remainingMs = 0;
  let timerStartedAt = 0;
  let isHovered = false;
  let isFocused = false;
  let previousFocus: HTMLElement | null = null;
  let lastAnnounced = '';

  const clearHideTimer = () => {
    if (hideTimer !== undefined) {
      window.clearTimeout(hideTimer);
      hideTimer = undefined;
    }
  };

  const announce = (message: string, hasAction: boolean) => {
    let text = hasAction ? t('toast.actionsAvailable', { message }) : message;
    // VoiceOver skips identical consecutive announcements from the same live region.
    if (text === lastAnnounced) {
      text += '\u00A0';
    }
    lastAnnounced = text;
    const doc = document as DocumentWithAriaNotify;
    if (typeof doc.ariaNotify === 'function') {
      try {
        doc.ariaNotify(text);
        return;
      } catch {
        // Fallback to live region below
      }
    }
    liveFallback.textContent = '';
    window.requestAnimationFrame(() => {
      liveFallback.textContent = text;
    });
  };

  const dismissToast = (toast: HTMLElement, restoreFocus: boolean) => {
    if (activeToast === toast) {
      clearHideTimer();
      activeToast = null;
    }

    const hadFocus = toast.contains(document.activeElement);
    toast.classList.remove('toast--visible');

    try {
      const popoverEl = toast as HTMLElement & { hidePopover?: () => void };
      if (typeof popoverEl.hidePopover === 'function' && toast.matches(':popover-open')) {
        popoverEl.hidePopover();
      }
    } catch {
      // Ignore if popover API is unsupported or already closed
    }

    window.setTimeout(() => {
      if (toast.isConnected) toast.remove();
    }, 180);

    if (restoreFocus && hadFocus && previousFocus && previousFocus.isConnected) {
      previousFocus.focus();
    }
    previousFocus = null;
  };

  const scheduleHide = (toast: HTMLElement, delayMs: number) => {
    clearHideTimer();
    if (delayMs <= 0) return;
    remainingMs = delayMs;
    timerStartedAt = Date.now();
    hideTimer = window.setTimeout(() => {
      if (isHovered || isFocused) return;
      dismissToast(toast, false);
    }, delayMs);
  };

  const pauseTimer = () => {
    if (hideTimer === undefined) return;
    const elapsed = Date.now() - timerStartedAt;
    remainingMs = Math.max(800, remainingMs - elapsed);
    clearHideTimer();
  };

  const resumeTimer = (toast: HTMLElement) => {
    if (activeToast !== toast || isHovered || isFocused) return;
    scheduleHide(toast, remainingMs);
  };

  return {
    show(message: string, tone: ToastTone = 'info', options?: number | ToastShowOptions) {
      container.setAttribute('aria-label', t('toast.regionLabel'));
      if (activeToast) {
        dismissToast(activeToast, false);
      }

      const opts: ToastShowOptions =
        typeof options === 'number' ? { durationMs: options } : (options ?? {});
      const durationMs = opts.durationMs ?? (opts.action ? 6000 : 2600);

      isHovered = false;
      isFocused = false;
      previousFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;

      const toast = el('div', {
        className: `toast toast--${tone}`,
        attrs: { popover: 'manual' },
      });

      const msgEl = el('span', { className: 'toast__message', text: message });
      toast.append(msgEl);

      if (opts.action) {
        const iconName = opts.action.icon === undefined ? 'undo' : opts.action.icon;
        const actionChildren: Array<Node | null> = [
          iconName ? createIcon(iconName, 12) : null,
          el('span', { text: opts.action.label }),
        ];
        const actionBtn = el(
          'button',
          {
            className: 'toast__action',
            attrs: { type: 'button' },
          },
          actionChildren
        );
        actionBtn.addEventListener('click', () => {
          const handler = opts.action!.onClick;
          dismissToast(toast, opts.action!.restoreFocus !== false);
          void handler();
        });
        toast.append(actionBtn);
      }

      const closeBtn = el(
        'button',
        {
          className: 'toast__close',
          title: t('toast.close'),
          attrs: { type: 'button', 'aria-label': t('toast.close') },
        },
        [createIcon('x', 13)]
      );
      closeBtn.addEventListener('click', () => {
        dismissToast(toast, true);
      });
      toast.append(closeBtn);

      toast.addEventListener('mouseenter', () => {
        isHovered = true;
        pauseTimer();
      });
      toast.addEventListener('mouseleave', () => {
        isHovered = false;
        resumeTimer(toast);
      });
      toast.addEventListener('focusin', () => {
        isFocused = true;
        pauseTimer();
      });
      toast.addEventListener('focusout', (event) => {
        const related = event.relatedTarget as Node | null;
        if (!related || !toast.contains(related)) {
          isFocused = false;
          resumeTimer(toast);
        }
      });

      container.append(toast);
      activeToast = toast;

      try {
        const popoverEl = toast as HTMLElement & { showPopover?: () => void };
        if (typeof popoverEl.showPopover === 'function') {
          popoverEl.showPopover();
        }
      } catch {
        // Fallback: toast stays positioned inside .toast-container
      }

      window.requestAnimationFrame(() => {
        toast.classList.add('toast--visible');
      });

      announce(message, Boolean(opts.action));
      scheduleHide(toast, durationMs);
    },
  };
}
