'use strict';

const { test, expect } = require('@playwright/test');
const http = require('node:http');
const {
  launchApp,
  prepareCleanTab,
  addAssertionRow,
  isResponseMetaRegressed,
  expectResponseMetaRegression
} = require('./helpers/v12-harness');

test.describe('F-22 — Performance Budgets & Sparkline de Latência (E2E)', () => {
  test('E2E-T1-F22-01: sizeBytes and timings.* assertion sources evaluate accurately', async () => {
    const payload = JSON.stringify({ message: 'perf-check', items: [1, 2, 3, 4, 5] });
    const app = await launchApp({
      listenAll: true,
      handler: (req, res) => {
        setTimeout(() => {
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(payload);
        }, 35);
      }
    });
    try {
      const { page, port } = app;
      await prepareCleanTab(page);
      await page.fill('#reqUrl', `http://localhost:${port}/metrics`);

      await addAssertionRow(page, { source: 'sizeBytes', operator: '<=', target: '500' });
      await addAssertionRow(page, { source: 'sizeBytes', operator: '>=', target: '10' });
      await addAssertionRow(page, { source: 'timings.ttfbMs', operator: '>=', target: '1' });
      await addAssertionRow(page, { source: 'timings.ttfbMs', operator: '<=', target: '5000' });
      await addAssertionRow(page, { source: 'timings.downloadMs', operator: '>=', target: '0' });
      await addAssertionRow(page, { source: 'timings.connectMs', operator: '>=', target: '0' });
      await addAssertionRow(page, { source: 'timings.dnsMs', operator: '>=', target: '0' });

      await page.click('#btnSend');
      await expect(page.locator('#responseMeta')).toContainText('200', { timeout: 10000 });
      await page.click('button[data-res-tab="tests"]');

      const items = page.locator('#responseTestsList .test-result-item');
      await expect(items).toHaveCount(7);
      for (let i = 0; i < 7; i += 1) {
        await expect(items.nth(i)).toContainText(/PASS|✓|Passou/i);
      }
      await expect(items.filter({ hasText: 'timings.dnsMs' }).first()).toContainText(/PASS|✓|Passou/i);
      await expect(items.filter({ hasText: 'timings.ttfbMs' }).first()).toContainText(/PASS|✓|Passou/i);
    } finally {
      await app.close();
    }
  });

  test('E2E-T1-F22-02: <= and >= operators in #assertionsTable evaluate pass and fail', async () => {
    const app = await launchApp({
      handler: (req, res) => {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ latencyHint: 100 }));
      }
    });
    try {
      const { page, baseUrl } = app;
      await prepareCleanTab(page);
      await page.fill('#reqUrl', `${baseUrl}/ops`);

      const firstRow = await addAssertionRow(page, { source: 'json.latencyHint', operator: '<=', target: '100' });
      const opTexts = await firstRow.locator('select.select-input option').allTextContents();
      expect(opTexts.some((t) => t.includes('<=') || t === '<=')).toBe(true);
      expect(opTexts.some((t) => t.includes('>=') || t === '>=')).toBe(true);

      await addAssertionRow(page, { source: 'json.latencyHint', operator: '>=', target: '100' });
      await addAssertionRow(page, { source: 'json.latencyHint', operator: '<=', target: '99' });
      await addAssertionRow(page, { source: 'json.latencyHint', operator: '>=', target: '101' });

      await page.click('#btnSend');
      await expect(page.locator('#responseMeta')).toContainText('200', { timeout: 10000 });
      await page.click('button[data-res-tab="tests"]');

      const items = page.locator('#responseTestsList .test-result-item');
      await expect(items).toHaveCount(4);
      await expect(items.nth(0)).toContainText(/PASS|✓|Passou/i);
      await expect(items.nth(1)).toContainText(/PASS|✓|Passou/i);
      await expect(items.nth(2)).toContainText(/FAIL|✕|Falhou/i);
      await expect(items.nth(3)).toContainText(/FAIL|✕|Falhou/i);
    } finally {
      await app.close();
    }
  });

  test('E2E-T1-F22-03: + SLA Budget button inserts timeMs <= 500 and sizeBytes <= 204800', async () => {
    const app = await launchApp({
      handler: (req, res) => {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ fast: true }));
      }
    });
    try {
      const { page, baseUrl } = app;
      await prepareCleanTab(page);
      await page.fill('#reqUrl', `${baseUrl}/sla`);
      await page.click('button[data-req-tab="tests"]');

      const slaBtn = page.locator('#req-tab-tests').getByRole('button', { name: /\+ SLA Budget/i });
      await expect(slaBtn).toBeVisible();
      await slaBtn.click();

      const rows = page.locator('#assertionsTable .assertion-row');
      await expect(rows).toHaveCount(2);

      await expect(rows.nth(0).locator('input.kv-input').nth(0)).toHaveValue('timeMs');
      await expect(rows.nth(0).locator('select.select-input')).toHaveValue('<=');
      await expect(rows.nth(0).locator('input.kv-input').nth(1)).toHaveValue('500');

      await expect(rows.nth(1).locator('input.kv-input').nth(0)).toHaveValue('sizeBytes');
      await expect(rows.nth(1).locator('select.select-input')).toHaveValue('<=');
      await expect(rows.nth(1).locator('input.kv-input').nth(1)).toHaveValue('204800');

      await page.click('#btnSend');
      await expect(page.locator('#responseMeta')).toContainText('200', { timeout: 10000 });
      await page.click('button[data-res-tab="tests"]');
      const resItems = page.locator('#responseTestsList .test-result-item');
      await expect(resItems.filter({ hasText: 'timeMs' }).first()).toContainText(/PASS|✓|Passou/i);
      await expect(resItems.filter({ hasText: 'sizeBytes' }).first()).toContainText(/PASS|✓|Passou/i);
    } finally {
      await app.close();
    }
  });

  test('E2E-T1-F22-04: #responseMeta renders inline SVG sparkline with tooltip and persists across tab switch', async () => {
    const app = await launchApp({
      handler: (req, res) => {
        setTimeout(() => {
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ ok: true }));
        }, 15);
      }
    });
    try {
      const { page, baseUrl } = app;
      await page.fill('#reqUrl', `${baseUrl}/spark`);

      for (let i = 0; i < 4; i += 1) {
        await page.click('#btnSend');
        await expect(page.locator('#responseMeta')).toContainText('200', { timeout: 10000 });
      }

      const svg = page.locator('#responseMeta svg');
      await expect(svg).toBeVisible({ timeout: 5000 });
      await expect(svg.locator('polyline')).toHaveCount(1);
      await expect.poll(async () => {
        return page.locator('#responseMeta').evaluate((el) => {
          const svgEl = el.querySelector('svg');
          if (!svgEl) return '';
          const wrapperTitles = Array.from(el.querySelectorAll('[title]'))
            .filter((n) => n !== svgEl && n.contains(svgEl))
            .map((n) => n.getAttribute('title') || '');
          const svgAttrTitle = svgEl.getAttribute('title') || '';
          const svgChildTitle = svgEl.querySelector('title')?.textContent || '';
          return [...wrapperTitles, svgAttrTitle, svgChildTitle].filter(Boolean).join(' ');
        });
      }, { timeout: 5000 }).toMatch(/mediana|median|p95/i);

      // Switch to new tab and back
      await page.click('#btnNewTab');
      await expect(page.locator('#reqUrl')).not.toHaveValue(`${baseUrl}/spark`);
      await expect(page.locator('#reqUrl')).toHaveValue(/jsonplaceholder/i);
      await page.locator('#requestTabs .req-tab').first().click();
      await expect(page.locator('#reqUrl')).toHaveValue(`${baseUrl}/spark`);

      await expect(page.locator('#responseMeta svg polyline')).toBeVisible({ timeout: 5000 });
    } finally {
      await app.close();
    }
  });

  test('E2E-T1-F22-05: amber regression alert triggers when >= 3 pts, > 150ms, and > 1.5x median', async () => {
    let delayMs = 15;
    const app = await launchApp({
      handler: (req, res) => {
        setTimeout(() => {
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ delayMs }));
        }, delayMs);
      }
    });
    try {
      const { page, baseUrl } = app;
      await page.fill('#reqUrl', `${baseUrl}/var-lat`);

      for (let i = 0; i < 3; i += 1) {
        await page.click('#btnSend');
        await expect(page.locator('#responseMeta')).toContainText('200', { timeout: 10000 });
      }

      delayMs = 260;
      await page.click('#btnSend');
      await expect(page.locator('#responseMeta')).toContainText('200', { timeout: 10000 });

      await expect(page.locator('#responseMeta svg polyline')).toBeVisible();
      await expectResponseMetaRegression(page);
    } finally {
      await app.close();
    }
  });

  test('E2E-T2-F22-01: NaN and undefined metric (timings.tlsMs on plain HTTP) fail safely on <= and >=', async () => {
    const app = await launchApp({
      handler: (req, res) => {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ tls: false }));
      }
    });
    try {
      const { page, baseUrl } = app;
      await prepareCleanTab(page);
      await page.fill('#reqUrl', `${baseUrl}/plain-http`);
      await addAssertionRow(page, { source: 'timings.tlsMs', operator: '<=', target: '100' });
      await addAssertionRow(page, { source: 'timings.tlsMs', operator: '>=', target: '0' });

      await page.click('#btnSend');
      await expect(page.locator('#responseMeta')).toContainText('200', { timeout: 10000 });
      await page.click('button[data-res-tab="tests"]');

      const items = page.locator('#responseTestsList .test-result-item');
      await expect(items).toHaveCount(2);
      await expect(items.nth(0)).toContainText(/FAIL|✕|Falhou/i);
      await expect(items.nth(1)).toContainText(/FAIL|✕|Falhou/i);
    } finally {
      await app.close();
    }
  });

  test('E2E-T2-F22-02: non-numeric target fails safely and 204 empty body reports sizeBytes == 0', async () => {
    const app = await launchApp({
      handler: (req, res) => {
        res.writeHead(204);
        res.end();
      }
    });
    try {
      const { page, baseUrl } = app;
      await prepareCleanTab(page);
      await page.fill('#reqUrl', `${baseUrl}/empty-204`);
      await addAssertionRow(page, { source: 'sizeBytes', operator: '<=', target: 'not-a-number' });
      await addAssertionRow(page, { source: 'sizeBytes', operator: '<=', target: '0' });
      await addAssertionRow(page, { source: 'sizeBytes', operator: '>=', target: '0' });

      await page.click('#btnSend');
      await expect(page.locator('#responseMeta')).toContainText('204', { timeout: 10000 });
      await page.click('button[data-res-tab="tests"]');

      const items = page.locator('#responseTestsList .test-result-item');
      await expect(items).toHaveCount(3);
      await expect(items.nth(0)).toContainText(/FAIL|✕|Falhou/i);
      await expect(items.nth(1)).toContainText(/PASS|✓|Passou/i);
      await expect(items.nth(2)).toContainText(/PASS|✓|Passou/i);
    } finally {
      await app.close();
    }
  });

  test('E2E-T2-F22-03: regression alert does NOT fire when < 3 points or <= 150ms', async () => {
    let delayMs = 15;
    const app = await launchApp({
      handler: (req, res) => {
        setTimeout(() => {
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ delayMs }));
        }, delayMs);
      }
    });
    try {
      const { page, baseUrl } = app;
      await page.fill('#reqUrl', `${baseUrl}/no-regress`);

      // Run 1: fast (15ms)
      await page.click('#btnSend');
      await expect(page.locator('#responseMeta')).toContainText('200', { timeout: 10000 });

      // Run 2: slow (240ms), but only 2 points (< 3) -> no regression alert
      delayMs = 240;
      await page.click('#btnSend');
      await expect(page.locator('#responseMeta')).toContainText('200', { timeout: 10000 });
      await expect(page.locator('#responseMeta svg polyline')).toBeVisible({ timeout: 5000 });
      expect(await isResponseMetaRegressed(page)).toBe(false);

      // Run 3 on a fresh tab: 2 fast (~10ms) + 3rd ~60ms (> 1.5x median, but <= 150ms) -> no regression alert
      await page.click('#btnNewTab');
      await page.fill('#reqUrl', `${baseUrl}/no-regress-2`);
      delayMs = 10;
      for (let i = 0; i < 2; i += 1) {
        await page.click('#btnSend');
        await expect(page.locator('#responseMeta')).toContainText('200', { timeout: 10000 });
      }
      delayMs = 60;
      await page.click('#btnSend');
      await expect(page.locator('#responseMeta')).toContainText('200', { timeout: 10000 });
      await expect(page.locator('#responseMeta svg polyline')).toBeVisible({ timeout: 5000 });
      expect(await isResponseMetaRegressed(page)).toBe(false);
    } finally {
      await app.close();
    }
  });

  test('E2E-T2-F22-04: failed connection-refused request (status 0) is excluded from sparkline history', async () => {
    const closedServer = http.createServer();
    await new Promise((resolve) => closedServer.listen(0, '127.0.0.1', resolve));
    const deadPort = closedServer.address().port;
    await new Promise((resolve) => closedServer.close(resolve));

    const app = await launchApp({
      handler: (req, res) => {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: true }));
      }
    });
    try {
      const { page, baseUrl } = app;
      await page.fill('#reqUrl', `${baseUrl}/ok`);
      for (let i = 0; i < 3; i += 1) {
        await page.click('#btnSend');
        await expect(page.locator('#responseMeta')).toContainText('200', { timeout: 10000 });
      }
      const pointsBefore = await page.locator('#responseMeta svg polyline').getAttribute('points');

      // Hit closed port (status 0 / network error)
      await page.fill('#reqUrl', `http://127.0.0.1:${deadPort}/dead`);
      await page.click('#btnSend');
      await expect(page.locator('#responseMeta')).toContainText(/Erro:|Falha|ECONNREFUSED|status:\s*0/i, { timeout: 10000 });

      // Send valid request again; failed run must not pollute point count beyond +1 valid run
      await page.fill('#reqUrl', `${baseUrl}/ok`);
      await page.click('#btnSend');
      await expect(page.locator('#responseMeta')).toContainText('200', { timeout: 10000 });

      const pointsAfter = await page.locator('#responseMeta svg polyline').getAttribute('points');
      const countBefore = String(pointsBefore || '').trim().split(/\s+/).filter(Boolean).length;
      const countAfter = String(pointsAfter || '').trim().split(/\s+/).filter(Boolean).length;
      expect(countBefore).toBe(3);
      expect(countAfter).toBe(4);
    } finally {
      await app.close();
    }
  });

  test('E2E-T2-F22-05: exact equality boundaries on <= and >= assertions', async () => {
    const exactBody = JSON.stringify({ exact: 12345 });
    const exactBytes = Buffer.byteLength(exactBody, 'utf8');

    const app = await launchApp({
      handler: (req, res) => {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(exactBody);
      }
    });
    try {
      const { page, baseUrl } = app;
      await prepareCleanTab(page);
      await page.fill('#reqUrl', `${baseUrl}/exact-bytes`);
      await addAssertionRow(page, { source: 'sizeBytes', operator: '<=', target: String(exactBytes) });
      await addAssertionRow(page, { source: 'sizeBytes', operator: '>=', target: String(exactBytes) });
      await addAssertionRow(page, { source: 'sizeBytes', operator: '<=', target: String(exactBytes - 1) });
      await addAssertionRow(page, { source: 'sizeBytes', operator: '>=', target: String(exactBytes + 1) });

      await page.click('#btnSend');
      await expect(page.locator('#responseMeta')).toContainText('200', { timeout: 10000 });
      await page.click('button[data-res-tab="tests"]');

      const items = page.locator('#responseTestsList .test-result-item');
      await expect(items).toHaveCount(4);
      await expect(items.nth(0)).toContainText(/PASS|✓|Passou/i);
      await expect(items.nth(1)).toContainText(/PASS|✓|Passou/i);
      await expect(items.nth(2)).toContainText(/FAIL|✕|Falhou/i);
      await expect(items.nth(3)).toContainText(/FAIL|✕|Falhou/i);
    } finally {
      await app.close();
    }
  });
});
