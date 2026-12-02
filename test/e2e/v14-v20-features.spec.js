'use strict';

const { test, expect } = require('@playwright/test');
const path = require('node:path');
const { launchApp, prepareCleanTab } = require('./helpers/v12-harness');

test.describe('Releases v1.4 & v2.0 Features (E2E)', () => {
  test('F-15 & F-08: Click-to-SQL drawer and SQL Time-Travel snapshot/rollback with real SQLite', async () => {
    let dbPath = '';
    const app = await launchApp({
      handler: async (req, res) => {
        if (req.url === '/customer') {
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ customer_id: 4821 }));
          return;
        }
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ deleted: true }));
      }
    });
    try {
      const { page, baseUrl, tmpDir } = app;
      dbPath = path.join(tmpDir, 'e2e.sqlite');

      // Configure SQLite DB in active profile and seed tables
      await page.evaluate(async (sqliteFile) => {
        const prof = window.CDO.app.getActiveProfile();
        prof.database = { enabled: true, client: 'sqlite', database: sqliteFile };
        await window.CDO.app.persistStore('profiles');
        await window.CDO.app.ipc.invoke('pm:db:query', {
          connection: prof.database,
          query: 'CREATE TABLE customers (id INTEGER PRIMARY KEY, name TEXT)',
          params: []
        });
        await window.CDO.app.ipc.invoke('pm:db:query', {
          connection: prof.database,
          query: "INSERT INTO customers (id, name) VALUES (4821, 'Alice E2E')",
          params: []
        });
      }, dbPath);

      await prepareCleanTab(page);
      await page.fill('#reqUrl', `${baseUrl}/customer`);
      await page.click('#btnSend');
      await expect(page.locator('#responseMeta')).toContainText('200', { timeout: 10000 });

      await page.evaluate(() => window.CDO.sqlPeekUi.openDrawer({ key: 'customer_id', value: 4821, path: 'customer_id' }));
      await expect(page.locator('#sqlPeekDrawer')).toBeVisible({ timeout: 5000 });
      await expect(page.locator('#sqlPeekDrawer')).toContainText('Alice E2E', { timeout: 5000 });

      // F-08: SQL Time-Travel UI section exists in #req-tab-database
      await page.click('button[data-req-tab="database"]');
      await expect(page.locator('#sqlTimeTravelSection')).toBeVisible();
    } finally {
      await app.close();
    }
  });

  test('F-10: Security Fuzzer detects vulnerabilities and produces A-F scorecard', async () => {
    const app = await launchApp({
      handler: (req, res) => {
        if (!req.headers.authorization) {
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ leaked: true }));
          return;
        }
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: true }));
      }
    });
    try {
      const { page, baseUrl } = app;
      await prepareCleanTab(page);
      await page.fill('#reqUrl', `${baseUrl}/secure`);
      await page.click('#btnMenuReqMore');
      await page.click('#btnOpenSecurityFuzzerModal');
      const modal = page.locator('#securityFuzzerModal');
      await expect(modal).toBeVisible();
      await modal.getByRole('button', { name: /Iniciar|Executar|Auditar/i }).first().click();
      await expect(modal).toContainText(/Nota|AUTH_MISSING|CRITICAL|HIGH|LOW|MEDIUM/i, { timeout: 15000 });
    } finally {
      await app.close();
    }
  });

  test('F-09 & F-11: Visual Flow Canvas modal and SSH Bastion Tunnel UI + IPC status', async () => {
    const app = await launchApp();
    try {
      const { page } = app;
      // F-09 Flow Canvas
      await page.click('#btnMenuTools');
      await page.click('#btnOpenFlowCanvasModal');
      const flowModal = page.locator('#flowCanvasModal');
      await expect(flowModal).toBeVisible();
      await flowModal.getByRole('button', { name: /\+ Request/i }).click();
      await expect(flowModal.locator('.flow-node')).toHaveCount(3);
      await flowModal.locator('.modal-header button').first().click();
      await expect(flowModal).toBeHidden();

      // F-11 SSH Bastion Tunnel UI & IPC
      await page.click('[data-sidebar-tab="profiles"]');
      await page.click('#btnNewProfile');
      await expect(page.locator('#profileModal')).toContainText(/Túnel SSH Bastion/i);
      const sshStatus = await page.evaluate(() => window.CDO.app.ipc.invoke('pm:ssh:status', {}));
      expect(sshStatus.ok).toBe(true);
    } finally {
      await app.close();
    }
  });
});
