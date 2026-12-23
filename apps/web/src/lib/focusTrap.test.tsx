import { useRef } from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { getFocusableElements, useFocusTrap } from './focusTrap';

function Trap({
  active,
  onClose,
  withFocusable = true,
}: {
  active: boolean;
  onClose: () => void;
  withFocusable?: boolean;
}) {
  const containerRef = useRef<HTMLDivElement>(null);
  useFocusTrap(active, onClose, containerRef);
  return (
    <div ref={containerRef} data-testid="trap" tabIndex={-1}>
      {withFocusable ? (
        <>
          <button type="button">first</button>
          <button type="button" disabled>
            disabled
          </button>
          <a href="#target">link</a>
          <input type="hidden" value="" readOnly />
          <div tabIndex={-1}>not focusable</div>
        </>
      ) : null}
    </div>
  );
}

afterEach(() => {
  document.body.style.overflow = '';
});

describe('getFocusableElements', () => {
  it('skips disabled controls and tabindex -1 elements', () => {
    render(<Trap active={false} onClose={() => undefined} />);
    const container = screen.getByTestId('trap');
    const labels = getFocusableElements(container).map((element) => element.textContent);
    expect(labels).toEqual(['first', 'link']);
  });
});

describe('useFocusTrap', () => {
  it('moves focus to the first focusable element and locks body scroll', () => {
    render(<Trap active onClose={() => undefined} />);
    expect(document.activeElement?.textContent).toBe('first');
    expect(document.body.style.overflow).toBe('hidden');
  });

  it('closes on Escape and prevents the default action', () => {
    const onClose = vi.fn();
    render(<Trap active onClose={onClose} />);
    const event = new KeyboardEvent('keydown', { key: 'Escape', cancelable: true });
    document.dispatchEvent(event);
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(event.defaultPrevented).toBe(true);
  });

  it('wraps Tab from the last element and Shift+Tab from the first element', () => {
    render(<Trap active onClose={() => undefined} />);
    const [first, second] = getFocusableElements(screen.getByTestId('trap'));
    expect(first && second).toBeTruthy();

    second?.focus();
    fireEvent.keyDown(document, { key: 'Tab' });
    expect(document.activeElement).toBe(first);

    first?.focus();
    fireEvent.keyDown(document, { key: 'Tab', shiftKey: true });
    expect(document.activeElement).toBe(second);
  });

  it('pulls focus back into the container when focus escapes', () => {
    render(
      <>
        <button type="button">outside</button>
        <Trap active onClose={() => undefined} />
      </>,
    );
    const outside = screen.getByText('outside');
    outside.focus();
    fireEvent.keyDown(document, { key: 'Tab' });
    expect(document.activeElement?.textContent).toBe('first');

    outside.focus();
    fireEvent.keyDown(document, { key: 'Tab', shiftKey: true });
    expect(document.activeElement?.textContent).toBe('link');
  });

  it('focuses the container when it has no focusable children', () => {
    render(<Trap active onClose={() => undefined} withFocusable={false} />);
    const container = screen.getByTestId('trap');
    expect(document.activeElement).toBe(container);

    fireEvent.keyDown(document, { key: 'Tab' });
    expect(document.activeElement).toBe(container);
  });

  it('restores the previous focus and body scroll on unmount', () => {
    const outside = document.createElement('button');
    outside.textContent = 'opener';
    document.body.appendChild(outside);
    outside.focus();

    const view = render(<Trap active onClose={() => undefined} />);
    expect(document.activeElement?.textContent).toBe('first');
    view.unmount();
    expect(document.activeElement).toBe(outside);
    expect(document.body.style.overflow).toBe('');

    outside.remove();
  });

  it('does nothing while inactive', () => {
    const onClose = vi.fn();
    render(<Trap active={false} onClose={onClose} />);
    expect(document.body.style.overflow).toBe('');
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(onClose).not.toHaveBeenCalled();
  });
});
