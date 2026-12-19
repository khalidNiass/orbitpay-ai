import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { useUiStore } from '../../stores/uiStore';
import type { ToastVariant } from '../../stores/uiStore';
import { ToastViewport } from './Toast';

function addToast(message: string, variant: ToastVariant, key: string, duration?: number | null) {
  act(() => {
    useUiStore
      .getState()
      .addToast(message, duration === undefined ? { variant, key } : { variant, key, duration });
  });
}

describe('Global notification popups', () => {
  it.each([
    { variant: 'success' as const, role: 'status' },
    { variant: 'info' as const, role: 'status' },
    { variant: 'warning' as const, role: 'alert' },
    { variant: 'error' as const, role: 'alert' },
  ])('renders the $variant variant with $role semantics', ({ variant, role }) => {
    const message = `Message ${variant}`;
    addToast(message, variant, `variant-${variant}`, null);
    render(<ToastViewport />);

    const toast = screen.getByText(message).closest('.toast');
    expect(toast).not.toBeNull();
    expect(toast).toHaveClass(`toast--${variant}`);
    expect(toast).toHaveAttribute('role', role);
    expect(
      within(toast as HTMLElement).getByRole('button', { name: 'Dismiss notification' }),
    ).toBeInTheDocument();
  });

  it('dismisses immediately with the close control and never shows the same event again', async () => {
    const user = userEvent.setup();
    addToast('Wallet connected', 'success', 'event-connect', null);
    render(<ToastViewport />);

    const close = screen.getByRole('button', { name: 'Dismiss notification' });
    await user.click(close);
    expect(screen.queryByText('Wallet connected')).not.toBeInTheDocument();

    addToast('Wallet connected', 'success', 'event-connect', null);
    expect(screen.queryByText('Wallet connected')).not.toBeInTheDocument();
  });

  it('suppresses duplicate notifications for the same event key but allows new events', () => {
    addToast('Wallet connected', 'success', 'event-1', null);
    addToast('Wallet connected', 'success', 'event-1', null);
    addToast('Wallet disconnected', 'info', 'event-2', null);
    render(<ToastViewport />);

    expect(screen.getAllByText('Wallet connected')).toHaveLength(1);
    expect(screen.getByText('Wallet disconnected')).toBeInTheDocument();
  });

  it('supports keyboard dismissal with Enter and Escape', async () => {
    const user = userEvent.setup();
    addToast('First notice', 'info', 'keyboard-1', null);
    addToast('Second notice', 'info', 'keyboard-2', null);
    render(<ToastViewport />);

    const closeButtons = screen.getAllByRole('button', { name: 'Dismiss notification' });
    closeButtons[0]?.focus();
    await user.keyboard('{Enter}');
    expect(screen.queryByText('First notice')).not.toBeInTheDocument();

    closeButtons[1]?.focus();
    await user.keyboard('{Escape}');
    expect(screen.queryByText('Second notice')).not.toBeInTheDocument();
  });

  it('moves focus to the next notification and restores focus outside the popup', async () => {
    const user = userEvent.setup();
    render(
      <>
        <button type="button">Trigger</button>
        <ToastViewport />
      </>,
    );
    const trigger = screen.getByRole('button', { name: 'Trigger' });
    trigger.focus();
    addToast('First notice', 'info', 'focus-1', null);
    addToast('Second notice', 'warning', 'focus-2', null);

    const closeButtons = screen.getAllByRole('button', { name: 'Dismiss notification' });
    closeButtons[0]?.focus();
    await user.keyboard('{Enter}');

    await waitFor(() => expect(closeButtons[1]).toHaveFocus());
    await user.keyboard('{Enter}');
    await waitFor(() => expect(trigger).toHaveFocus());
  });

  it('auto-dismisses after the variant duration and does not reappear', async () => {
    render(<ToastViewport />);
    addToast('Short notice', 'success', 'auto-dismiss-1', 20);
    expect(screen.getByText('Short notice')).toBeInTheDocument();

    await waitFor(() => expect(screen.queryByText('Short notice')).not.toBeInTheDocument());
    addToast('Short notice', 'success', 'auto-dismiss-1', 20);
    expect(screen.queryByText('Short notice')).not.toBeInTheDocument();
  });
});
