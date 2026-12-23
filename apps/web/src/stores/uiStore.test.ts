import { beforeEach, describe, expect, it } from 'vitest';
import { TOAST_DURATION, useUiStore } from './uiStore';

beforeEach(() => {
  useUiStore.getState().resetUi();
});

describe('ui store', () => {
  it('opens, closes and toggles the mobile drawer', () => {
    const store = useUiStore.getState();
    store.openDrawer();
    expect(useUiStore.getState().drawerOpen).toBe(true);
    store.toggleDrawer();
    expect(useUiStore.getState().drawerOpen).toBe(false);
    store.toggleDrawer();
    store.closeDrawer();
    expect(useUiStore.getState().drawerOpen).toBe(false);
  });

  it('closes the drawer when the connect dialog opens', () => {
    useUiStore.getState().openDrawer();
    useUiStore.getState().openConnectDialog();
    expect(useUiStore.getState().connectDialogOpen).toBe(true);
    expect(useUiStore.getState().drawerOpen).toBe(false);
    useUiStore.getState().closeConnectDialog();
    expect(useUiStore.getState().connectDialogOpen).toBe(false);
  });

  it('adds toasts with default durations and removes them by id', () => {
    const id = useUiStore.getState().addToast('Saved');
    expect(id).not.toBeNull();
    const [toast] = useUiStore.getState().toasts;
    expect(toast?.variant).toBe('info');
    expect(toast?.duration).toBe(TOAST_DURATION.info);
    expect(toast?.key).toBe(toast?.id);

    const warningId = useUiStore.getState().addToast('Careful', {
      variant: 'warning',
      duration: null,
    });
    expect(warningId).not.toBeNull();
    expect(useUiStore.getState().toasts[1]?.duration).toBeNull();

    useUiStore.getState().removeToast(warningId ?? '');
    expect(useUiStore.getState().toasts).toHaveLength(1);
  });

  it('suppresses a repeated toast key but allows a new key', () => {
    const first = useUiStore.getState().addToast('One', { key: 'session-expired' });
    expect(first).not.toBeNull();
    expect(useUiStore.getState().addToast('Again', { key: 'session-expired' })).toBeNull();
    expect(useUiStore.getState().addToast('Other', { key: 'disconnected' })).not.toBeNull();
    expect(useUiStore.getState().toasts).toHaveLength(2);
  });

  it('resets all UI state', () => {
    const store = useUiStore.getState();
    store.openDrawer();
    store.openConnectDialog();
    store.addToast('Hello', { key: 'once' });
    store.resetUi();
    const state = useUiStore.getState();
    expect(state.drawerOpen).toBe(false);
    expect(state.connectDialogOpen).toBe(false);
    expect(state.toasts).toHaveLength(0);
    expect(state.seenToastKeys).toHaveLength(0);
  });
});
