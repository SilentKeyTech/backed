// Full-page screenshots of the real demo with the installed Chrome, ended by its own PID only.
//   node assets/shoot.mjs <url> <out.png> <width> <height>
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, statSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
const [url, out, w = '1440', h = '3600'] = process.argv.slice(2);
const CHROME = 'C:/Program Files/Google/Chrome/Application/chrome.exe';
if (existsSync(out)) rmSync(out);
const ch = spawn(CHROME, ['--headless=new', '--hide-scrollbars', '--no-first-run', '--disable-extensions',
  `--user-data-dir=${path.join(os.tmpdir(), 'backed-shoot-' + process.pid)}`, '--force-device-scale-factor=2', `--window-size=${w},${h}`,
  '--default-background-color=0a0d14ff', '--virtual-time-budget=5000', `--screenshot=${out}`, url], { stdio: 'ignore' });
let exited = false; ch.on('exit', () => { exited = true; });
let last = -1;
for (let i = 0; i < 200; i++) {
  await new Promise((r) => setTimeout(r, 300));
  const sz = existsSync(out) ? statSync(out).size : -1;
  if (sz > 0 && sz === last) break;
  last = sz;
}
if (!exited) spawnSync('taskkill', ['/PID', String(ch.pid), '/T', '/F'], { stdio: 'ignore' });
console.log(out, existsSync(out) ? statSync(out).size : 'missing');
