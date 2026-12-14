'use strict';

const { chromium } = require('playwright');
const { login } = require('./filo_native_republish.cjs');

const BASE = 'https://ifilo.net';
const ROUTES = [
  '/user/analytics',
  '/user/statistic',
  '/my/videos',
  '/finance/incomeReport',
];

function shape(value, depth = 0) {
  if (value === null) return 'null';
  if (Array.isArray(value)) {
    const first = value.length ? shape(value[0], depth + 1) : 'empty';
    return { type: 'array', length: value.length, itemShape: depth < 2 ? first : 'omitted' };
  }
  if (typeof value !== 'object') return typeof value;
  const keys = Object.keys(value).slice(0, 60);
  if (depth >= 3) return { type: 'object', keys };
  const fields = {};
  for (const key of keys) fields[key] = shape(value[key], depth + 1);
  return { type: 'object', fields };
}

async function main() {
  if (!process.env.FILO_USER || !process.env.FILO_PASS) {
    throw new Error('filo_credentials_missing');
  }

  const browser = await chromium.launch({ headless: true });
  const context = await browser.newContext({ locale: 'fa-IR', viewport: { width: 1365, height: 1000 } });
  const page = await context.newPage();
  page.setDefaultTimeout(20000);

  const observations = [];
  const requestObservations = [];
  page.on('request', request => {
    try {
      const url = new URL(request.url());
      if (url.hostname !== 'ifilo.net' || !url.pathname.startsWith('/api/')) return;
      const raw = request.postData();
      let bodyShape = null;
      if (raw) {
        try {
          bodyShape = shape(JSON.parse(raw));
        } catch {
          const params = new URLSearchParams(raw);
          bodyShape = { type: 'form', keys: [...new Set([...params.keys()])].slice(0, 40) };
        }
      }
      requestObservations.push({
        path: url.pathname,
        method: request.method(),
        queryKeys: [...url.searchParams.keys()].slice(0, 30),
        safeQueryValues: Object.fromEntries([...url.searchParams.entries()].filter(([key]) => key === 'd')),
        safeBodyValues: (() => {
          try {
            const parsed = raw ? JSON.parse(raw) : {};
            return Object.fromEntries(['page', 'rowCount', 'videoType'].filter(key => parsed[key] !== undefined).map(key => [key, parsed[key]]));
          } catch { return {}; }
        })(),
        bodyShape,
      });
    } catch {}
  });
  const pending = new Set();
  page.on('response', response => {
    const task = (async () => {
      try {
        const url = new URL(response.url());
        if (url.hostname !== 'ifilo.net' || !url.pathname.startsWith('/api/')) return;
        const contentType = response.headers()['content-type'] || '';
        if (!contentType.includes('json')) return;
        const payload = await response.json().catch(() => null);
        if (payload === null) return;
        observations.push({
          path: url.pathname,
          method: response.request().method(),
          status: response.status(),
          shape: shape(payload),
        });
      } catch {
        // Ignore response bodies that are unavailable or not JSON.
      }
    })();
    pending.add(task);
    task.finally(() => pending.delete(task));
  });

  try {
    const result = await login(page);
    if (!result || result.authenticated !== true) throw new Error('filo_login_not_verified');

    const routeResults = [];
    for (const route of ROUTES) {
      const response = await page.goto(BASE + route, {
        waitUntil: 'domcontentloaded',
        timeout: 30000,
      });
      await page.waitForTimeout(1800);
      const currentPath = new URL(page.url()).pathname;
      const bodyText = await page.locator('body').innerText().catch(() => '');
      routeResults.push({
        requested: route,
        landed: currentPath,
        httpStatus: response ? response.status() : null,
        authenticatedRoute: currentPath !== '/login' && !bodyText.includes('ورود به فیلو'),
        tableRows: await page.locator('table tr').count().catch(() => 0),
        chartElements: await page.locator('canvas, svg, .apexcharts-canvas, .highcharts-container').count().catch(() => 0),
      });
    }

    await Promise.allSettled([...pending]);
    const unique = new Map();
    for (const item of observations) {
      const key = item.method + ' ' + item.path;
      const existing = unique.get(key);
      if (!existing || item.shape) unique.set(key, item);
    }

    const report = {
      authenticated: true,
      routes: routeResults,
      apiObservations: [...unique.values()].slice(0, 80),
      apiRequestShapes: requestObservations.filter((item, index, all) => all.findIndex(other => other.path === item.path && other.method === item.method) === index).slice(0, 80),
      rawMetricsValuesLogged: false,
      pageTextLogged: false,
      credentialsLogged: false,
    };
    console.log('FILO_ACCOUNT_METRICS_PROBE ' + JSON.stringify(report));
    if (routeResults.every(item => !item.authenticatedRoute)) {
      throw new Error('no_authenticated_analytics_routes_reached');
    }
  } finally {
    await context.close().catch(() => {});
    await browser.close().catch(() => {});
  }
}

main().catch(error => {
  console.error('FILO_ACCOUNT_METRICS_PROBE_FAILED ' + String(error && error.message || error).slice(0, 240));
  process.exitCode = 1;
});
