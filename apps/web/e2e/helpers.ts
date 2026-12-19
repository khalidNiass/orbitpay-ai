import fs from 'node:fs';
import path from 'node:path';
import AxeBuilder from '@axe-core/playwright';
import { expect, test } from '@playwright/test';
import type { Page, TestInfo } from '@playwright/test';

export const appRoutes = [
  { path: '/dashboard', heading: 'Overview', nav: 'Overview' },
  { path: '/assistant', heading: 'AI Assistant', nav: 'AI Assistant' },
  { path: '/send', heading: 'Send Payment', nav: 'Send Payment' },
  { path: '/transactions', heading: 'Transactions', nav: 'Transactions' },
  { path: '/wallet', heading: 'My Wallet', nav: 'Wallet' },
  { path: '/security', heading: 'Security', nav: 'Security' },
  { path: '/settings', heading: 'Settings', nav: 'Settings' },
  { path: '/support', heading: 'Help & Support', nav: 'Help' },
] as const;

export async function expectNoHorizontalOverflow(page: Page): Promise<void> {
  const size = await page.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    innerWidth: window.innerWidth,
  }));
  expect(
    size.scrollWidth,
    `horizontal overflow: scrollWidth ${size.scrollWidth} > viewport ${size.innerWidth}`,
  ).toBeLessThanOrEqual(size.innerWidth);
}

export async function waitForImages(page: Page): Promise<void> {
  await page.waitForFunction(() =>
    Array.from(document.images).every((image) => image.complete && image.naturalWidth > 0),
  );
}

export async function setTheme(page: Page, theme: 'light' | 'dark'): Promise<void> {
  const toggle = page.getByRole('switch', { name: 'Dark mode' });
  const isDark = (await toggle.getAttribute('aria-checked')) === 'true';
  if (isDark !== (theme === 'dark')) {
    await toggle.click();
  }
  await expect(page.locator('html')).toHaveAttribute('data-theme', theme);
}

function formatViolations(
  violations: Awaited<ReturnType<AxeBuilder['analyze']>>['violations'],
): string {
  return violations
    .map(
      (violation) =>
        `${violation.id} (${violation.impact}): ${violation.nodes
          .map((node) => node.target.join(' '))
          .join(', ')}`,
    )
    .join(' | ');
}

export async function expectNoSeriousA11y(page: Page, label: string): Promise<void> {
  const results = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
    .analyze();
  const blocking = results.violations.filter(
    (violation) => violation.impact === 'serious' || violation.impact === 'critical',
  );
  const advisory = results.violations.filter(
    (violation) => violation.impact !== 'serious' && violation.impact !== 'critical',
  );

  if (advisory.length > 0) {
    const advisorySummary = formatViolations(advisory);
    console.info(`Axe advisory violations for ${label}: ${advisorySummary}`);
    test.info().annotations.push({
      type: 'axe-advisory',
      description: `${label}: ${advisorySummary}`,
    });
  }

  expect(blocking, `${label}: ${formatViolations(blocking)}`).toEqual([]);
}

export function screenshotPath(testInfo: TestInfo, name: string): string {
  const directory = path.resolve(path.dirname(testInfo.file), 'screenshots');
  fs.mkdirSync(directory, { recursive: true });
  return path.join(directory, name);
}
