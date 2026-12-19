import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { Button } from './Button';

describe('Button', () => {
  it('renders its label and handles clicks', async () => {
    const user = userEvent.setup();
    const onClick = vi.fn();
    render(<Button onClick={onClick}>Send payment</Button>);

    const button = screen.getByRole('button', { name: 'Send payment' });
    await user.click(button);

    expect(onClick).toHaveBeenCalledTimes(1);
  });

  it('disables the button and exposes busy state while loading', () => {
    render(<Button isLoading>Save</Button>);

    const button = screen.getByRole('button', { name: 'Save' });
    expect(button).toBeDisabled();
    expect(button).toHaveAttribute('aria-busy', 'true');
  });

  it('applies variant, size and full-width classes', () => {
    render(
      <Button variant="secondary" size="sm" fullWidth>
        Secondary
      </Button>,
    );

    const button = screen.getByRole('button', { name: 'Secondary' });
    expect(button).toHaveClass('btn', 'btn--secondary', 'btn--sm', 'btn--full');
  });
});
