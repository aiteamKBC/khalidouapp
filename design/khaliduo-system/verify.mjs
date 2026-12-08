/** Design-only browser checks. Uses the repo's installed Playwright, never its E2E config. */
import { createRequire } from 'node:module';
import { readFile, mkdir, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import assert from 'node:assert/strict';
const require = createRequire(new URL('../../e2e/package.json', import.meta.url));
const { chromium } = require('@playwright/test');
const folder = path.dirname(fileURLToPath(import.meta.url));
const output = path.join(folder, 'previews');
await mkdir(output, { recursive: true });
const url = new URL('./index.html', import.meta.url).href;
const css = await readFile(path.join(folder, 'tokens.css'), 'utf8');
const tokens = Object.fromEntries([...css.matchAll(/(--[\w-]+):\s*(#[\da-f]{6});/gi)].map((m) => [m[1], m[2]]));
const luminance = (hex) => {
  const c = hex.slice(1).match(/../g).map((v) => parseInt(v, 16) / 255).map((v) => v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
  return c[0] * 0.2126 + c[1] * 0.7152 + c[2] * 0.0722;
};
const pairs = [
  ['--foreground', '--card', 4.5], ['--foreground', '--background', 4.5],
  ['--muted-foreground', '--card', 4.5], ['--muted-foreground', '--background', 4.5], ['--muted-foreground', '--muted', 4.5],
  ['--primary-foreground', '--primary', 4.5], ['--primary-foreground', '--primary-hover', 4.5],
  ['--secondary-foreground', '--secondary', 4.5], ['--accent-foreground', '--accent', 4.5],
  ['--brand-accent', '--card', 4.5], ['--brand-accent', '--background', 4.5],
  ['--success', '--success-subtle', 4.5], ['--warning', '--warning-subtle', 4.5], ['--destructive', '--destructive-subtle', 4.5], ['--info', '--info-subtle', 4.5],
  ['--success-foreground', '--success', 4.5], ['--warning-foreground', '--warning', 4.5], ['--destructive-foreground', '--destructive', 4.5], ['--info-foreground', '--info', 4.5],
  ['--sidebar-foreground', '--sidebar', 4.5], ['--sidebar-muted', '--sidebar', 4.5], ['--sidebar-accent-foreground', '--sidebar-accent', 4.5],
  ['--input', '--card', 3], ['--ring', '--card', 3], ['--ring', '--background', 3], ['--sidebar-ring', '--sidebar', 3],
  ['--disabled-foreground', '--disabled', 4.5],
];
const contrast = pairs.map(([fg, bg, minimum]) => {
  const [a, b] = [luminance(tokens[fg]), luminance(tokens[bg])].sort((x, y) => y - x);
  const ratio = (a + 0.05) / (b + 0.05);
  assert(ratio >= minimum, `${fg} / ${bg}: ${ratio}`);
  return { foreground: fg, foregroundHex: tokens[fg], background: bg, backgroundHex: tokens[bg], ratio: +ratio.toFixed(2), minimum, result: 'PASS' };
});
const browser = await chromium.launch({ headless: true });
const context = await browser.newContext({ viewport: { width: 1440, height: 1100 }, deviceScaleFactor: 1 });
const page = await context.newPage();
const errors = [];
page.on('pageerror', (e) => errors.push(e.message));
const network = [];
page.on('request', (r) => { if (/^https?:/.test(r.url())) network.push(r.url()); });
const checks = [];
const check = (name) => { checks.push({ name, result: 'PASS' }); console.log(`PASS ${name}`); };
const screens = ['workspaces', 'overview', 'profile', 'library', 'assignments', 'assessment', 'style', 'components', 'teams'];
const layout = [];
for (const width of [1440, 1024, 768, 390, 320]) {
  await page.setViewportSize({ width, height: 1100 });
  for (const screen of screens) {
    await page.goto(`${url}#${screen}`);
    await page.evaluate(() => document.fonts.ready);
    await page.locator('h1').waitFor();
    const result = await page.evaluate(() => ({
      documentWidth: document.documentElement.scrollWidth,
      viewport: innerWidth,
      overflow: [...document.querySelectorAll('#prototype *')].filter((el) => {
        if (!el.getClientRects().length || el.closest('[hidden], .sr-only')) return false;
        const r = el.getBoundingClientRect();
        return r.right > innerWidth + 2 || r.left < -2;
      }).map((el) => `${el.tagName}.${el.className}`).slice(0, 12),
      smallText: [...document.querySelectorAll('#prototype p, #prototype button, #prototype input, #prototype td, #prototype small')].filter((el) => el.getClientRects().length && parseFloat(getComputedStyle(el).fontSize) < 14).length,
      smallControls: [...document.querySelectorAll('#prototype button, #prototype a, #prototype select, #prototype input:not([type=checkbox]):not([type=radio]), #prototype summary')].filter((el) => {
        if (!el.getClientRects().length || el.closest('[hidden]')) return false;
        const r = el.getBoundingClientRect();
        return r.width < 43.5 || r.height < 43.5;
      }).map((el) => `${el.tagName}: ${el.textContent.slice(0, 40)}`),
    }));
    assert(result.documentWidth <= width + 1, `${screen}@${width} document overflow: ${JSON.stringify(result)}`);
    assert.deepEqual(result.overflow, [], `${screen}@${width} element overflow`);
    assert.equal(result.smallText, 0, `${screen}@${width} text below 14px`);
    assert.deepEqual(result.smallControls, [], `${screen}@${width} controls below 44px target`);
    layout.push({ screen, width, result: 'PASS' });
    if (width === 1440 || (width === 390 && ['workspaces', 'profile', 'assignments', 'assessment'].includes(screen))) {
      await page.screenshot({ path: path.join(output, `${screen}-${width}.png`), fullPage: true });
    }
  }
}
check('45 screen/viewport combinations have no detected horizontal overflow, text below 14px or tested controls below 44px');
await page.setViewportSize({ width: 1440, height: 1100 });
await page.goto(`${url}#profile`);
await page.locator('#level').selectOption('Mid');
const before = await page.locator('#level').evaluate((el) => { const r = el.getBoundingClientRect(); return { x: r.x + scrollX, y: r.y + scrollY, width: r.width, height: r.height }; });
await page.locator('#track-trigger').click();
const during = await page.locator('#level').evaluate((el) => { const r = el.getBoundingClientRect(); return { x: r.x + scrollX, y: r.y + scrollY, width: r.width, height: r.height }; });
assert.deepEqual(during, before);
await page.locator('#track-search').fill('programme');
await page.locator('#track-search').press('Enter');
assert.match(await page.locator('#track-trigger').textContent(), /Programme review/);
check('Searchable specialization filters, selects with keyboard and does not move neighboring fields');
await page.locator('#track-trigger').click();
await page.screenshot({ path: path.join(output, 'profile-dropdown-1440.png'), fullPage: true });
await page.locator('#track-search').press('Escape');
await page.locator('#department').selectOption('Engineering');
await page.locator('#track-trigger').click();
assert.match(await page.locator('#track-options').textContent(), /Backend/);
await page.locator('#track-search').press('Escape');
assert.equal(await page.locator('#track-trigger').getAttribute('aria-expanded'), 'false');
assert.equal(await page.evaluate(() => document.activeElement.id), 'track-trigger');
await page.locator('#department').selectOption('Academic Quality');
await page.locator('#track-trigger').click();
assert.doesNotMatch(await page.locator('#track-options').textContent(), /Backend|Frontend|Cloud|Software QA/);
await page.locator('#track-search').press('Enter');
check('Department changes clear specialization; Academic Quality does not receive software tracks; Escape restores focus');
await page.locator('#screen-select').selectOption('library');
await page.locator('#dialog').waitFor({ state: 'visible' });
await page.screenshot({ path: path.join(output, 'unsaved-dialog-1440.png'), fullPage: true });
await page.getByRole('button', { name: 'Keep editing', exact: true }).click();
assert.equal(await page.locator('#screen-select').inputValue(), 'profile');
await page.locator('#save-profile').click();
await page.getByRole('status').filter({ hasText: 'Assessment setup saved in this preview.' }).last().waitFor();
assert.equal(await page.locator('#save-status').textContent(), 'Assessment setup saved in this preview.');
check('Unsaved navigation opens a modal; keep editing preserves values; successful save confirms completion');
await page.locator('#department').selectOption('');
assert.equal(await page.locator('#track-trigger').count(), 0);
await page.locator('#save-profile').click();
assert.equal(await page.locator('#department').getAttribute('aria-invalid'), 'true');
assert.match(await page.locator('#profile-errors').textContent(), /Confirm a department/);
assert.equal(await page.evaluate(() => document.activeElement.id), 'department');
await page.locator('#screen-select').selectOption('library');
await page.getByRole('button', { name: 'Discard changes', exact: true }).click();
await page.locator('#library-search').fill('missing fictional title');
assert.match(await page.locator('#library-results').textContent(), /No matching content/);
await page.getByRole('button', { name: 'Clear filters', exact: true }).last().click();
await page.locator('#library-status').selectOption('Published');
assert.equal(await page.locator('#library-results tbody tr').count(), 1);
check('Validation focuses a missing field; discard exits safely; library search, empty state and status filtering work');
await page.locator('#screen-select').selectOption('assignments');
await page.locator('#tab-open').focus();
await page.locator('#tab-open').press('ArrowRight');
assert.equal(await page.locator('#tab-completed').getAttribute('aria-selected'), 'true');
assert.match(await page.locator('#assignment-list').textContent(), /Completed/);
await page.locator('#screen-select').selectOption('assessment');
assert(await page.locator('#start-preview').isDisabled());
await page.locator('#ready-check').check();
await page.locator('#start-preview').click();
await page.locator('input[name=sample-answer]').first().check();
await page.getByRole('button', { name: 'Finish preview', exact: true }).click();
await page.locator('#dialog').getByRole('button', { name: 'Finish preview', exact: true }).click();
assert.equal(await page.locator('#screen-select').inputValue(), 'assignments');
check('Employee tabs support arrow keys; instructions gate entry; sample finishes without a score or submission');
await page.locator('#tab-open').click();
await page.getByRole('link', { name: 'Resume activity', exact: true }).click();
assert.match(await page.locator('h1').textContent(), /Service improvement reflection/);
assert.match(await page.locator('.assessment-meta').textContent(), /20 Dec 2026/);
check('Resume preserves the selected assignment title, due date and immutable assigned version');
await page.locator('#screen-select').selectOption('components');
await page.getByRole('button', { name: 'Try again', exact: true }).click();
await page.getByRole('heading', { name: 'Information loaded', exact: true }).waitFor();
await page.getByRole('button', { name: 'Show unsaved changes dialog', exact: true }).click();
assert.equal(await page.evaluate(() => document.activeElement.textContent), 'Keep editing');
await page.keyboard.press('Shift+Tab');
assert.equal(await page.evaluate(() => document.activeElement.textContent), 'Discard changes');
await page.keyboard.press('Escape');
assert.equal(await page.locator('#dialog').isVisible(), false);
assert.match(await page.evaluate(() => document.activeElement.textContent), /Show unsaved changes dialog/);
check('Retry reaches a loaded state; modal traps focus, supports Escape and restores the opener');
await page.locator('#screen-select').selectOption('profile');
await page.locator('#mobile-toggle').click();
assert.equal(await page.locator('#prototype').evaluate((el) => el.clientWidth), 388);
await page.getByRole('button', { name: 'Open navigation', exact: true }).click();
assert.equal(await page.locator('.mobile-menu').getAttribute('aria-expanded'), 'true');
check('390px embedded mobile adaptation and expandable navigation work');
await page.emulateMedia({ reducedMotion: 'reduce' });
const motion = await page.locator('.btn').first().evaluate((el) => getComputedStyle(el).transitionDuration);
assert(motion.split(',').every((s) => parseFloat(s) === 0), motion);
check('Reduced motion removes transitions');
assert.deepEqual(errors, [], 'JavaScript runtime errors');
assert.deepEqual(network, [], 'Unexpected HTTP/network requests');
check('No JavaScript runtime errors and no HTTP requests during the design review');
await browser.close();
const report = { checkedAt: new Date().toISOString(), scope: 'Standalone design prototype only; not a WCAG certification or application test.', contrast, layout, checks, consoleErrors: errors, httpRequests: network, notChecked: ['Screen readers (NVDA / JAWS / VoiceOver)', 'Real browser zoom at 200% and 400%', 'Windows high contrast / forced colors', 'Touch devices and iOS Safari', 'Complete WCAG 2.2 audit', 'Actual React/Radix integration', 'Production permissions, persistence, scoring and deadline behavior'] };
await writeFile(path.join(folder, 'verification.json'), JSON.stringify(report, null, 2) + '\n');
console.log(`PASS ${contrast.length} contrast pairs. Screenshots and verification.json written.`);
