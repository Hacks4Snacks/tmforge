import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { test } from 'node:test';
import { copilotMiddleware } from '../../src/ThreatModelForge.Studio/scripts/copilot.mjs';

test('only a same-origin Studio send starts a bounded Copilot turn', async context => {
  let launches = 0;
  const server = createServer();
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  context.after(() => server.close());
  const authority = `127.0.0.1:${server.address().port}`;
  const origin = `http://${authority}`;
  const endpoint = `${origin}/copilot/chat`;
  const headers = { origin, 'x-tmforge-studio': 'copilot', 'content-type': 'text/plain' };
  server.on('request', copilotMiddleware(authority, () => {
    launches++;
    return spawn(process.execPath, ['-e', 'process.stdin.pipe(process.stdout)']);
  }));
  const send = (body, extra) => fetch(endpoint, { method: 'POST', headers: { ...headers, ...extra }, body });
  assert.equal((await fetch(endpoint)).status, 403);
  assert.equal((await send('test', { origin: 'https://other.invalid' })).status, 403);
  assert.equal((await send('test', { 'x-tmforge-studio': '' })).status, 403);
  assert.equal((await send('x'.repeat(65537))).status, 413);
  assert.equal(launches, 0);
  const frames = '{"text":"synthetic"}\n{"done":true}\n';
  const response = await send(frames);
  assert.equal(response.headers.get('cache-control'), 'no-store');
  assert.equal(response.headers.get('content-type'), 'application/x-ndjson');
  assert.equal(await response.text(), frames);
  assert.equal(launches, 1);
});

test('disconnecting the browser stops the active worker and releases the slot', async context => {
  const server = createServer();
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  context.after(() => server.close());
  const authority = `127.0.0.1:${server.address().port}`;
  const origin = `http://${authority}`;
  let child;
  server.on('request', copilotMiddleware(authority, () => {
    child = spawn(process.execPath, ['-e', 'process.stdin.once("data", () => process.stdout.write("first")); process.stdin.resume(); setInterval(() => {}, 10000)']);
    return child;
  }));
  context.after(() => child?.kill());
  const controller = new AbortController();
  const send = () => fetch(`${origin}/copilot/chat`, { method: 'POST', body: 'synthetic', signal: controller.signal,
    headers: { origin, 'x-tmforge-studio': 'copilot', 'content-type': 'text/plain' } });
  const response = await send();
  assert.equal((await response.body.getReader().read()).done, false);
  assert.equal((await send()).status, 429);
  const closed = once(child, 'close', { signal: AbortSignal.timeout(6000) });
  controller.abort();
  await closed;
});

if (process.env.TMFORGE_COPILOT_BROWSER) test('review and undo synthetic Copilot proposals in Studio', async context => {
  const { chromium } = createRequire(import.meta.url)('playwright-core');
  const browser = await chromium.launch({ channel: 'chrome' });
  context.after(() => browser.close());
  for (const [width, height] of [[1380, 820], [390, 844], [700, 400], [320, 650]]) {
    const page = await browser.newPage({ viewport: { width, height }, colorScheme: width === 390 ? 'dark' : 'light', serviceWorkers: 'block' });
    const button = name => page.getByRole('button', { name, exact: true });
    const input = page.getByLabel('Message Copilot');
    const requests = [];
    let answer = 'Synthetic answer';
    page.setDefaultTimeout(6000);
    await page.route('**/copilot/chat', route => {
      requests.push(JSON.parse(route.request().postData().split('\n').at(-1)));
      return route.fulfill({ contentType: 'application/x-ndjson', body: `${JSON.stringify({ text: answer })}\n{"done":true}\n` });
    });
    await page.goto(process.env.TMFORGE_COPILOT_BROWSER);
    await page.locator('.engine-pill.online').waitFor();
    const model = { schema: 'tmforge-json', version: '0.1', elements: [
      { id: 'entry', kind: 'external', name: 'Customer', x: 30, y: 100, width: 120, height: 80 },
      { id: 'orders', kind: 'process', name: 'Orders', x: 380, y: 100, width: 120, height: 90 },
    ], flows: [{ id: 'request', source: 'entry', target: 'orders', name: 'Submit' }] };
    await page.locator('input[type=file][accept*=".tm7"]').setInputFiles({ name: 'synthetic.tmforge.json',
      mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(model)) });
    const orders = page.locator('.react-flow__node').filter({ hasText: 'Orders' });
    await orders.click({ button: 'right' });
    await button('Ask Copilot').click();
    await input.waitFor();
    assert.equal(requests.length, 0);
    await input.fill('Explain this selection');
    await button('Send to Copilot').click();
    await page.getByText('Synthetic answer', { exact: true }).waitFor();
    assert.deepEqual(requests[0].context.objects.map(item => item.name), ['Orders']);
    await button('Edit').click();
    answer = JSON.stringify({ summary: 'More precise name', changes: [{ id: requests[0].context.objects[0].id, field: 'name', value: 'Orders API' }] });
    await input.fill('Rename to Orders API');
    await input.press('Enter');
    await button('Accept').waitFor();
    assert(await button('Undo').isDisabled());
    assert(await page.evaluate(() => document.documentElement.scrollWidth === document.documentElement.clientWidth));
    if (process.env.TMFORGE_SHOTS) await page.screenshot({ path: `${process.env.TMFORGE_SHOTS}/proposal-${width}.png` });
    await button('Accept').click();
    await page.locator('.dfd-label').filter({ hasText: /^Orders API$/ }).waitFor();
    await button('Undo').click();
    await page.locator('.dfd-label').filter({ hasText: /^Orders$/ }).waitFor();
    await button('Copilot').click();
    await button('Draft').click();
    answer = JSON.stringify({ summary: 'New diagram', draft: { name: 'Billing', elements: [
      { alias: 'api', kind: 'process', name: 'Billing API' }, { alias: 'store', kind: 'store', name: 'Invoices' }],
      flows: [{ from: 'api', to: 'store', name: 'Write invoice' }] } });
    await input.fill('Draft a billing diagram');
    await button('Send to Copilot').click();
    await button('Accept').click();
    await page.getByRole('tab', { name: /Billing/, selected: true }).waitFor();
    assert.equal(requests.at(-1).context.objects.length, 0);
    await button('Undo').click();
    assert.equal(await page.getByRole('tab', { name: /Billing/ }).count(), 0);
    await button('Submit').click({ button: 'right' });
    await button('Ask Copilot').click();
    await input.fill('Explain the transfer');
    answer = 'Synthetic flow explanation';
    await input.press('Enter');
    await page.getByText(answer, { exact: true }).waitFor();
    assert.deepEqual(requests.at(-1).context.objects.map(item => [item.kind, item.from, item.to]), [['flow', 'Customer', 'Orders']]);
    await button('Close Copilot').click();
    await button('Analyze').click();
    await page.getByRole('button', { name: /Explain .* with Copilot/ }).first().click();
    await input.waitFor();
    assert.match(await input.inputValue(), /Explain this finding/);
    const count = requests.length;
    answer = 'Synthetic mitigation';
    await button('Send to Copilot').click();
    await page.getByText(answer, { exact: true }).waitFor();
    assert.equal(requests.length, count + 1);
    assert(requests.at(-1).context.finding.statement);
    assert.equal(requests.at(-1).context.objects.length, 0);
    assert(await page.evaluate(() => document.documentElement.scrollWidth === document.documentElement.clientWidth));
    await page.close();
  }
});
