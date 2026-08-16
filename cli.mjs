#!/usr/bin/env node
// cli.mjs - Unified entry point for dsh-browser-agent.
//
//   browser-agent start                      run the bridge (blocking; launch in background)
//   browser-agent stop                       stop a running bridge
//   browser-agent ping | open <url> | url | title | snapshot | text | html
//   browser-agent screenshot <path> [-full]
//   browser-agent click <ref> | type <ref> <text> | press <key> | scroll <dir>
//   browser-agent eval <js> | wait <ms> | back | forward | tabs | newtab
//   browser-agent see <prompt...>            screenshot the page, then describe it with vision
//   browser-agent vision <image> <prompt...> describe a local image with vision
//
// Vision flags (for `see` / `vision`): --provider glm|custom|local, --thinking, --model, --api-key

import os from 'node:os';
import fs from 'node:fs';
import path from 'node:path';
import { callBridge } from './src/client.mjs';
import { describeImage } from './src/vlm.mjs';

const cmd = process.argv[2];
const args = process.argv.slice(3);

function splitFlags(list) {
  const flags = {};
  const rest = [];
  for (let i = 0; i < list.length; i++) {
    const a = list[i];
    if (a === '--thinking') { flags.thinking = true; continue; }
    if (a === '-full' || a === '--full') { flags.full = true; continue; }
    if (a.startsWith('--') && ['--provider', '--model', '--api-key', '--base-url', '--timeout'].includes(a)) {
      flags[a.slice(2)] = list[i + 1];
      i++;
      continue;
    }
    rest.push(a);
  }
  return { flags, rest };
}

function printJson(x) {
  process.stdout.write(JSON.stringify(x, null, 2) + '\n');
}

const HELP = `dsh-browser-agent — browser automation + vision for text-only LLMs

Usage: browser-agent <command> [args]

Server:
  start                          run the bridge (blocking; launch in background)
  stop                           stop a running bridge

Control (needs a running bridge):
  ping
  open <url>                     navigate
  url                            print current URL
  title                          print page title
  snapshot                       list interactive elements (tag/type/id/placeholder/text/ref)
  text                           page visible text
  html                           page body HTML
  screenshot <path> [-full]      save a screenshot
  click <ref>                    click element by ref (from snapshot) or by text
  type <ref> <text>              click then type into element
  press <key>                    press a keyboard key (e.g. Enter)
  scroll <down|up|bottom|top>
  eval <js>                      run JS in the page, print result
  wait <ms>
  back | forward | tabs | newtab

Vision:
  see <prompt...>                screenshot page, then describe it (GLM by default)
  vision <image> <prompt...>     describe a local image file
  flags: --provider glm|custom|local, --thinking, --model <m>, --api-key <k>

Env: BA_PORT, BA_HEADLESS, BA_BROWSER, BA_PROFILE, BA_CDP_URL, BA_BRIDGE_URL,
     VLM_PROVIDER, GLM_API_KEY, VLM_BASE_URL, VLM_MODEL, VLM_API_KEY
`;

async function visionOpts(flags) {
  const o = { thinking: !!flags.thinking };
  if (flags.provider) o.provider = flags.provider;
  if (flags.model) o.model = flags.model;
  if (flags.apiKey) o.apiKey = flags.apiKey;
  if (flags.baseUrl) o.baseUrl = flags.baseUrl;
  if (flags.timeout) o.timeoutSec = parseInt(flags.timeout, 10);
  return o;
}

async function control() {
  const { flags, rest } = splitFlags(args);
  let op;
  switch (cmd) {
    case 'ping': op = { op: 'ping' }; break;
    case 'open': op = { op: 'open', url: rest[0] }; break;
    case 'url': op = { op: 'url' }; break;
    case 'title': op = { op: 'title' }; break;
    case 'snapshot': op = { op: 'snapshot' }; break;
    case 'text': op = { op: 'text' }; break;
    case 'html': op = { op: 'html' }; break;
    case 'screenshot': op = { op: 'screenshot', path: rest[0], full: !!flags.full }; break;
    case 'click': op = { op: 'click', ref: rest[0] }; break;
    case 'type': op = { op: 'type', ref: rest[0], text: rest.slice(1).join(' ') }; break;
    case 'press': op = { op: 'press', key: rest[0] }; break;
    case 'scroll': op = { op: 'scroll', dir: rest[0] }; break;
    case 'frame': op = { op: 'screenshot_base64' }; break;
    case 'viewsize': op = { op: 'viewsize' }; break;
    case 'click-at': op = { op: 'click_at', x: rest[0], y: rest[1] }; break;
    case 'scroll-at': op = { op: 'scroll_at', x: rest[0], y: rest[1], deltaY: rest[2] }; break;
    case 'eval': op = { op: 'eval', js: rest.join(' ') }; break;
    case 'wait': op = { op: 'wait', ms: parseInt(rest[0] || '1000', 10) }; break;
    case 'back': op = { op: 'back' }; break;
    case 'forward': op = { op: 'forward' }; break;
    case 'tabs': op = { op: 'tabs' }; break;
    case 'newtab': op = { op: 'newtab' }; break;
    case 'stop': op = { op: 'shutdown' }; break;
    default: throw new Error('unknown command: ' + cmd + '\n\n' + HELP);
  }
  const r = await callBridge(op);
  if (r.ok) printJson(r.result);
  else { process.stderr.write('ERROR: ' + r.error + '\n'); process.exit(1); }
}

async function main() {
  if (!cmd || cmd === 'help' || cmd === '--help' || cmd === '-h') {
    process.stdout.write(HELP);
    return;
  }
  if (cmd === 'start') {
    const { startBridge } = await import('./src/bridge.mjs');
    return startBridge();
  }
  if (cmd === 'see') {
    const { flags, rest } = splitFlags(args);
    const prompt = rest.join(' ');
    if (!prompt) throw new Error('usage: browser-agent see <prompt...>');
    const shot = path.join(os.tmpdir(), 'ba-shot-' + Date.now() + '.png');
    const r = await callBridge({ op: 'screenshot', path: shot });
    if (!r.ok) { process.stderr.write('ERROR: ' + r.error + '\n'); process.exit(1); }
    try {
      const env2 = await describeImage(shot, prompt, await visionOpts(flags));
      printJson(env2);
    } finally {
      fs.rmSync(shot, { force: true });
    }
    return;
  }
  if (cmd === 'vision') {
    const { flags, rest } = splitFlags(args);
    const image = rest[0];
    const prompt = rest.slice(1).join(' ') || 'Describe this image in detail.';
    if (!image) throw new Error('usage: browser-agent vision <image> <prompt...>');
    const env2 = await describeImage(image, prompt, await visionOpts(flags));
    printJson(env2);
    return;
  }
  await control();
}

main().catch((e) => {
  process.stderr.write('ERROR: ' + (e && e.message ? e.message : String(e)) + '\n');
  process.exit(1);
});
