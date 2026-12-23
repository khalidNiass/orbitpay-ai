import { useEffect, useRef } from 'react';

/**
 * Ambient "string field" behind the hero content.
 *
 * Vertical strings sit on a fixed gap. The pointer bends the strings it moves
 * past, the nearest string glows in OrbitPay blue and particles run along it.
 * The canvas never receives pointer events, so links, buttons, keyboard focus
 * and text selection work as before.
 */

interface StringFieldProps {
  readonly className?: string | undefined;
}

interface Palette {
  readonly line: string;
  readonly glow: string;
  readonly particle: string;
  readonly highlight: string;
}

interface Particle {
  u: number;
  speed: number;
  bright: boolean;
  home: number;
}

const FALLBACK_PALETTE: Palette = {
  line: 'rgba(148, 180, 255, 0.22)',
  glow: '#2563eb',
  particle: 'rgba(191, 219, 254, 0.78)',
  highlight: '#ffffff',
};

const GAP_DESKTOP = 10;
const GAP_TABLET = 26;
const GAP_MOBILE = 30;
const REACH = 55;
const PUSH = 20;
const AMBIENT_AMPLITUDE = 9.5;
const AMBIENT_SPEED = 1.9;
const PARTICLE_SPEED = 0.085;
const MAX_DEVICE_PIXEL_RATIO = 2.5;
const STIFFNESS = 18;
const DAMPING = 9;

/** Smooth 0..1 falloff: 1 at the pointer, 0 at the edge of REACH. */
function reachFalloff(distance: number): number {
  const t = 1 - (distance / REACH) ** 2;
  if (t <= 0) return 0;
  return t * t;
}

/** Soft side switch, so a string never snaps when the cursor crosses it. */
function smoothSide(offset: number): number {
  return Math.tanh(offset / 4);
}

function readPalette(element: HTMLElement): Palette {
  const styles = window.getComputedStyle(element);
  const read = (name: string, fallback: string): string =>
    styles.getPropertyValue(name).trim() || fallback;
  return {
    line: read('--landing-string', FALLBACK_PALETTE.line),
    glow: read('--landing-string-glow', FALLBACK_PALETTE.glow),
    particle: read('--landing-string-particle', FALLBACK_PALETTE.particle),
    highlight: read('--landing-string-highlight', FALLBACK_PALETTE.highlight),
  };
}

function gapForWidth(width: number): number {
  if (width < 640) return GAP_MOBILE;
  if (width < 1024) return GAP_TABLET;
  return GAP_DESKTOP;
}

function particleCountForWidth(width: number): number {
  if (width < 640) return 4;
  if (width < 1024) return 6;
  return 9;
}

function prefersReducedMotion(): boolean {
  return (
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(prefers-reduced-motion: reduce)').matches
  );
}

export function StringField({ className = '' }: StringFieldProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (canvas === null) return;
    const context = canvas.getContext('2d');
    if (context === null) return;

    const surface = canvas.closest<HTMLElement>('.hero') ?? canvas.parentElement;
    if (surface === null) return;

    let width = 0;
    let height = 0;
    let gap = GAP_DESKTOP;
    let xs: number[] = [];
    let phase: number[] = [];
    // Horizontal push for each string, rebuilt on every frame.
    let pushAmounts: number[] = [];
    // Eased pointer influence (0..1). The spatial shape comes from the
    // circular falloff, this value only fades the whole field in and out.
    let strength = 0;
    let strengthVelocity = 0;
    let particles: Particle[] = [];
    let palette = readPalette(canvas);

    let pointerX = 0;
    let pointerY = 0;
    let pointerActive = false;
    let nearest = -1;

    let frame = 0;
    let lastTime = 0;
    let elapsed = 0;
    let inView = true;
    let pageVisible = !document.hidden;
    let reduced = prefersReducedMotion();

    const stringX = (index: number, y: number, time: number): number => {
      const base = xs[index] ?? 0;
      const push = pushAmounts[index] ?? 0;
      const pin = Math.sin((Math.PI * y) / Math.max(height, 1));
      const ambient = reduced
        ? 0
        : AMBIENT_AMPLITUDE *
          Math.sin((y / Math.max(height, 1)) * Math.PI * 3 + (phase[index] ?? 0) + time) *
          pin;
      if (!pointerActive || reduced || strength < 0.001) return base + ambient;

      // Circular field: the push falls to zero at REACH pixels from the
      // pointer in every direction, so there is no vertical tail.
      const dx = base - pointerX;
      const dy = y - pointerY;
      return base + push * reachFalloff(Math.hypot(dx, dy)) + ambient;
    };

    const resize = (): void => {
      const rect = surface.getBoundingClientRect();
      width = Math.max(1, Math.round(rect.width));
      height = Math.max(1, Math.round(rect.height));
      const ratio = Math.min(window.devicePixelRatio || 1, MAX_DEVICE_PIXEL_RATIO);
      canvas.width = Math.round(width * ratio);
      canvas.height = Math.round(height * ratio);
      context.setTransform(ratio, 0, 0, ratio, 0, 0);

      gap = gapForWidth(width);
      const count = Math.max(2, Math.floor(width / gap) + 1);
      const offset = (width - (count - 1) * gap) / 2;
      xs = Array.from({ length: count }, (_, index) => offset + index * gap);
      pushAmounts = new Array<number>(count).fill(0);
      phase = Array.from({ length: count }, (_, index) => (index % 7) * 0.9);
      particles = Array.from({ length: particleCountForWidth(width) }, (_, index) => ({
        u: (index / Math.max(1, particleCountForWidth(width))) % 1,
        speed: PARTICLE_SPEED * (0.7 + (index % 3) * 0.25),
        bright: index % 4 === 0,
        home: (index * 5) % Math.max(1, count),
      }));
    };

    const draw = (time: number): void => {
      context.clearRect(0, 0, width, height);
      if (xs.length === 0) return;

      const step = width < 640 ? 12 : 10;
      context.lineWidth = 1;
      for (let index = 0; index < xs.length; index += 1) {
        const isNearest = index === nearest && pointerActive && !reduced;
        context.beginPath();
        for (let y = 0; y <= height; y += step) {
          const x = stringX(index, y, time);
          if (y === 0) context.moveTo(x, y);
          else context.lineTo(x, y);
        }
        if (isNearest) {
          context.strokeStyle = palette.glow;
          context.globalAlpha = 0.85;
          context.lineWidth = 1.6;
          context.shadowColor = palette.glow;
          context.shadowBlur = 16;
        } else {
          context.strokeStyle = palette.line;
          context.globalAlpha = 1;
          context.lineWidth = 1;
          context.shadowBlur = 0;
        }
        context.stroke();
      }

      context.shadowBlur = 0;
      context.globalAlpha = 1;

      if (reduced) return;

      for (const particle of particles) {
        const target = nearest >= 0 ? nearest : particle.home;
        const y = particle.u * height;
        const x = stringX(target, y, time);
        context.beginPath();
        context.arc(x, y, particle.bright ? 1.9 : 1.3, 0, Math.PI * 2);
        context.fillStyle = particle.bright ? palette.highlight : palette.particle;
        if (particle.bright) {
          context.shadowColor = palette.glow;
          context.shadowBlur = 10;
        }
        context.fill();
        context.shadowBlur = 0;
        particle.u += particle.speed * 0.016;
        if (particle.u > 1) {
          particle.u = 0;
          particle.home = Math.floor(Math.random() * Math.max(1, xs.length));
        }
      }
    };

    const stepPhysics = (deltaSeconds: number): void => {
      if (pointerActive && !reduced) {
        nearest = -1;
        let best = Number.POSITIVE_INFINITY;
        for (let index = 0; index < xs.length; index += 1) {
          const distance = Math.abs((xs[index] ?? 0) - pointerX);
          if (distance < best) {
            best = distance;
            nearest = index;
          }
        }
        if (best > REACH * 0.5) nearest = -1;
      } else {
        nearest = -1;
      }

      const target = pointerActive && !reduced ? 1 : 0;
      const spring = (target - strength) * STIFFNESS;
      strengthVelocity += (spring - strengthVelocity * DAMPING) * deltaSeconds;
      strength = Math.min(1.4, Math.max(0, strength + strengthVelocity * deltaSeconds));
      if (strength === 0 && Math.abs(strengthVelocity) < 0.01) strengthVelocity = 0;

      for (let index = 0; index < xs.length; index += 1) {
        pushAmounts[index] = strength * PUSH * smoothSide((xs[index] ?? 0) - pointerX);
      }
    };

    const loop = (timestamp: number): void => {
      const delta = lastTime === 0 ? 0.016 : Math.min((timestamp - lastTime) / 1000, 0.05);
      lastTime = timestamp;
      elapsed += delta * AMBIENT_SPEED;
      stepPhysics(delta);
      draw(elapsed);
      frame = window.requestAnimationFrame(loop);
    };

    const canAnimate = (): boolean => !reduced && inView && pageVisible;

    const syncLoop = (): void => {
      if (canAnimate()) {
        if (frame === 0) {
          lastTime = 0;
          frame = window.requestAnimationFrame(loop);
        }
        return;
      }
      if (frame !== 0) {
        window.cancelAnimationFrame(frame);
        frame = 0;
      }
      if (reduced) draw(0);
    };

    const handlePointerMove = (event: PointerEvent): void => {
      const rect = surface.getBoundingClientRect();
      pointerX = event.clientX - rect.left;
      pointerY = event.clientY - rect.top;
      pointerActive = pointerX >= 0 && pointerY >= 0 && pointerX <= rect.width;
    };

    const handlePointerLeave = (): void => {
      pointerActive = false;
      nearest = -1;
    };

    const handlePointerDown = (event: PointerEvent): void => {
      handlePointerMove(event);
      if (!pointerActive || reduced) return;
      strengthVelocity += 1.8;
    };

    const handleVisibility = (): void => {
      pageVisible = !document.hidden;
      syncLoop();
    };

    const mediaQuery =
      typeof window.matchMedia === 'function'
        ? window.matchMedia('(prefers-reduced-motion: reduce)')
        : null;
    const handleMotionPreference = (): void => {
      reduced = mediaQuery?.matches ?? false;
      syncLoop();
    };

    const themeObserver =
      typeof MutationObserver === 'undefined'
        ? null
        : new MutationObserver(() => {
            palette = readPalette(canvas);
          });
    themeObserver?.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ['data-theme', 'class'],
    });

    const resizeObserver =
      typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(() => resize());
    if (resizeObserver !== null) resizeObserver.observe(surface);
    else window.addEventListener('resize', resize);

    surface.addEventListener('pointermove', handlePointerMove, { passive: true });
    surface.addEventListener('pointerdown', handlePointerDown, { passive: true });
    surface.addEventListener('pointerleave', handlePointerLeave, { passive: true });
    document.addEventListener('visibilitychange', handleVisibility);
    mediaQuery?.addEventListener('change', handleMotionPreference);

    let intersectionObserver: IntersectionObserver | null = null;
    if (typeof IntersectionObserver !== 'undefined') {
      intersectionObserver = new IntersectionObserver(
        (entries) => {
          inView = entries.some((entry) => entry.isIntersecting);
          syncLoop();
        },
        { threshold: 0 },
      );
      intersectionObserver.observe(canvas);
    }

    resize();
    syncLoop();

    return () => {
      if (frame !== 0) window.cancelAnimationFrame(frame);
      surface.removeEventListener('pointermove', handlePointerMove);
      surface.removeEventListener('pointerdown', handlePointerDown);
      surface.removeEventListener('pointerleave', handlePointerLeave);
      document.removeEventListener('visibilitychange', handleVisibility);
      mediaQuery?.removeEventListener('change', handleMotionPreference);
      resizeObserver?.disconnect();
      intersectionObserver?.disconnect();
      themeObserver?.disconnect();
      window.removeEventListener('resize', resize);
    };
  }, []);

  return (
    <div className={`hero__string-field ${className}`.trim()} aria-hidden="true">
      <canvas ref={canvasRef} className="string-field" />
    </div>
  );
}
