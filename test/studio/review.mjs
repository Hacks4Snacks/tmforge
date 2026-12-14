import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const sample = fileURLToPath(new URL('../../examples/webshop.tm7', import.meta.url));

export async function checkReview(page, origin = 'http://localhost:5199/') {
  const button = name => page.getByRole('button', { name, exact: true });
  const width = page.viewportSize().width;
  await page.goto(origin);
  await page.locator('.engine-pill.online').waitFor();
  await button('Explore webshop').click();
  const example = page.getByRole('dialog', { name: 'Webshop review' });
  await example.getByText('2 warnings').waitFor();
  assert.equal(await example.locator('.webshop-path li').count(), 3);
  assert.doesNotMatch(await example.innerText(), /unknown field/i);
  await example.getByRole('button', { name: 'View finding' }).click();
  assert.match(await example.locator('.review-properties').innerText(), /reclassified|accepted/i);
  await example.getByRole('button', { name: 'View decision' }).click();
  assert.match(await example.locator('.review-properties').innerText(), /justification/);
  await page.waitForFunction(() => document.activeElement?.classList.contains('review-change'));
  await page.keyboard.press('Escape');
  await example.waitFor({ state: 'detached' });
  await button('Explore webshop').waitFor();
  assert.equal(await page.locator('.react-flow__node').count(), 0);
  await page.locator('input[type=file][accept*=".tm7"]').setInputFiles(sample);
  await page.waitForFunction(() => document.querySelectorAll('.edge-label').length === 4 && document.querySelector('.edge-leader'));
  const labels = page.locator('button.edge-label');
  for (const label of await labels.all()) await label.click({ trial: true });
  assert.equal(await button('Undo').isDisabled(), true);
  await page.locator('.save-status.clean').waitFor({ state: 'attached' });
  const tidyOption = async name => {
    if (await button('More commands').isVisible()) await button('More commands').click();
    await button('Tidy options').click();
    await page.getByRole('menuitem', { name }).click();
  };
  await tidyOption('Show original labels');
  await page.locator('.edge-leader').first().waitFor({ state: 'detached' });
  await tidyOption('Preview clear labels');
  await page.locator('.edge-leader').first().waitFor({ state: 'attached' });
  await tidyOption('Keep preview positions');
  await page.locator('.save-status.dirty').waitFor({ state: 'attached' });
  await button('Undo').click();
  await page.locator('.save-status.clean').waitFor({ state: 'attached' });
  await button('Analyze').click();
  const search = page.getByRole('searchbox', { name: 'Search results' });
  await search.fill('TM1021');
  const shapes = page.locator('.react-flow__node:visible');
  if (width <= 720) assert.equal(await shapes.count(), 0);
  const entry = page.getByRole('button', { name: /Audit Log.*Verify log signing/i });
  await entry.press('Enter');
  const inspect = button('Inspect properties');
  await page.waitForFunction(() => document.activeElement?.getAttribute('aria-label') === 'Inspect properties');
  assert.match(await page.locator('.queue-context').innerText(), /Write audit events.*Orders API.*Audit Log/);
  assert.equal(await page.locator('.react-flow__minimap').count(), 0);
  await page.waitForFunction(() => {
    const node = document.querySelector('.react-flow__node.selected');
    if (!node) return false;
    const bounds = node.getBoundingClientRect();
    return node.contains(document.elementFromPoint(bounds.left + bounds.width / 2, bounds.top + bounds.height / 2));
  });
  if (width <= 720) assert.equal(await search.isVisible(), false);
  await inspect.press('Enter');
  const property = page.getByLabel('Stores audit logs');
  await property.waitFor();
  if (width <= 720) assert.equal(await shapes.count(), 0);
  assert.equal(await property.inputValue(), 'Yes');
  assert.equal(await search.isVisible(), width > 1100);
  await property.press('Escape');
  await page.waitForFunction(() => document.activeElement?.classList.contains('threat-head'));
  assert.equal(await entry.evaluate(node => node === document.activeElement), true);
  if (width <= 720) assert.equal(await shapes.count(), 0);
  assert.equal(await search.inputValue(), 'TM1021');
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth === document.documentElement.clientWidth), true);
  await button('Exit review').click();
  await page.getByRole('button', { name: 'Minimap' }).waitFor();
  assert.equal(await button('Undo').isDisabled(), true);

  const longName = 'ReviewTransfer'.repeat(8);
  const authored = { schema: 'tmforge-json', version: '0.1', elements: [
    { id: 'source', kind: 'external', name: 'Customer', x: 40, y: 100, width: 120, height: 80 },
    { id: 'target', kind: 'process', name: 'Orders', x: 480, y: 100, width: 120, height: 80 },
  ], flows: [
    { id: 'fixed', source: 'source', target: 'target', name: 'Hand-placed', sourceHandle: 'r', targetHandle: 'l',
      labelOffset: { x: 23, y: -38 }, labelAnchor: 0.3, waypoints: [{ x: 320, y: 50 }] },
    { id: 'other', source: 'source', target: 'target', name: longName },
  ] };
  await page.locator('input[type=file][accept*=".tm7"]').setInputFiles({
    name: 'authored.tmforge.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(authored)),
  });
  const fixed = page.locator('.edge-label-wrap[data-flow-id="fixed"]');
  await fixed.waitFor();
  const position = () => fixed.evaluate(label => label.style.transform);
  const preview = await position();
  await tidyOption('Show original labels');
  assert.equal(await position(), preview);
  await tidyOption('Preview clear labels');
  await button('Hand-placed').press('Enter');
  await page.waitForFunction(() => document.querySelector('[data-flow-id="fixed"] button')?.getAttribute('aria-pressed') === 'true');
  assert.equal(await position(), preview);
  await button('Analyze').click();
  await search.fill(longName);
  await page.locator('.threat-head').first().waitFor();
  assert.equal(await page.locator('.threats').evaluate(node => node.scrollWidth <= node.clientWidth), true);
  assert.equal(await button('Undo').isDisabled(), true);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const { chromium } = createRequire(import.meta.url)('playwright-core');
  const browser = await chromium.launch({ channel: 'chrome' });
  try {
    for (const colorScheme of ['light', 'dark']) {
      for (const [width, height] of [[1400, 800], [1024, 768], [390, 844], [700, 400]]) {
        const page = await browser.newPage({ viewport: { width, height }, colorScheme, deviceScaleFactor: width === 700 ? 2 : 1 });
        page.setDefaultTimeout(15000);
        await checkReview(page, process.argv[2]);
        console.log(`${colorScheme} ${width}x${height}: passed`);
        await page.close();
      }
    }
  } finally {
    await browser.close();
  }
}
