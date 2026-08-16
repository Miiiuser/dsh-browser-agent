// bridge.mjs - Persistent browser bridge. Holds a Playwright browser and serves
// a small JSON HTTP API on loopback so any process (or a text-only LLM agent)
// can drive the browser over plain HTTP.
//
// Two modes:
//   managed (default) - launch its own browser (Edge/Chrome/Chromium auto-detected)
//   attach  (BA_CDP_URL set) - connect to an already-running browser over CDP
//     (useful inside sandboxes where launching a browser is blocked: start the
//      browser yourself with --remote-debugging-port, then point BA_CDP_URL at it)
//
// Env:
//   BA_PORT      bridge listen port (default 9333)
//   BA_HEADLESS  1 for headless
//   BA_BROWSER   edge | chrome | chromium | auto (default auto)
//   BA_PROFILE   persistent user-data-dir (default <home>/.dsh-browser-agent/profile)
//   BA_CDP_URL   e.g. http://127.0.0.1:9222 to attach instead of launching

import { chromium } from 'playwright-core';
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

function env(name, def = '') {
  return process.env[name] || def;
}

const PORT = parseInt(env('BA_PORT', env('DSH_BRIDGE_PORT', '9333')), 10);
const headless = env('BA_HEADLESS', '0') === '1';
const cdpUrl = env('BA_CDP_URL', '');
const profile = env('BA_PROFILE', path.join(env('USERPROFILE') || os.homedir(), '.dsh-browser-agent', 'profile'));

function parseViewport(spec) {
  const m = /^(\d+)[xX](\d+)$/.exec(String(spec).trim());
  if (m) return { width: parseInt(m[1], 10), height: parseInt(m[2], 10) };
  return { width: 1440, height: 900 };
}
const viewport = parseViewport(env('BA_VIEWPORT', '1440x900'));

function browserCandidates() {
  const list = [];
  const win = process.platform === 'win32';
  const pf = process.env.PROGRAMFILES || 'C:\\Program Files';
  const pf86 = process.env['PROGRAMFILES(X86)'] || 'C:\\Program Files (x86)';
  const la = process.env.LOCALAPPDATA || path.join(env('USERPROFILE'), 'AppData', 'Local');
  if (win) {
    list.push(
      { name: 'edge', path: path.join(pf86, 'Microsoft', 'Edge', 'Application', 'msedge.exe') },
      { name: 'edge', path: path.join(pf, 'Microsoft', 'Edge', 'Application', 'msedge.exe') },
      { name: 'chrome', path: path.join(pf, 'Google', 'Chrome', 'Application', 'chrome.exe') },
      { name: 'chrome', path: path.join(pf86, 'Google', 'Chrome', 'Application', 'chrome.exe') },
      { name: 'chrome', path: path.join(la, 'Google', 'Chrome', 'Application', 'chrome.exe') },
      { name: 'chromium', path: path.join(la, 'Chromium', 'Application', 'chrome.exe') },
    );
  } else if (process.platform === 'darwin') {
    list.push(
      { name: 'chrome', path: '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome' },
      { name: 'edge', path: '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge' },
      { name: 'chromium', path: '/Applications/Chromium.app/Contents/MacOS/Chromium' },
    );
  } else {
    list.push(
      { name: 'chrome', path: '/usr/bin/google-chrome' },
      { name: 'chromium', path: '/usr/bin/chromium' },
      { name: 'chromium', path: '/usr/bin/chromium-browser' },
      { name: 'edge', path: '/usr/bin/microsoft-edge' },
    );
  }
  return list;
}

function findBrowser() {
  const explicit = env('BA_BROWSER', 'auto').toLowerCase();
  const candidates = browserCandidates();
  if (explicit !== 'auto') {
    const hit = candidates.find((c) => c.name === explicit);
    if (hit && fs.existsSync(hit.path)) return hit;
    if (fs.existsSync(explicit)) return { name: path.basename(explicit), path: explicit };
    return { name: explicit, path: explicit };
  }
  return candidates.find((c) => fs.existsSync(c.path));
}

async function connect() {
  if (cdpUrl) {
    const browser = await chromium.connectOverCDP(cdpUrl);
    const context = browser.contexts()[0] || (await browser.newContext());
    let page = context.pages().find((p) => p.url() !== 'about:blank') || context.pages()[0];
    if (!page) page = await context.newPage();
    return { browser, context, page, managed: false };
  }

  const found = findBrowser();
  if (!found || !fs.existsSync(found.path)) {
    throw new Error(
      'no browser found. Install Edge/Chrome/Chromium, or set BA_BROWSER to a full path, ' +
      'or launch a browser yourself with --remote-debugging-port and set BA_CDP_URL.'
    );
  }
  // clear stale Chromium singleton locks (preserve cookies / login state)
  fs.mkdirSync(profile, { recursive: true });
  for (const f of ['SingletonLock', 'SingletonCookie', 'SingletonSocket']) {
    try { fs.rmSync(path.join(profile, f), { force: true }); } catch { /* ignore */ }
  }
  const context = await chromium.launchPersistentContext(profile, {
    executablePath: found.path,
    headless,
    viewport,
    args: [
      '--no-sandbox',
      '--disable-gpu',
      '--disable-software-rasterizer',
      '--disable-crash-reporter',
      '--disable-breakpad',
      '--no-first-run',
      '--no-default-browser-check',
      '--start-maximized',
    ],
  });
  let page = context.pages()[0];
  if (!page) page = await context.newPage();
  await page.bringToFront().catch(() => {});
  return { browser: null, context, page, managed: true };
}

function write(res, obj) {
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.end(JSON.stringify(obj));
}

async function collect(page) {
  return page.evaluate(() => {
    const SELECTOR = 'a, button, input, textarea, select, [role], [onclick], [tabindex], label, img, h1, h2, h3, h4, h5, h6, li';
    const seen = new Set();
    const items = [];
    for (const el of document.querySelectorAll(SELECTOR)) {
      const r = el.getBoundingClientRect();
      const style = getComputedStyle(el);
      const visible = r.width > 0 && r.height > 0 && r.bottom > 0 && r.right > 0 &&
        style.visibility !== 'hidden' && style.display !== 'none';
      if (!visible || seen.has(el)) continue;
      seen.add(el);
      const tag = el.tagName.toLowerCase();
      const text = (el.innerText || el.value || el.getAttribute('aria-label') || '').trim().slice(0, 200);
      if (!text && !['img', 'input', 'button', 'textarea', 'select'].includes(tag)) continue;
      items.push({
        ref: String(items.length + 1),
        tag,
        text,
        type: tag === 'input' ? (el.type || 'text') : tag === 'textarea' ? 'textarea' : tag === 'select' ? 'select' : '',
        role: el.getAttribute('role') || '',
        id: el.id || '',
        name: el.getAttribute('name') || '',
        href: el.href || '',
        placeholder: el.getAttribute('placeholder') || '',
        aria: el.getAttribute('aria-label') || '',
        box: { x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width), h: Math.round(r.height) },
      });
    }
    return items;
  });
}

async function findTarget(page, ref) {
  const items = await collect(page);
  if (/^\d+$/.test(ref)) {
    const i = parseInt(ref, 10) - 1;
    if (i >= 0 && i < items.length) return items[i];
    throw new Error('ref out of range: ' + ref + ' (have ' + items.length + ' items)');
  }
  const byText = items.filter((it) => it.text && it.text.includes(ref));
  if (byText.length) return byText[0];
  throw new Error('no element matches: ' + ref);
}

function escAttr(s) {
  return String(s).replace(/\\/g, '\\\\').replace(/"/g, '\\"');
}

async function locatorFor(page, ref) {
  const target = await findTarget(page, ref);
  if (target.id) {
    const byId = page.locator(`[id="${escAttr(target.id)}"]`);
    if (await byId.count()) return byId.first();
  }
  if (target.placeholder) {
    const byPh = page.getByPlaceholder(target.placeholder).first();
    if (await byPh.count()) return byPh;
  }
  if (target.name) {
    const byName = page.locator(`[name="${escAttr(target.name)}"]`);
    if (await byName.count()) return byName.first();
  }
  if (target.text) {
    const byText = page.getByText(target.text, { exact: false }).first();
    if (await byText.count()) return byText;
  }
  if (target.aria) {
    const byAria = page.getByRole(target.role || 'button', { name: target.aria }).first();
    if (await byAria.count()) return byAria;
  }
  throw new Error('cannot build locator for ref ' + ref + ' (' + target.tag + ' "' + (target.text || '') + '")');
}

export async function startBridge() {
  const { context, page: initialPage, managed } = await connect();
  let page = initialPage;

  // Follow new tabs/popups: when a click opens a new page, switch the working
  // page to it so agent actions and the sidebar preview stay on the latest page.
  context.on('page', (newPage) => {
    page = newPage;
  });

  // If the browser window is closed (or crashes), exit so the idempotent
  // launcher detects a free port and can relaunch instead of serving dead pages.
  context.on('close', () => {
    process.stderr.write('browser closed — bridge exiting\n');
    process.exit(0);
  });

  const server = http.createServer(async (req, res) => {
    let body = '';
    for await (const chunk of req) body += chunk;
    let cmd = {};
    try { cmd = JSON.parse(body || '{}'); } catch { /* bad json -> unknown op below */ }

    const ok = (result) => write(res, { ok: true, result });
    const err = (e) => write(res, { ok: false, error: e && e.message ? e.message : String(e) });

    try {
      switch (cmd.op) {
        case 'ping': return ok({ url: page.url(), title: await page.title(), managed });
        case 'open':
          await page.goto(cmd.url, { waitUntil: 'load', timeout: 45000 });
          return ok({ url: page.url(), title: await page.title() });
        case 'url': return ok(page.url());
        case 'title': return ok(await page.title());
        case 'snapshot': return ok({ url: page.url(), title: await page.title(), items: await collect(page) });
        case 'text': {
          const t = await page.evaluate(() => (document.body ? document.body.innerText : ''));
          return ok(t.slice(0, 50000));
        }
        case 'html': {
          const h = await page.evaluate(() => (document.body ? document.body.innerHTML : ''));
          return ok(h.slice(0, 100000));
        }
        case 'screenshot':
          await page.screenshot({ path: cmd.path, fullPage: !!cmd.full });
          return ok({ path: cmd.path, fullPage: !!cmd.full });
        case 'click': {
          const before = context.pages().length;
          const loc = await locatorFor(page, cmd.ref);
          await loc.click({ timeout: 15000 });
          await page.waitForTimeout(400);
          const pages = context.pages();
          const latest = pages[pages.length - 1];
          if (pages.length > before && latest && !latest.isClosed()) page = latest;
          return ok({ clicked: cmd.ref, url: page.url() });
        }
        case 'type': {
          const loc = await locatorFor(page, cmd.ref);
          await loc.click({ timeout: 10000 });
          await loc.fill(cmd.text || '');
          return ok({ typed: cmd.ref, text: cmd.text || '' });
        }
        case 'press':
          await page.keyboard.press(cmd.key || 'Enter');
          return ok({ pressed: cmd.key || 'Enter' });
        case 'scroll': {
          const dir = cmd.dir || 'down';
          if (dir === 'bottom') await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
          else if (dir === 'top') await page.evaluate(() => window.scrollTo(0, 0));
          else await page.mouse.wheel(0, dir === 'up' ? -600 : 600);
          return ok({ scrolled: dir });
        }
        case 'screenshot_base64': {
          const buf = await page.screenshot({ type: 'jpeg', quality: 80 });
          const vp = page.viewportSize() || { width: 1440, height: 900 };
          return ok({ frame: buf.toString('base64'), width: vp.width, height: vp.height, url: page.url() });
        }
        case 'viewsize': {
          const vp = page.viewportSize();
          return ok(vp);
        }
        case 'click_at': {
          await page.mouse.click(Number(cmd.x), Number(cmd.y));
          return ok({ clicked: { x: Number(cmd.x), y: Number(cmd.y) }, url: page.url() });
        }
        case 'scroll_at': {
          const x = Number(cmd.x);
          const y = Number(cmd.y);
          const dy = Number(cmd.deltaY) || -600;
          await page.mouse.move(x, y);
          await page.mouse.wheel(0, dy);
          return ok({ scrolled: { x, y, deltaY: dy } });
        }
        case 'eval': {
          const v = await page.evaluate(cmd.js || 'null');
          return ok(v === undefined ? null : v);
        }
        case 'wait':
          await page.waitForTimeout(cmd.ms || 1000);
          return ok({ waited: cmd.ms || 1000 });
        case 'back':
          await page.goBack().catch(() => {});
          return ok({ url: page.url() });
        case 'forward':
          await page.goForward().catch(() => {});
          return ok({ url: page.url() });
        case 'newtab': {
          const p = await context.newPage();
          return ok({ url: p.url() });
        }
        case 'tabs': {
          const tabs = await Promise.all(context.pages().map(async (p) => ({ url: p.url(), title: await p.title() })));
          return ok(tabs);
        }
        case 'shutdown':
          write(res, { ok: true, result: { shutdown: true } });
          await context.close().catch(() => {});
          server.close(() => process.exit(0));
          setTimeout(() => process.exit(0), 500).unref();
          return;
        default:
          return err(new Error('unknown op: ' + (cmd.op || '(empty)')));
      }
    } catch (e) {
      return err(e);
    }
  });

  server.on('error', (e) => {
    if (e && e.code === 'EADDRINUSE') {
      process.stderr.write(`port ${PORT} is already in use — another bridge is likely running. ` +
        'Reuse it (default address http://127.0.0.1:' + PORT + ') or stop it first.\n');
      process.exit(1);
    }
    throw e;
  });

  server.listen(PORT, '127.0.0.1', () => {
    process.stdout.write(`bridge ready on http://127.0.0.1:${PORT} (headless=${headless}, managed=${managed}, browser=${env('BA_BROWSER', 'auto')})\n`);
  });

  const shutdown = () => { context.close().catch(() => {}); process.exit(0); };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
  process.on('SIGHUP', shutdown);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  startBridge().catch((e) => {
    process.stderr.write('ERROR: ' + (e && e.message ? e.message : String(e)) + '\n');
    process.exit(1);
  });
}
