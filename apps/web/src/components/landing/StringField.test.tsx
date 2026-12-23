import { render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { StringField } from './StringField';

interface FakeContext {
  readonly calls: string[];
}

function installFakeCanvas(): FakeContext {
  const calls: string[] = [];
  const context = new Proxy(
    {
      setTransform: () => calls.push('setTransform'),
      clearRect: () => calls.push('clearRect'),
      beginPath: () => calls.push('beginPath'),
      moveTo: () => calls.push('moveTo'),
      lineTo: () => calls.push('lineTo'),
      stroke: () => calls.push('stroke'),
      arc: () => calls.push('arc'),
      fill: () => calls.push('fill'),
    },
    {
      get(target, key) {
        if (key in target) return Reflect.get(target, key);
        return 0;
      },
      set() {
        return true;
      },
    },
  );
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(
    context as unknown as CanvasRenderingContext2D,
  );
  return { calls };
}

function installFrames(): { frames: number; cancelled: number[] } {
  const state = { frames: 0, cancelled: [] as number[] };
  vi.spyOn(window, 'requestAnimationFrame').mockImplementation((callback: FrameRequestCallback) => {
    state.frames += 1;
    if (state.frames > 1) return state.frames;
    callback(16);
    return state.frames;
  });
  vi.spyOn(window, 'cancelAnimationFrame').mockImplementation((id: number) => {
    state.cancelled.push(id);
  });
  return state;
}

interface DrawnPoint {
  x: number;
  y: number;
}

function installRecordingCanvas(): { paths: DrawnPoint[][] } {
  const paths: DrawnPoint[][] = [];
  let current: DrawnPoint[] | null = null;
  const context = {
    setTransform: () => undefined,
    clearRect: () => undefined,
    beginPath: () => {
      current = [];
      paths.push(current);
    },
    moveTo: (x: number, y: number) => current?.push({ x, y }),
    lineTo: (x: number, y: number) => current?.push({ x, y }),
    stroke: () => undefined,
    arc: () => undefined,
    fill: () => undefined,
  };
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(
    context as unknown as CanvasRenderingContext2D,
  );
  return { paths };
}

function installManualFrames(): { flush: (timestamp: number) => void } {
  const queue: FrameRequestCallback[] = [];
  vi.spyOn(window, 'requestAnimationFrame').mockImplementation((callback) => {
    queue.push(callback);
    return queue.length;
  });
  vi.spyOn(window, 'cancelAnimationFrame').mockImplementation(() => undefined);
  return {
    flush: (timestamp) => {
      for (const callback of queue.splice(0, queue.length)) callback(timestamp);
    },
  };
}

function mockHeroSize(width: number, height: number): void {
  vi.spyOn(Element.prototype, 'getBoundingClientRect').mockReturnValue({
    x: 0,
    y: 0,
    left: 0,
    top: 0,
    right: width,
    bottom: height,
    width,
    height,
    toJSON: () => ({}),
  } as DOMRect);
}

function xAt(paths: DrawnPoint[][], base: number, y: number): number {
  for (const path of paths) {
    const point = path.find((entry) => entry.y === y);
    if (point !== undefined && Math.abs(point.x - base) < 30) return point.x;
  }
  return Number.NaN;
}

function mockReducedMotion(matches: boolean): void {
  vi.spyOn(window, 'matchMedia').mockImplementation(
    (query: string) =>
      ({
        matches: query.includes('prefers-reduced-motion') ? matches : false,
        media: query,
        onchange: null,
        addListener: () => undefined,
        removeListener: () => undefined,
        addEventListener: () => undefined,
        removeEventListener: () => undefined,
        dispatchEvent: () => false,
      }) as unknown as MediaQueryList,
  );
}

function renderInHero() {
  return render(
    <section className="hero">
      <StringField />
      <h1>Hero copy</h1>
    </section>,
  );
}

beforeEach(() => {
  vi.restoreAllMocks();
});

describe('String field', () => {
  it('renders a decorative canvas that does not expose content to assistive technology', () => {
    installFakeCanvas();
    installFrames();
    mockReducedMotion(true);
    const { container } = renderInHero();

    const canvas = container.querySelector('canvas');
    expect(canvas).not.toBeNull();
    expect(canvas?.closest('[aria-hidden="true"]')).not.toBeNull();
    expect(screen.getByRole('heading', { name: 'Hero copy' })).toBeInTheDocument();
  });

  it('draws a single static frame and does not start a loop under reduced motion', () => {
    const fake = installFakeCanvas();
    const frames = installFrames();
    mockReducedMotion(true);
    renderInHero();

    expect(fake.calls).toContain('clearRect');
    expect(fake.calls).toContain('stroke');
    expect(frames.frames).toBe(0);
  });

  it('animates when motion is allowed and cancels the frame on unmount', () => {
    const fake = installFakeCanvas();
    const frames = installFrames();
    mockReducedMotion(false);
    const { unmount } = renderInHero();

    expect(frames.frames).toBeGreaterThan(0);
    expect(fake.calls).toContain('stroke');

    unmount();
    expect(frames.cancelled.length).toBeGreaterThan(0);
  });

  it('pushes strings outward in a circle and leaves the rest of the column straight', () => {
    // 800 wide gives a 26px gap: strings at 374, 400, 426, 452, ...
    // The gap between two strings is compared inside one frame, so the gentle
    // ambient wave does not affect the assertion.
    const { paths } = installRecordingCanvas();
    mockHeroSize(800, 600);
    const frames = installManualFrames();
    mockReducedMotion(false);

    const { container } = renderInHero();
    const hero = container.querySelector('.hero');
    if (hero === null) throw new Error('Missing hero');
    hero.dispatchEvent(
      new PointerEvent('pointermove', { clientX: 413, clientY: 300, bubbles: true }),
    );
    for (let index = 0; index < 20; index += 1) frames.flush(500 + index * 50);

    const pushed = paths.slice(paths.length - 31);
    expect(pushed.length).toBe(31);
    const gap = (left: number, right: number, y: number) =>
      xAt(pushed, right, y) - xAt(pushed, left, y);

    // The two strings beside the cursor part outward: 26px becomes ~58px.
    expect(gap(400, 426, 300)).toBeGreaterThan(45);
    // A string one gap further out (39px away) is outside the circle.
    expect(gap(374, 400, 300)).toBeLessThan(40);
    // There is no vertical tail: 120px below and 120px above stay at rest.
    expect(gap(400, 426, 420)).toBeLessThan(40);
    expect(gap(400, 426, 180)).toBeLessThan(40);
  });

  it('survives pointer moves and clicks on the hero without blocking them', () => {
    installFakeCanvas();
    installFrames();
    mockReducedMotion(false);
    const { container } = renderInHero();
    const hero = container.querySelector('.hero');
    expect(hero).not.toBeNull();

    expect(() => {
      hero?.dispatchEvent(
        new PointerEvent('pointermove', { clientX: 120, clientY: 90, bubbles: true }),
      );
      hero?.dispatchEvent(
        new PointerEvent('pointerdown', { clientX: 120, clientY: 90, bubbles: true }),
      );
      hero?.dispatchEvent(new PointerEvent('pointerleave', { bubbles: true }));
    }).not.toThrow();
  });

  it('does nothing when the browser has no canvas context', () => {
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
    const frames = installFrames();
    mockReducedMotion(false);

    expect(() => renderInHero()).not.toThrow();
    expect(frames.frames).toBe(0);
  });
});
