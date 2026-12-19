import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { CopyButton } from './CopyButton';
import { FeeBreakdown } from './FeeBreakdown';

describe('CopyButton', () => {
  it('copies the value and announces success', async () => {
    const user = userEvent.setup();
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', {
      value: { writeText },
      configurable: true,
    });

    render(<CopyButton value="GABC123" label="Copy address" />);
    await user.click(screen.getByRole('button', { name: 'Copy address' }));

    expect(writeText).toHaveBeenCalledWith('GABC123');
    await waitFor(() => expect(screen.getByRole('status')).toHaveTextContent('Copied'));
    expect(screen.getByRole('button', { name: 'Copy address' })).toHaveTextContent('Copied');
  });

  it('reports an honest error when clipboard access fails', async () => {
    const user = userEvent.setup();
    const writeText = vi.fn().mockRejectedValue(new Error('Denied'));
    Object.defineProperty(navigator, 'clipboard', {
      value: { writeText },
      configurable: true,
    });

    render(<CopyButton value="GABC123" label="Copy address" />);
    await user.click(screen.getByRole('button', { name: 'Copy address' }));

    await waitFor(() =>
      expect(screen.getByRole('status')).toHaveTextContent(
        'Could not copy. Select the text and copy it manually.',
      ),
    );
  });
});

describe('FeeBreakdown', () => {
  it('shows network fee, service fee and total', () => {
    render(<FeeBreakdown networkFee="0.00001 XLM" serviceFee="0 XLM (MVP)" total="10.00001 XLM" />);

    expect(screen.getByText('Network fee')).toBeInTheDocument();
    expect(screen.getByText('OrbitPay AI service fee')).toBeInTheDocument();
    expect(screen.getByText('0 XLM (MVP)')).toBeInTheDocument();
    expect(screen.getByText('Total debit estimate')).toBeInTheDocument();
  });
});
