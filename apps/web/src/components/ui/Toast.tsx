import { useCallback, useEffect, useRef, useState } from 'react';
import { en } from '../../locales/en';
import { useUiStore } from '../../stores/uiStore';
import type { ToastItem } from '../../stores/uiStore';
import { Icon } from './Icon';
import type { IconName } from './Icon';

const toastIcons: Record<ToastItem['variant'], IconName> = {
  success: 'check',
  error: 'alert',
  warning: 'alert',
  info: 'info',
};

interface ToastEntryProps {
  toast: ToastItem;
  onDismiss: (id: string) => void;
}

function ToastEntry({ toast, onDismiss }: ToastEntryProps) {
  const [paused, setPaused] = useState(false);
  const isUrgent = toast.variant === 'error' || toast.variant === 'warning';

  useEffect(() => {
    if (toast.duration === null || paused) return;
    const timer = window.setTimeout(() => onDismiss(toast.id), toast.duration);
    return () => window.clearTimeout(timer);
  }, [toast.id, toast.duration, paused, onDismiss]);

  return (
    <div
      className={`toast toast--${toast.variant}`}
      role={isUrgent ? 'alert' : 'status'}
      aria-atomic="true"
      onMouseEnter={() => setPaused(true)}
      onMouseLeave={() => setPaused(false)}
      onFocus={() => setPaused(true)}
      onBlur={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget as Node | null)) {
          setPaused(false);
        }
      }}
      onKeyDown={(event) => {
        if (event.key === 'Escape') {
          event.preventDefault();
          event.stopPropagation();
          onDismiss(toast.id);
        }
      }}
    >
      <span className="toast__icon" aria-hidden="true">
        <Icon name={toastIcons[toast.variant]} size={18} />
      </span>
      <p className="toast__message">{toast.message}</p>
      <button
        type="button"
        className="btn btn--ghost btn--icon toast__close"
        onClick={() => onDismiss(toast.id)}
        aria-label={en.common.dismissNotification}
      >
        <Icon name="close" size={16} />
      </button>
    </div>
  );
}

export function ToastViewport() {
  const toasts = useUiStore((state) => state.toasts);
  const removeToast = useUiStore((state) => state.removeToast);
  const viewportRef = useRef<HTMLElement>(null);
  const lastFocusOutside = useRef<HTMLElement | null>(null);

  useEffect(() => {
    const handleFocusIn = (event: FocusEvent) => {
      const target = event.target;
      if (!(target instanceof HTMLElement)) return;
      if (viewportRef.current && !viewportRef.current.contains(target)) {
        lastFocusOutside.current = target;
      }
    };
    document.addEventListener('focusin', handleFocusIn);
    return () => document.removeEventListener('focusin', handleFocusIn);
  }, []);

  const dismiss = useCallback(
    (id: string) => {
      const viewport = viewportRef.current;
      const activeElement = document.activeElement;
      const focusWasInside =
        activeElement instanceof HTMLElement && viewport?.contains(activeElement) === true;
      let nextFocus: HTMLElement | null = null;
      if (focusWasInside && viewport) {
        const otherCloseButtons = Array.from(
          viewport.querySelectorAll<HTMLElement>('.toast__close'),
        ).filter((button) => !button.closest('.toast')?.contains(activeElement));
        nextFocus = otherCloseButtons[0] ?? null;
      }

      removeToast(id);
      if (!focusWasInside) return;

      window.setTimeout(() => {
        if (nextFocus && document.contains(nextFocus)) {
          nextFocus.focus();
          return;
        }
        const fallback = lastFocusOutside.current;
        if (fallback && document.contains(fallback)) {
          fallback.focus();
        }
      }, 0);
    },
    [removeToast],
  );

  return (
    <section
      ref={viewportRef}
      className="toast-viewport"
      role="region"
      aria-label={en.common.notificationsLabel}
    >
      {toasts.map((toast) => (
        <ToastEntry key={toast.id} toast={toast} onDismiss={dismiss} />
      ))}
    </section>
  );
}
