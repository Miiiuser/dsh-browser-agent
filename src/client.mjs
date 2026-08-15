// client.mjs - Minimal HTTP client for the bridge.
import http from 'node:http';

export function bridgeUrl() {
  if (process.env.BA_BRIDGE_URL) return process.env.BA_BRIDGE_URL.replace(/\/+$/, '');
  const port = process.env.BA_PORT || process.env.DSH_BRIDGE_PORT || '9333';
  return 'http://127.0.0.1:' + port;
}

export function callBridge(op) {
  return new Promise((resolve, reject) => {
    let u;
    try { u = new URL(bridgeUrl()); } catch (e) { reject(new Error('bad BA_BRIDGE_URL: ' + e.message)); return; }
    const payload = JSON.stringify(op);
    const req = http.request({
      hostname: u.hostname,
      port: u.port || (u.protocol === 'https:' ? 443 : 80),
      path: '/',
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(payload) },
      timeout: 60000,
    }, (res) => {
      let data = '';
      res.on('data', (c) => (data += c));
      res.on('end', () => {
        try { resolve(JSON.parse(data)); }
        catch { reject(new Error('bad bridge response: ' + data.slice(0, 200))); }
      });
    });
    req.on('timeout', () => req.destroy(new Error('bridge request timed out')));
    req.on('error', (e) => {
      if (e.code === 'ECONNREFUSED') reject(new Error('bridge not running. Start it first: browser-agent start'));
      else reject(e);
    });
    req.write(payload);
    req.end();
  });
}
