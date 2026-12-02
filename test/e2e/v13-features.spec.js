'use strict';

const { test, expect } = require('@playwright/test');
const { launchApp, prepareCleanTab, saveActiveTabToNewCollection } = require('./helpers/v12-harness');

test.describe('Release v1.3 Features (E2E)', () => {
  test('F-17: Profile Doctor matrix detects missing vars and creates inline', async () => {
    const app = await launchApp();
    try {
      const { page } = app;
      await page.fill('#reqUrl', 'https://example.com/{{missing_key_v13}}');
      await page.click('[data-sidebar-tab="profiles"]');
      await page.click('#btnOpenProfileDoctor');
      const modal = page.locator('#profileDoctorModal');
      await expect(modal).toBeVisible({ timeout: 5000 });
      await expect(modal).toContainText('missing_key_v13');
      await modal.getByRole('button', { name: '+ Criar' }).first().click();
      await page.click('#btnCloseProfileDoctorModal');
      await expect(modal).toBeHidden();
    } finally {
      await app.close();
    }
  });

  test('F-16: Race Condition Burst detects non-idempotent route and blocks production', async () => {
    let count = 0;
    const app = await launchApp({
      handler: (req, res) => {
        if (req.method === 'HEAD') {
          res.writeHead(200);
          res.end();
          return;
        }
        count += 1;
        res.writeHead(count === 1 ? 201 : 409, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ hit: count }));
      }
    });
    try {
      const { page, baseUrl } = app;
      await prepareCleanTab(page);
      await page.selectOption('#reqMethod', 'POST');
      await page.fill('#reqUrl', `${baseUrl}/race`);
      await page.click('#btnMenuReqMore');
      await page.click('#btnOpenRaceTestModal');
      const modal = page.locator('#raceTestModal');
      await expect(modal).toBeVisible();
      await page.fill('#raceConcurrencyInput', '5');
      await page.click('#btnRunRaceBurst');
      await expect(page.locator('#raceTestOutput')).toContainText(/Idempotente/i, { timeout: 10000 });
      await page.click('#btnCloseRaceTestModal');
    } finally {
      await app.close();
    }
  });

  test('F-13: Scenario Matrix runs multiple scenarios on the same request', async () => {
    const app = await launchApp({
      handler: (req, res) => {
        let body = '';
        req.on('data', (c) => { body += c; });
        req.on('end', () => {
          const parsed = JSON.parse(body || '{}');
          const status = parsed.amt > 0 ? 201 : 422;
          res.writeHead(status, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ status: status === 201 ? 'OK' : 'ERR' }));
        });
      }
    });
    try {
      const { page, baseUrl } = app;
      await prepareCleanTab(page);
      await page.selectOption('#reqMethod', 'POST');
      await page.fill('#reqUrl', `${baseUrl}/scn`);
      await page.click('button[data-req-tab="body"]');
      await page.check('input[name="bodyMode"][value="json"]');
      await page.fill('#bodyRawInput', '{"amt":{{amt}}}');

      await page.click('button[data-req-tab="scenarios"]');
      await page.click('#btnAddScenario');
      const row1 = page.locator('#scenariosTable .scenario-row').nth(0);
      await row1.locator('input[placeholder="Nome do cenário"]').fill('Happy');
      await row1.locator('input[placeholder*="valor"]').fill('{"amt":10}');
      await row1.locator('input[placeholder*="valor"]').dispatchEvent('change');
      await row1.locator('input[type="number"]').fill('201');

      await page.click('#btnAddScenario');
      const row2 = page.locator('#scenariosTable .scenario-row').nth(1);
      await row2.locator('input[placeholder="Nome do cenário"]').fill('Negative');
      await row2.locator('input[placeholder*="valor"]').fill('{"amt":-1}');
      await row2.locator('input[placeholder*="valor"]').dispatchEvent('change');
      await row2.locator('input[type="number"]').fill('422');

      await page.click('#btnRunAllScenarios');
      await expect(page.locator('#scenariosResultsList')).toContainText('Placar: 2/2 passaram', { timeout: 10000 });
    } finally {
      await app.close();
    }
  });

  test('F-04: Virtualized JSON Tree & Watch Bar pin and track changes', async () => {
    let step = 1;
    const app = await launchApp({
      handler: (req, res) => {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ order: { status: step === 1 ? 'PENDING' : 'PAID', total: 50 } }));
      }
    });
    try {
      const { page, baseUrl } = app;
      await prepareCleanTab(page);
      await page.fill('#reqUrl', `${baseUrl}/tree`);
      await page.click('#btnSend');
      await expect(page.locator('#responseMeta')).toContainText('200', { timeout: 10000 });

      await page.click('#btnViewJsonTree');
      await expect(page.locator('#resJsonTreeContainer')).toBeVisible();
      const statusRow = page.locator('.json-tree-row').filter({ hasText: 'status' }).first();
      await statusRow.locator('button[title^="Fixar"]').click();
      await expect(page.locator('#resPinnedWatchBar')).toContainText('PENDING');

      step = 2;
      await page.click('#btnSend');
      await expect(page.locator('#resPinnedWatchBar')).toContainText('PAID', { timeout: 10000 });
      await expect(page.locator('#resPinnedWatchBar')).toContainText('antes: "PENDING"');
    } finally {
      await app.close();
    }
  });

  test('F-19: Auto-Paginate merges paginated API responses', async () => {
    const app = await launchApp({
      handler: (req, res) => {
        const u = new URL(req.url, 'http://localhost');
        const p = Number(u.searchParams.get('page') || '1');
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ items: [{ id: p }], page: p, totalPages: 3 }));
      }
    });
    try {
      const { page, baseUrl } = app;
      await prepareCleanTab(page);
      await page.fill('#reqUrl', `${baseUrl}/list?page=1`);
      await page.click('#btnSend');
      await expect(page.locator('#responseMeta')).toContainText('200', { timeout: 10000 });

      await expect(page.locator('#btnAutoPaginate')).toBeVisible();
      await page.click('#btnAutoPaginate');
      await page.click('#btnStartAutoPaginate');
      await expect(page.locator('#responseBodyPre')).toContainText('"id": 3', { timeout: 10000 });
    } finally {
      await app.close();
    }
  });

  test('F-21: Offline Record & Replay serves saved 2xx snapshot locally', async () => {
    let failServer = false;
    const app = await launchApp({
      handler: (req, res) => {
        if (failServer) {
          res.writeHead(500);
          res.end('down');
          return;
        }
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ cached: 'offline-ok' }));
      }
    });
    try {
      const { page, baseUrl } = app;
      await prepareCleanTab(page);
      await page.fill('#reqUrl', `${baseUrl}/offline-rec`);
      await saveActiveTabToNewCollection(page, 'OfflineCol');

      const colMore = page.locator('.collection-header').filter({ hasText: 'OfflineCol' }).locator('button[title^="Mais ações"]');
      await colMore.click();
      await page.locator('.collection-header').filter({ hasText: 'OfflineCol' }).locator('.btn-toggle-auto-record').click();

      await page.click('#btnSend');
      await expect(page.locator('#responseBodyPre')).toContainText('offline-ok', { timeout: 10000 });

      failServer = true;
      await page.click('#btnToggleOfflineReplay');
      await expect(page.locator('#btnToggleOfflineReplay')).toContainText('Modo Offline Ativo');
      await page.click('#btnSend');
      await expect(page.locator('#responseBodyPre')).toContainText('offline-ok', { timeout: 10000 });
    } finally {
      await app.close();
    }
  });
});
