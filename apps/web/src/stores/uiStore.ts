import { create } from 'zustand';

export type ToastVariant = 'success' | 'error' | 'warning' | 'info';

export interface ToastOptions {
  readonly variant?: ToastVariant;
  readonly key?: string;
  readonly duration?: number | null;
}

export interface ToastItem {
  readonly id: string;
  readonly key: string;
  readonly message: string;
  readonly variant: ToastVariant;
  readonly duration: number | null;
}

export const TOAST_DURATION: Record<ToastVariant, number> = {
  success: 4000,
  info: 5000,
  warning: 6000,
  error: 7000,
};

const MAX_SEEN_TOAST_KEYS = 200;

interface UiState {
  drawerOpen: boolean;
  connectDialogOpen: boolean;
  toasts: ToastItem[];
  seenToastKeys: string[];
  openDrawer: () => void;
  closeDrawer: () => void;
  toggleDrawer: () => void;
  openConnectDialog: () => void;
  closeConnectDialog: () => void;
  addToast: (message: string, options?: ToastOptions) => string | null;
  removeToast: (id: string) => void;
  resetUi: () => void;
}

let toastSequence = 0;

export const useUiStore = create<UiState>((set, get) => ({
  drawerOpen: false,
  connectDialogOpen: false,
  toasts: [],
  seenToastKeys: [],
  openDrawer: () => set({ drawerOpen: true }),
  closeDrawer: () => set({ drawerOpen: false }),
  toggleDrawer: () => set((state) => ({ drawerOpen: !state.drawerOpen })),
  openConnectDialog: () => set({ connectDialogOpen: true, drawerOpen: false }),
  closeConnectDialog: () => set({ connectDialogOpen: false }),
  addToast: (message, options = {}) => {
    const variant = options.variant ?? 'info';
    const key = options.key;
    if (key !== undefined && get().seenToastKeys.includes(key)) return null;

    toastSequence += 1;
    const id = `toast-${toastSequence}`;
    const duration = options.duration === undefined ? TOAST_DURATION[variant] : options.duration;
    const item: ToastItem = {
      id,
      key: key ?? id,
      message,
      variant,
      duration,
    };

    set((state) => ({
      toasts: [...state.toasts, item],
      seenToastKeys:
        key === undefined
          ? state.seenToastKeys
          : [...state.seenToastKeys, key].slice(-MAX_SEEN_TOAST_KEYS),
    }));
    return id;
  },
  removeToast: (id) =>
    set((state) => ({ toasts: state.toasts.filter((toast) => toast.id !== id) })),
  resetUi: () =>
    set({ drawerOpen: false, connectDialogOpen: false, toasts: [], seenToastKeys: [] }),
}));
