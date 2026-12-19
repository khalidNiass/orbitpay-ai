import { expect, test } from '@playwright/test';
import {
  appRoutes,
  expectNoHorizontalOverflow,
  expectNoSeriousA11y,
  screenshotPath,
  setTheme,
  waitForImages,
} from './helpers';

test.describe('Application shell and routes', () => {
  test('all nine routes render with a heading and layout', async ({ page }) => {
    const routes = [
      { path: '/', heading: 'Payments on Stellar, intelligently simplified.', app: false },
      ...appRoutes.map((route) => ({ ...route, app: true })),
    ];

    for (const route of routes) {
      await page.goto(route.path);
      await expect(page.getByRole('heading', { level: 1, name: route.heading })).toBeVisible();
      if (route.app) {
        await expect(page.getByRole('complementary')).toBeVisible();
        await expect(page.getByRole('banner')).toBeVisible();
        await expect(page.getByRole('main')).toContainText('This is a Phase 7 preview.');
        await expect(page.getByRole('link', { name: route.nav })).toHaveAttribute(
          'aria-current',
          'page',
        );
      }
    }
  });

  test('has no horizontal overflow on app routes at 320, 768 and 1440', async ({ page }) => {
    for (const route of appRoutes) {
      await page.setViewportSize({ width: 320, height: 800 });
      await page.goto(route.path);
      await expect(page.getByRole('heading', { level: 1, name: route.heading })).toBeVisible();
      await expectNoHorizontalOverflow(page);
    }

    for (const width of [768, 1440]) {
      await page.setViewportSize({ width, height: 900 });
      await page.goto('/dashboard');
      await expectNoHorizontalOverflow(page);
    }
  });

  test('shows sidebar on desktop and drawer navigation on mobile', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto('/dashboard');
    await expect(page.locator('.sidebar')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Open navigation' })).toBeHidden();

    await page.setViewportSize({ width: 768, height: 900 });
    await expect(page.locator('.sidebar')).toBeHidden();
    await expect(page.getByRole('button', { name: 'Open navigation' })).toBeVisible();

    await page.setViewportSize({ width: 320, height: 720 });
    await expectNoHorizontalOverflow(page);
    const menuButton = page.getByRole('button', { name: 'Open navigation' });
    await menuButton.click();

    const drawer = page.locator('#mobile-navigation');
    await expect(drawer).toBeVisible();
    await expect(page.getByRole('button', { name: 'Close navigation' })).toBeFocused();

    await page.keyboard.press('Shift+Tab');
    await expect(page.getByRole('link', { name: 'Back to home' })).toBeFocused();
    await page.keyboard.press('Tab');
    await expect(page.getByRole('button', { name: 'Close navigation' })).toBeFocused();

    await drawer.getByRole('link', { name: 'Settings' }).click();
    await expect(page).toHaveURL(/\/settings$/);
    await expect(page.getByRole('heading', { level: 1, name: 'Settings' })).toBeVisible();
    await expect(drawer).toBeHidden();
    await expect(menuButton).toBeFocused();

    await menuButton.click();
    await expect(drawer).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(drawer).toBeHidden();
    await expect(menuButton).toBeFocused();
  });

  test('account menu panel stays inside the viewport across mobile wrap boundaries', async ({
    page,
  }) => {
    test.setTimeout(60_000);

    for (const width of [422, 423, 430, 485, 486] as const) {
      for (const theme of ['light', 'dark'] as const) {
        await page.setViewportSize({ width, height: 760 });
        await page.emulateMedia({ colorScheme: theme });
        await page.goto('/dashboard');
        await page.evaluate((value) => localStorage.setItem('orbitpay.theme', value), theme);
        await page.reload();
        await expect(page.locator('html')).toHaveAttribute('data-theme', theme);
        await expectNoHorizontalOverflow(page);

        const trigger = page.locator('.account-menu__trigger');
        const panel = page.locator('.account-menu__panel');
        const connectButton = panel.getByRole('button', { name: 'Connect Wallet' });
        await expect(panel).toBeHidden();

        await trigger.focus();
        await page.keyboard.press('Enter');
        await expect(panel).toBeVisible();

        const bounds = await page.evaluate(() => {
          const rect = (element: Element | null) => {
            if (!element) throw new Error('Missing account menu element');
            const box = element.getBoundingClientRect();
            return {
              left: box.left,
              right: box.right,
              top: box.top,
              bottom: box.bottom,
              width: box.width,
              height: box.height,
            };
          };
          const panelElement = document.querySelector('.account-menu__panel');
          return {
            viewport: { width: window.innerWidth, height: window.innerHeight },
            trigger: rect(document.querySelector('.account-menu__trigger')),
            panel: rect(panelElement),
            button: rect(panelElement?.querySelector('.btn') ?? null),
          };
        });

        for (const box of [bounds.panel, bounds.button]) {
          expect(box.left).toBeGreaterThanOrEqual(0);
          expect(box.right).toBeLessThanOrEqual(bounds.viewport.width);
          expect(box.top).toBeGreaterThanOrEqual(0);
          expect(box.bottom).toBeLessThanOrEqual(bounds.viewport.height);
        }
        expect(bounds.trigger.width).toBeGreaterThanOrEqual(44);
        expect(bounds.trigger.height).toBeGreaterThanOrEqual(44);
        expect(bounds.button.width).toBeGreaterThanOrEqual(44);
        expect(bounds.button.height).toBeGreaterThanOrEqual(44);
        await expectNoHorizontalOverflow(page);

        await connectButton.click();
        const dialog = page.getByRole('dialog', {
          name: 'Connect Freighter Wallet',
        });
        await expect(dialog).toBeVisible();
        await expect(dialog.locator('.modal__close')).toBeFocused();
        await page.keyboard.press('Escape');
        await expect(dialog).toBeHidden();
        await expect(connectButton).toBeFocused();

        await trigger.focus();
        await page.keyboard.press('Enter');
        await expect(panel).toBeHidden();
        await expect(trigger).toBeFocused();
      }
    }
  });

  test('theme switch applies, persists, works from the keyboard, and system can still be selected', async ({
    page,
  }) => {
    await page.emulateMedia({ colorScheme: 'dark' });
    await page.goto('/settings');

    const html = page.locator('html');
    const themeSwitch = page.getByRole('switch', { name: 'Dark mode' });
    await expect(html).toHaveAttribute('data-theme', 'dark');
    await expect(page.getByRole('button', { name: 'System' })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    await expect(themeSwitch).toHaveAttribute('aria-checked', 'true');
    expect(await page.evaluate(() => localStorage.getItem('orbitpay.theme'))).toBeNull();

    await themeSwitch.focus();
    await page.keyboard.press('Space');
    await expect(html).toHaveAttribute('data-theme', 'light');
    await expect(themeSwitch).toHaveAttribute('aria-checked', 'false');
    expect(await page.evaluate(() => localStorage.getItem('orbitpay.theme'))).toBe('light');
    await page.reload();
    await expect(html).toHaveAttribute('data-theme', 'light');
    await expect(themeSwitch).toHaveAttribute('aria-checked', 'false');
    await expect(page.getByRole('button', { name: 'Light', exact: true })).toHaveAttribute(
      'aria-pressed',
      'true',
    );

    await themeSwitch.click();
    await expect(html).toHaveAttribute('data-theme', 'dark');
    await expect(themeSwitch).toHaveAttribute('aria-checked', 'true');
    expect(await page.evaluate(() => localStorage.getItem('orbitpay.theme'))).toBe('dark');
    await page.reload();
    await expect(html).toHaveAttribute('data-theme', 'dark');
    await expect(themeSwitch).toHaveAttribute('aria-checked', 'true');

    await themeSwitch.focus();
    await page.keyboard.press('Enter');
    await expect(html).toHaveAttribute('data-theme', 'light');
    await expect(themeSwitch).toHaveAttribute('aria-checked', 'false');
    expect(await page.evaluate(() => localStorage.getItem('orbitpay.theme'))).toBe('light');

    await page.getByRole('button', { name: 'System' }).click();
    await expect(html).toHaveAttribute('data-theme', 'dark');
    expect(await page.evaluate(() => localStorage.getItem('orbitpay.theme'))).toBe('system');
    await page.emulateMedia({ colorScheme: 'light' });
    await expect(html).toHaveAttribute('data-theme', 'light');
    await expect(themeSwitch).toHaveAttribute('aria-checked', 'false');
    await page.emulateMedia({ colorScheme: 'dark' });
    await expect(html).toHaveAttribute('data-theme', 'dark');
    await expect(themeSwitch).toHaveAttribute('aria-checked', 'true');
  });

  test('mobile theme switch lives in the drawer at 320, 375 and 768 while desktop keeps it in the top bar', async ({
    page,
  }) => {
    for (const width of [320, 375, 768] as const) {
      await page.setViewportSize({ width, height: width === 320 ? 480 : 720 });
      await page.emulateMedia({ colorScheme: 'dark' });
      await page.goto('/dashboard');
      await page.evaluate(() => localStorage.removeItem('orbitpay.theme'));
      await page.reload();

      await expect(page.locator('.topbar .theme-toggle')).toBeHidden();
      await expect(page.getByRole('switch', { name: 'Dark mode' })).toHaveCount(0);

      const menuButton = page.getByRole('button', { name: 'Open navigation' });
      await menuButton.click();
      const drawer = page.locator('#mobile-navigation');
      await expect(drawer).toBeVisible();
      const drawerSwitch = drawer.getByRole('switch', { name: 'Dark mode' });
      await expect(drawerSwitch).toBeVisible();
      await expect(drawerSwitch).toHaveAttribute('aria-checked', 'true');
      await expectNoHorizontalOverflow(page);
      const drawerOverflow = await drawer.evaluate(
        (element) => element.scrollWidth - element.clientWidth,
      );
      expect(drawerOverflow).toBeLessThanOrEqual(0);

      await drawerSwitch.click();
      await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
      await expect(drawerSwitch).toHaveAttribute('aria-checked', 'false');
      expect(await page.evaluate(() => localStorage.getItem('orbitpay.theme'))).toBe('light');

      await drawerSwitch.focus();
      await expect(drawerSwitch).toBeFocused();
      await page.keyboard.press('Space');
      await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
      await expect(drawerSwitch).toHaveAttribute('aria-checked', 'true');
      expect(await page.evaluate(() => localStorage.getItem('orbitpay.theme'))).toBe('dark');

      await page.keyboard.press('Escape');
      await expect(drawer).toBeHidden();
      await page.reload();
      await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
      await expect(page.getByRole('switch', { name: 'Dark mode' })).toHaveCount(0);
      await menuButton.click();
      await expect(drawerSwitch).toHaveAttribute('aria-checked', 'true');
      await expect(drawerSwitch).toBeVisible();
      await page.keyboard.press('Escape');
      await expect(drawer).toBeHidden();
    }

    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto('/dashboard');
    await expect(page.locator('.topbar').getByRole('switch', { name: 'Dark mode' })).toBeVisible();
    await expect(page.locator('#mobile-navigation')).toHaveCount(0);
  });

  test('captures app shell screenshots on desktop light and mobile dark', async ({
    page,
  }, testInfo) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto('/settings');
    await waitForImages(page);
    await setTheme(page, 'light');
    await page.screenshot({
      path: screenshotPath(testInfo, 'app-settings-desktop-light.png'),
      fullPage: true,
    });

    await setTheme(page, 'dark');
    await page.setViewportSize({ width: 320, height: 760 });
    await page.goto('/dashboard');
    await expectNoHorizontalOverflow(page);
    await page.screenshot({
      path: screenshotPath(testInfo, 'app-dashboard-mobile-dark.png'),
      fullPage: true,
    });

    await page.getByRole('button', { name: 'Open navigation' }).click();
    const drawer = page.locator('#mobile-navigation');
    await expect(drawer).toBeVisible();
    await drawer.evaluate((element) =>
      Promise.all(element.getAnimations().map((animation) => animation.finished)),
    );
    await drawer.getByRole('switch', { name: 'Dark mode' }).scrollIntoViewIfNeeded();
    await page.screenshot({
      path: screenshotPath(testInfo, 'app-navigation-mobile-dark.png'),
    });
  });

  test('reduced motion removes transitions and animations on app pages', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.goto('/settings');
    await setTheme(page, 'dark');
    const transitionDuration = await page
      .getByRole('button', { name: 'Light' })
      .evaluate((element) => window.getComputedStyle(element).transitionDuration);
    const durationsInSeconds = transitionDuration.split(',').map((value) => {
      const trimmed = value.trim();
      const numeric = parseFloat(trimmed);
      return trimmed.endsWith('ms') ? numeric / 1000 : numeric;
    });
    for (const duration of durationsInSeconds) {
      expect(duration).toBeLessThanOrEqual(0.00001 + Number.EPSILON);
    }
  });

  test('mobile drawer and modal open states have zero serious accessibility violations at 320', async ({
    page,
  }) => {
    test.setTimeout(60_000);
    await page.setViewportSize({ width: 320, height: 720 });
    await page.goto('/dashboard');

    await page.getByRole('button', { name: 'Open navigation' }).click();
    const drawer = page.locator('#mobile-navigation');
    await expect(drawer).toBeVisible();
    await expectNoHorizontalOverflow(page);
    await expectNoSeriousA11y(page, '/dashboard drawer open (320)');
    await page.keyboard.press('Escape');
    await expect(drawer).toBeHidden();

    await page.goto('/');
    await page.getByRole('button', { name: 'Connect Wallet' }).first().click();
    const connectDialog = page.getByRole('dialog', { name: 'Connect Freighter Wallet' });
    await expect(connectDialog).toBeVisible();
    await expect(connectDialog).toContainText('Freighter was not found', { timeout: 5_000 });
    await expectNoHorizontalOverflow(page);
    await expectNoSeriousA11y(page, '/ connect dialog open (320)');
  });

  test('landing and all app routes have zero serious accessibility violations in light and dark', async ({
    page,
  }) => {
    test.setTimeout(120_000);
    await page.setViewportSize({ width: 1440, height: 900 });
    for (const theme of ['light', 'dark'] as const) {
      await page.goto('/');
      await setTheme(page, theme);
      await expectNoSeriousA11y(page, `/ (${theme})`);

      for (const route of appRoutes) {
        await page.goto(route.path);
        await expect(page.locator('html')).toHaveAttribute('data-theme', theme);
        await expectNoSeriousA11y(page, `${route.path} (${theme})`);
      }
    }
  });
});
