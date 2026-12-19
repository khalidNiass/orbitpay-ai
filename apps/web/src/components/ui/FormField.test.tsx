import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { AmountInput, TextField } from './FormField';

describe('Form fields', () => {
  it('links helper text and error text to the input', () => {
    render(
      <TextField
        label="Recipient address"
        hint="Paste a Stellar public address."
        error="Enter a valid Stellar address."
      />,
    );

    const input = screen.getByLabelText('Recipient address');
    expect(input).toHaveAttribute('aria-invalid', 'true');
    const describedBy = input.getAttribute('aria-describedby') ?? '';
    expect(describedBy).not.toBe('');
    expect(screen.getByText('Paste a Stellar public address.')).toHaveAttribute(
      'id',
      expect.stringContaining('-hint'),
    );
    expect(screen.getByRole('alert')).toHaveTextContent('Enter a valid Stellar address.');
  });

  it('renders an amount input with a visible asset suffix', () => {
    render(<AmountInput label="Amount" asset="USDC" />);

    expect(screen.getByLabelText('Amount')).toHaveAttribute('inputmode', 'decimal');
    expect(screen.getByText('USDC')).toBeInTheDocument();
  });
});
