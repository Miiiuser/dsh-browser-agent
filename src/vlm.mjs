// vlm.mjs - Vision caller for text-only LLMs (OpenAI-compatible).
//
// Providers (selected by VLM_PROVIDER or the `--provider` arg):
//   glm     (default) Zhipu GLM-4V series. Needs GLM_API_KEY.
//   custom  any OpenAI-compatible endpoint. Needs VLM_BASE_URL / VLM_MODEL / VLM_API_KEY.
//   local   probes Ollama (11434) / LM Studio (1234) / llama.cpp (8080).
//
// Uses Node's https module (not fetch) to avoid a libuv assertion on Windows
// when the process exits with an undici keep-alive socket open.
//
// CLI:  node vlm.mjs --image <path> --prompt "<text>" [--provider glm|custom|local]
//       [--model m] [--base-url u] [--api-key k] [--thinking] [--no-cache] [--timeout sec]
// Module: import { describeImage } from './src/vlm.mjs'

import fs from 'node:fs';
import crypto from 'node:crypto';
import path from 'node:path';
import https from 'node:https';
import http from 'node:http';
import { fileURLToPath } from 'node:url';

function env(name, def = '') {
  return process.env[name] || def;
}

const GLM_BASE = 'https://open.bigmodel.cn/api/paas/v4/chat/completions';
const GLM_MODEL = 'glm-4.6v-flash';
const GLM_THINKING_MODEL = 'glm-4.1v-thinking-flash';

function normUrl(u) {
  u = (u || '').trim().replace(/\/+$/, '');
  if (u && !u.endsWith('/chat/completions')) u += '/chat/completions';
  return u;
}

function postJson(url, key, body, timeoutMs) {
  return new Promise((resolve, reject) => {
    const mod = url.startsWith('https:') ? https : http;
    let u;
    try { u = new URL(url); } catch (e) { reject(new Error('bad URL: ' + url)); return; }
    const payload = JSON.stringify(body);
    const req = mod.request({
      hostname: u.hostname,
      port: u.port || (u.protocol === 'https:' ? 443 : 80),
      path: u.pathname + u.search,
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': 'Bearer ' + (key || ''),
        'Content-Length': Buffer.byteLength(payload),
      },
      timeout: timeoutMs,
    }, (res) => {
      let data = '';
      res.on('data', (c) => (data += c));
      res.on('end', () => resolve({ status: res.statusCode, text: data }));
    });
    req.on('timeout', () => req.destroy(new Error('request timed out')));
    req.on('error', reject);
    req.write(payload);
    req.end();
  });
}

function readLocalKey() {
  try {
    const here = fileURLToPath(import.meta.url);
    const root = path.resolve(path.dirname(here), '..');
    const f = path.join(root, '.glm-key');
    if (fs.existsSync(f)) return fs.readFileSync(f, 'utf8').trim();
  } catch (e) { /* ignore */ }
  return '';
}

function resolveProvider(provider, opts) {
  if (provider === 'local') {
    const probes = [
      ['ollama', 'http://127.0.0.1:11434/v1/chat/completions'],
      ['lmstudio', 'http://127.0.0.1:1234/v1/chat/completions'],
      ['llamacpp', 'http://127.0.0.1:8080/v1/chat/completions'],
    ];
    // a local attempt is one entry per probe; the loop tries them in order
    return probes.map(([, url]) => ({
      provider: 'local',
      model: opts.model || env('VLM_LOCAL_MODEL', 'qwen2.5-vl:3b'),
      url: normUrl(url),
      key: opts.apiKey || 'local',
    }));
  }
  if (provider === 'custom') {
    const url = normUrl(opts.baseUrl || env('VLM_BASE_URL'));
    const model = opts.model || env('VLM_MODEL');
    const key = opts.apiKey || env('VLM_API_KEY');
    if (!url || !model || !key) {
      throw new Error("custom provider needs VLM_BASE_URL, VLM_MODEL and VLM_API_KEY (or --base-url/--model/--api-key)");
    }
    return [{ provider: 'custom', model, url, key }];
  }
  // glm (default)
  const key = opts.apiKey || env('GLM_API_KEY') || readLocalKey();
  if (!key) throw new Error('glm provider needs GLM_API_KEY (or --api-key)');
  const model = opts.model || (opts.thinking ? GLM_THINKING_MODEL : GLM_MODEL);
  const attempts = [{ provider: 'glm', model, url: normUrl(GLM_BASE), key }];
  // auto-fallback to thinking model on 429
  if (!opts.model && !opts.thinking && !opts.apiKey) {
    attempts.push({ provider: 'glm', model: GLM_THINKING_MODEL, url: normUrl(GLM_BASE), key });
  }
  return attempts;
}

function envelopeFor(imagePath, prompt, attempt, content, imgHash, latencyMs) {
  return {
    task_type: 'image_reasoning',
    tool_used: `${attempt.provider}:${attempt.model}`,
    confidence: 'high',
    result: typeof content === 'string' ? content : JSON.stringify(content),
    metadata: {
      provider: attempt.provider,
      model: attempt.model,
      image_sha: imgHash.slice(0, 12),
      latency_ms: latencyMs,
      cached: false,
    },
  };
}

const cacheDir = path.join(env('USERPROFILE') || env('HOME') || '.', '.dsh-browser-agent', 'cache');

async function attemptOnce(imagePath, prompt, attempt, opts) {
  const bytes = fs.readFileSync(imagePath);
  const sizeMB = Math.round((bytes.length / (1024 * 1024)) * 100) / 100;
  if (sizeMB > 15) throw new Error('image too large (' + sizeMB + ' MB), max 15 MB');
  const b64 = bytes.toString('base64');
  const ext = path.extname(imagePath).toLowerCase();
  const mime = { '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.png': 'image/png', '.webp': 'image/webp', '.gif': 'image/gif', '.bmp': 'image/bmp' }[ext] || 'image/png';
  const imgHash = crypto.createHash('sha256').update(bytes).digest('hex');

  const ck = crypto.createHash('sha256').update(imgHash + '|' + prompt + '|' + attempt.provider + '|' + attempt.model).digest('hex');
  const cacheFile = path.join(cacheDir, ck + '.json');
  if (!opts.noCache && fs.existsSync(cacheFile)) {
    try {
      const c = JSON.parse(fs.readFileSync(cacheFile, 'utf8'));
      if (c && c.result) { c.metadata = { ...(c.metadata || {}), cached: true }; return { ok: true, envelope: c }; }
    } catch { /* ignore corrupt cache */ }
  }

  const body = {
    model: attempt.model,
    messages: [{ role: 'user', content: [
      { type: 'image_url', image_url: { url: `data:${mime};base64,${b64}` } },
      { type: 'text', text: prompt },
    ] }],
  };

  const t0 = Date.now();
  const { status, text } = await postJson(attempt.url, attempt.key, body, (opts.timeoutSec || 90) * 1000);
  const latency = Date.now() - t0;

  if (status < 200 || status >= 300) {
    return { ok: false, status, message: `provider=${attempt.provider} model=${attempt.model} HTTP ${status}: ${text.slice(0, 200)}` };
  }
  let data;
  try { data = JSON.parse(text); } catch { return { ok: false, status, message: 'non-JSON response' }; }
  const content = data && data.choices && data.choices[0] && data.choices[0].message && data.choices[0].message.content;
  if (!content) return { ok: false, status, message: 'empty response content' };

  const envelope = envelopeFor(imagePath, prompt, attempt, content, imgHash, latency);
  try {
    fs.mkdirSync(cacheDir, { recursive: true });
    fs.writeFileSync(cacheFile, JSON.stringify(envelope));
  } catch { /* cache is best-effort */ }
  return { ok: true, envelope };
}

export async function describeImage(imagePath, prompt, opts = {}) {
  if (!fs.existsSync(imagePath)) throw new Error('image not found: ' + imagePath);
  const provider = opts.provider || env('VLM_PROVIDER', 'glm');
  const attempts = resolveProvider(provider, opts);

  let fallbackFrom = null;
  for (const attempt of attempts) {
    const res = await attemptOnce(imagePath, prompt, attempt, opts);
    if (res.ok) {
      if (fallbackFrom) {
        res.envelope.metadata.fallback_from = fallbackFrom;
        res.envelope.metadata.fallback_to = attempt.model;
      }
      return res.envelope;
    }
    if (res.status === 429 && attempt.provider === 'glm' && attempts.length > 1) {
      fallbackFrom = attempt.model;
      process.stderr.write(`warning: ${attempt.model} rate-limited, falling back.\n`);
      continue;
    }
    throw new Error(res.message);
  }
  throw new Error('no vision provider available');
}

// ---- CLI entry ----
function arg(name, def = '') {
  const i = process.argv.indexOf(name);
  return i !== -1 && process.argv[i + 1] !== undefined ? process.argv[i + 1] : def;
}
const has = (name) => process.argv.includes(name);

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const imagePath = arg('--image');
  const prompt = arg('--prompt', 'Describe this image in detail.');
  if (!imagePath) { console.error('ERROR: --image required'); process.exit(1); }
  describeImage(imagePath, prompt, {
    provider: arg('--provider', ''),
    model: arg('--model', ''),
    baseUrl: arg('--base-url', ''),
    apiKey: arg('--api-key', ''),
    thinking: has('--thinking'),
    noCache: has('--no-cache'),
    timeoutSec: parseInt(arg('--timeout', '90'), 10),
  })
    .then((env2) => { process.stdout.write(JSON.stringify(env2, null, 2) + '\n'); })
    .catch((e) => { process.stderr.write('ERROR: ' + e.message + '\n'); process.exit(1); });
}
