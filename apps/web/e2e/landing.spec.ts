import { expect, test } from '@playwright/test';
import {
  expectNoHorizontalOverflow,
  expectNoSeriousA11y,
  screenshotPath,
  setTheme,
  waitForImages,
} from './helpers';

test.describe('Landing page', () => {
  test('shows the focused landing sections without overflow at 320, 360, 375, 390, 430, 768, 1024 and 1440', async ({
    page,
  }) => {
    test.setTimeout(120_000);
    for (const width of [320, 360, 375, 390, 430, 768, 1024, 1440]) {
      await page.setViewportSize({ width, height: 900 });
      await page.goto('/');
      await expect(
        page.getByRole('heading', {
          level: 1,
          name: 'Send money with AI. Stay in control.',
        }),
      ).toBeVisible();

      await expect(page.locator('main > section')).toHaveCount(6);
      for (const id of ['features', 'journey', 'security', 'assets', 'final-cta']) {
        await expect(page.locator(`#${id}`)).toBeAttached();
      }
      for (const id of ['how-it-works', 'stellar', 'pricing', 'faq']) {
        await expect(page.locator(`#${id}`)).toHaveCount(0);
      }

      const heroAmbient = page.locator('.hero__ambient');
      await expect(heroAmbient).toHaveCount(1);
      await expect(heroAmbient).toHaveAttribute('aria-hidden', 'true');
      await expect(heroAmbient).toHaveCSS('pointer-events', 'none');
      await expect(page.locator('.hero-preview-ambient')).toHaveAttribute('aria-hidden', 'true');
      await expect(
        page.getByRole('img', {
          name: /Illustrative Nuvora payment workspace example/,
        }),
      ).toBeVisible();
      await expect(page.locator('#journey .journey-step')).toHaveCount(4);
      await expect(page.locator('#journey')).toContainText('All four steps run on Stellar Testnet');
      await expect(page.locator('#features .benefit-card')).toHaveCount(3);
      await expect(page.locator('#features')).toContainText('What you can do with Nuvora');
      await expect(page.locator('#assets .benefit-card')).toHaveCount(2);
      await expect(page.locator('#assets')).toContainText('Supported assets and Testnet status');
      await expect(page.locator('#security .security-list__item')).toHaveCount(3);
      await expect(page.locator('#security')).toContainText(
        'Security features are subject to implementation and verification. No independent security audit is claimed.',
      );

      await expect(page.getByText('Stellar Testnet · Mainnet not enabled').first()).toBeVisible();
      await expect(page.getByRole('navigation', { name: 'Landing page sections' })).toHaveCount(0);
      const exploreLinks = page.getByRole('link', { name: 'Explore Nuvora' });
      await expect(exploreLinks).toHaveCount(2);
      await expect(exploreLinks.first()).toHaveAttribute('href', '/dashboard');
      await expect(page.getByRole('link', { name: 'See how it works' })).toHaveAttribute(
        'href',
        '#journey',
      );

      const footer = page.getByRole('contentinfo');
      await expect(footer).toContainText('How it works');
      await expect(footer).toContainText('Help and Support');
      await expect(footer).toContainText('Stellar Testnet');
      await expect(footer).not.toContainText('Privacy');
      await expect(footer).not.toContainText('Terms');

      const layout = await page.evaluate(() => {
        const rect = (selector: string) => {
          const element = document.querySelector(selector);
          if (!element) return null;
          const box = element.getBoundingClientRect();
          return { y: box.y, height: box.height };
        };
        const clipped = Array.from(
          document.querySelectorAll(
            '.hero-preview, .benefit-card, .journey-step, .security-panel__copy, .security-list, .cta-panel__title, .cta-panel__body, .cta-panel__actions, .landing-footer',
          ),
        )
          .filter((element) => element.scrollWidth > element.clientWidth + 1)
          .map((element) => element.className);
        const stage = document.querySelector('.journey__stage-wrap');
        return {
          clipped,
          headerHeight: rect('.landing-header')?.height ?? 0,
          headerFlexWrap: document.querySelector('.landing-header__inner')
            ? window.getComputedStyle(document.querySelector('.landing-header__inner') as Element)
                .flexWrap
            : '',
          brand: rect('.landing-header__brand'),
          actions: rect('.landing-header__actions'),
          brandHeight: rect('.landing-header__brand')?.height ?? 0,
          themeHeight: rect('.landing-header .theme-toggle')?.height ?? 0,
          connectHeight: rect('.landing-header__connect')?.height ?? 0,
          stageDisplay: stage ? window.getComputedStyle(stage).display : '',
          previewHeight: rect('.hero-preview')?.height ?? 0,
          footerLinkHeights: Array.from(document.querySelectorAll('.landing-footer__links a')).map(
            (element) => element.getBoundingClientRect().height,
          ),
        };
      });
      expect(layout.clipped).toEqual([]);

      if (width <= 900) {
        expect(layout.headerHeight).toBeLessThanOrEqual(68);
        expect(layout.headerFlexWrap).toBe('nowrap');
        expect(Math.abs((layout.brand?.y ?? 0) - (layout.actions?.y ?? 0))).toBeLessThan(12);
        expect(layout.brandHeight).toBeGreaterThanOrEqual(44);
        expect(layout.themeHeight).toBeGreaterThanOrEqual(44);
        expect(layout.connectHeight).toBeGreaterThanOrEqual(44);
        expect(layout.stageDisplay).toBe('none');
        for (const height of layout.footerLinkHeights) {
          expect(height).toBeGreaterThanOrEqual(44);
        }
        expect(layout.previewHeight).toBeLessThanOrEqual(600);
      } else {
        expect(layout.stageDisplay).not.toBe('none');
      }

      await expectNoHorizontalOverflow(page);
    }
  });

  test('payment journey stage follows the active step while scrolling', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto('/');
    const journey = page.locator('#journey');
    await journey.scrollIntoViewIfNeeded();
    await expect(journey.locator('.journey-stage')).toBeVisible();

    const steps = page.locator('.journey-step');
    await expect(steps).toHaveCount(4);

    const alignStepWithFocus = (index: number) =>
      steps.nth(index).evaluate((element) => {
        const rect = element.getBoundingClientRect();
        const focusCenter = window.innerHeight * 0.42;
        window.scrollBy({
          top: rect.top + rect.height / 2 - focusCenter,
          left: 0,
          behavior: 'instant',
        });
      });

    await alignStepWithFocus(1);
    await expect(steps.nth(1)).toHaveClass(/journey-step--active/);
    await expect(journey.locator('.journey-stage')).toHaveAttribute(
      'aria-label',
      /payment review with clear details/i,
    );

    await alignStepWithFocus(2);
    await expect(steps.nth(2)).toHaveClass(/journey-step--active/);
    await expect(journey.locator('.journey-stage')).toHaveAttribute(
      'aria-label',
      /wallet-controlled payment approval/i,
    );

    await alignStepWithFocus(3);
    await expect(steps.nth(3)).toHaveClass(/journey-step--active/);
    await expect(journey.locator('.journey-stage')).toHaveAttribute(
      'aria-label',
      /validated Stellar ledger verification/i,
    );

    await page.setViewportSize({ width: 375, height: 800 });
    await page.goto('/');
    await expect(page.locator('.journey__stage-wrap')).toBeHidden();
    await expect(page.locator('.journey-step')).toHaveCount(4);
    await expect(page.locator('.journey-step').first()).toBeVisible();
  });

  test('captures desktop and mobile screenshots in light and dark themes', async ({
    page,
  }, testInfo) => {
    test.setTimeout(60_000);
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto('/');
    await waitForImages(page);

    await setTheme(page, 'light');
    await page.screenshot({
      path: screenshotPath(testInfo, 'landing-desktop-light.png'),
      fullPage: true,
    });

    await setTheme(page, 'dark');
    await page.screenshot({
      path: screenshotPath(testInfo, 'landing-desktop-dark.png'),
      fullPage: true,
    });

    await page.setViewportSize({ width: 375, height: 812 });
    await setTheme(page, 'light');
    await expectNoHorizontalOverflow(page);
    await page.screenshot({
      path: screenshotPath(testInfo, 'landing-mobile-375-light.png'),
      fullPage: true,
    });

    await setTheme(page, 'dark');
    await expectNoHorizontalOverflow(page);
    await page.screenshot({
      path: screenshotPath(testInfo, 'landing-mobile-375-dark.png'),
      fullPage: true,
    });

    await page.setViewportSize({ width: 320, height: 760 });
    await setTheme(page, 'light');
    await expectNoHorizontalOverflow(page);
    await page.screenshot({
      path: screenshotPath(testInfo, 'landing-mobile-light.png'),
      fullPage: true,
    });

    await setTheme(page, 'dark');
    await expectNoHorizontalOverflow(page);
    await page.screenshot({
      path: screenshotPath(testInfo, 'landing-mobile-dark.png'),
      fullPage: true,
    });
  });

  test('Connect Wallet opens the Freighter dialog with keyboard focus handling', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 320, height: 760 });
    await page.goto('/');
    const opener = page.getByRole('button', { name: 'Connect Wallet' }).first();
    await opener.click();

    const dialog = page.getByRole('dialog', {
      name: 'Connect Freighter Wallet',
    });
    await expect(dialog).toBeVisible();
    await expect(dialog).toContainText(
      'Connect your Freighter browser extension to share your public address on Stellar Testnet.',
    );
    await expect(dialog).toContainText(
      'Nuvora will never ask for your private key, recovery phrase or wallet password.',
    );
    await expect(dialog).toContainText('Freighter was not found', { timeout: 5_000 });
    await expect(page.locator('.modal__close')).toBeFocused();

    await page.keyboard.press('Shift+Tab');
    await expect(page.locator('.modal__footer button')).toBeFocused();
    await page.keyboard.press('Tab');
    await expect(page.locator('.modal__close')).toBeFocused();

    await page.keyboard.press('Escape');
    await expect(dialog).toBeHidden();
    await expect(opener).toBeFocused();
  });

  test('respects reduced motion preferences for landing animations and reveals', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.emulateMedia({ reducedMotion: 'no-preference' });
    await page.goto('/');
    await expect(page.locator('.hero-preview')).toHaveCSS('animation-name', 'landing-preview-in');
    await expect(page.locator('.hero-float').first()).toHaveCSS('animation-name', 'landing-float');
    await expect(page.locator('.hero__orb').first()).toHaveCSS(
      'animation-name',
      'landing-orb-drift-a',
    );
    await expect(page.locator('.hero__particles span').first()).toHaveCSS(
      'animation-name',
      'landing-particle-float',
    );

    await page.emulateMedia({ reducedMotion: 'reduce' });
    await expect(page.locator('.hero-preview')).toHaveCSS('animation-name', 'none');
    await expect(page.locator('.hero-float').first()).toHaveCSS('animation-name', 'none');
    await expect(page.locator('.hero__orb').first()).toHaveCSS('animation-name', 'none');
    await expect(page.locator('.hero__particles span').first()).toHaveCSS('animation-name', 'none');
    await expect(page.locator('.benefit-card').first()).toHaveCSS('opacity', '1');

    await page.setViewportSize({ width: 375, height: 800 });
    await page.emulateMedia({ reducedMotion: 'no-preference' });
    await expect(page.locator('.hero__orb').first()).toHaveCSS(
      'animation-name',
      'landing-orb-drift-a',
    );
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await expect(page.locator('.hero__orb').first()).toHaveCSS('animation-name', 'none');
  });

  test('renders the string field behind the hero and keeps the hero usable', async ({ page }) => {
    await page.goto('/');

    const field = page.locator('.hero__string-field');
    await expect(field).toHaveAttribute('aria-hidden', 'true');
    await expect(field).toHaveCSS('pointer-events', 'none');
    const canvas = field.locator('canvas');
    await expect(canvas).toBeVisible();
    const box = await canvas.boundingBox();
    expect(box?.width ?? 0).toBeGreaterThan(200);
    expect(box?.height ?? 0).toBeGreaterThan(200);

    const cta = page.locator('.hero').getByRole('link', { name: 'Explore Nuvora' });
    const ctaBox = await cta.boundingBox();
    if (ctaBox === null) throw new Error('Missing hero call to action');
    const topmost = await page.evaluate(
      ({ x, y }) => {
        const element = document.elementFromPoint(x, y);
        return element?.closest('a')?.textContent?.trim() ?? '';
      },
      { x: ctaBox.x + ctaBox.width / 2, y: ctaBox.y + ctaBox.height / 2 },
    );
    expect(topmost).toContain('Explore Nuvora');

    const before = await canvas.evaluate((element) => element.toDataURL());
    await page.mouse.move(ctaBox.x + 40, ctaBox.y - 120);
    await page.mouse.move(ctaBox.x + 160, ctaBox.y - 80);
    await page.waitForTimeout(250);
    const after = await canvas.evaluate((element) => element.toDataURL());
    expect(after).not.toBe(before);

    await cta.click();
    await expect(page).toHaveURL(/\/dashboard$/);
  });

  test('keeps the string field static when reduced motion is requested', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.goto('/');
    const canvas = page.locator('.hero__string-field canvas');
    await expect(canvas).toBeVisible();

    const first = await canvas.evaluate((element) => element.toDataURL());
    await page.mouse.move(240, 220);
    await page.waitForTimeout(300);
    const second = await canvas.evaluate((element) => element.toDataURL());
    expect(second).toBe(first);
  });

  test('stops the string field loop while the hero is offscreen', async ({ page }) => {
    await page.goto('/');
    const canvas = page.locator('.hero__string-field canvas');
    await expect(canvas).toBeVisible();

    await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
    await page.waitForTimeout(400);
    const first = await canvas.evaluate((element) => element.toDataURL());
    await page.waitForTimeout(400);
    const second = await canvas.evaluate((element) => element.toDataURL());
    expect(second).toBe(first);
  });

  test('has no serious accessibility violations in light and dark', async ({ page }) => {
    test.setTimeout(90_000);
    for (const theme of ['light', 'dark'] as const) {
      await page.setViewportSize({ width: 1440, height: 900 });
      await page.goto('/');
      await setTheme(page, theme);
      await waitForImages(page);
      await expectNoSeriousA11y(page, `landing ${theme}`);
    }

    await page.setViewportSize({ width: 375, height: 812 });
    await page.goto('/');
    await waitForImages(page);
    await expectNoSeriousA11y(page, 'landing mobile');
  });

  test('keeps the skip link off screen until it receives focus', async ({ page }) => {
    await page.goto('/');
    const skipLink = page.locator('.app-shell .skip-link, .skip-link').first();
    const hiddenBox = await skipLink.evaluate((element) => {
      const box = element.getBoundingClientRect();
      return { top: box.top, bottom: box.bottom };
    });
    expect(hiddenBox.bottom).toBeLessThanOrEqual(0);

    await page.keyboard.press('Tab');
    await expect(skipLink).toBeFocused();
    const visibleBox = await skipLink.evaluate((element) => {
      const box = element.getBoundingClientRect();
      return { top: box.top, bottom: box.bottom };
    });
    expect(visibleBox.top).toBeGreaterThanOrEqual(0);
  });

  test('skip link is the first keyboard stop and has a visible focus outline', async ({ page }) => {
    await page.goto('/');
    await page.keyboard.press('Tab');
    const skipLink = page.getByRole('link', { name: 'Skip to content' });
    await expect(skipLink).toBeFocused();
    const outline = await skipLink.evaluate((element) => {
      const style = window.getComputedStyle(element);
      return { width: style.outlineWidth, style: style.outlineStyle };
    });
    expect(outline.style).not.toBe('none');
    expect(parseFloat(outline.width)).toBeGreaterThanOrEqual(2);

    await page.keyboard.press('Tab');
    const brand = page.locator('.landing-header__brand');
    await expect(brand).toBeFocused();
  });
});
