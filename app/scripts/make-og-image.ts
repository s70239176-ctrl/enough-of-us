/**
 * Draws public/og.png, the 1200x630 link-preview image, with the site's own typefaces, colours and engravings.
 * Needs Chrome, Edge or Chromium: set BROWSER to its path if it isn't found. Run: npm run og
 */
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import type { Address } from 'viem';
import { engraveSeal, engraveStrip } from '../src/lib/engraving';

const app = fileURLToPath(new URL('..', import.meta.url));
const browser = [
  process.env.BROWSER,
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/usr/bin/google-chrome',
  '/usr/bin/chromium',
].find((path) => path && existsSync(path));
if (!browser) throw new Error('No Chrome, Edge or Chromium found. Set BROWSER to its path.');

/** The first practice fund, so the image matches what a visitor finds behind the link. */
const FUND: Address = '0xED9D9975F12A8E7Ab961d3fF895352A96DaF5523';
const font = (file: string) => `data:font/woff2;base64,${readFileSync(join(app, 'src/fonts', file)).toString('base64')}`;

function seal(size: number, line: number, color: string, style = '') {
  const rings = engraveSeal(FUND, 'fine')
    .map((ring) => [1, -1].map((side) => ring.turns.map((turn) => `<path d="${ring.path}" transform="scale(${side} 1) rotate(${turn})"/>`).join('')).join(''))
    .join('');
  return `<svg width="${size}" height="${size}" viewBox="-101 -101 202 202" fill="none" stroke="${color}" stroke-width="${(line * 202) / size}" style="${style}">${rings}</svg>`;
}
const strip = engraveStrip(FUND, 18);
const contributions = [10, 5, 10, 10];
const rows = [
  ['Dec 20', '$10.00'],
  ['Dec 20', '$10.00'],
  ['Dec 19', '$5.00'],
  ['Dec 19', '$10.00'],
];
const html = `<!doctype html><meta charset="utf-8"><style>
@font-face{font-family:S;src:url(${font('stix-two-text-latin-wght-normal.woff2')});font-weight:400 700}
@font-face{font-family:P;src:url(${font('public-sans-latin-wght-normal.woff2')});font-weight:100 900}
*{box-sizing:border-box;margin:0}
body{position:relative;width:1200px;height:630px;background:#54102a;color:#fff;font:21px/1.45 P;display:grid;grid-template-columns:546px 1fr;gap:48px;padding:0 52px 0 60px;align-items:center;overflow:hidden}
body>*{position:relative}
.brand{display:flex;gap:14px;align-items:center;font:500 29px S;margin-bottom:40px}
h1{font:400 65px/1.03 S;letter-spacing:-.025em;text-wrap:balance}
p.lede{color:#ead9df;font-size:24px;margin-top:28px;max-width:500px}
.sheet{background:#fff;color:#1a1719;padding:11px 11px 0}.body{padding:20px 24px 24px}
.head{display:flex;gap:18px;align-items:center}.head p{color:#665f63;font-size:18px}h2{font:500 24px S;letter-spacing:-.01em;margin-top:4px;white-space:nowrap}
table{width:100%;border-collapse:collapse;font-size:20px;font-variant-numeric:tabular-nums;margin-top:16px}
th{font-weight:400;color:#665f63;font-size:18px;text-align:left;padding:8px 0;border-bottom:1.5px solid #1a1719}
td{padding:11px 0;border-bottom:1px solid #dad6d8}tr:last-child td{border-bottom:1.5px solid #1a1719}
.n{text-align:right}.name{width:44%}td.name i{display:block;height:20px;border-bottom:1.5px dashed #8d868a}
.total{display:flex;align-items:center;gap:16px;margin-top:20px;font-size:20px;white-space:nowrap}
.tally{flex:1;display:flex;gap:3px;height:12px;background:linear-gradient(#dad6d8,#dad6d8) 0 100%/100% 2px no-repeat}.tally i{background:#6b1230}
</style><body>${seal(980, 0.8, 'rgba(255,255,255,.17)', 'position:absolute;left:390px;top:-175px')}<div>
<div class="brand"><svg width="36" height="36" viewBox="0 0 32 32" fill="none" stroke="#fff" stroke-width="2.75"><path d="M7 5v22M13 5v22M19 5v22M25 5v22M2 23 30 9"/></svg>Enough of Us</div>
<h1>A fund that can refund you without knowing who you are.</h1>
<p class="lede">Give from shielded ZEC and stay off the donor list. Refunded if the goal is missed.</p></div>
<div class="sheet"><svg width="100%" height="18" style="display:block"><defs><pattern id="strip" width="${strip.period}" height="18" patternUnits="userSpaceOnUse" fill="none" stroke="#6b1230" stroke-width=".7">${strip.paths.map((d) => `<path d="${d}"/>`).join('')}</pattern></defs><rect width="100%" height="18" fill="url(#strip)"/></svg>
<div class="body"><div class="head">${seal(92, 0.6, '#6b1230', 'flex:none')}<div><p>Statement of account, practice fund</p><h2>Tenants’ repair case: legal fund</h2></div></div>
<table><tr><th>Date<th class="name">Name<th class="n">Amount</tr>${rows.map(([d, a]) => `<tr><td>${d}<td class="name"><i></i><td class="n">${a}</tr>`).join('')}</table>
<div class="total"><span>Raised <b>$35</b></span><span class="tally">${contributions.map((c) => `<i style="width:${(c / 60) * 100}%"></i>`).join('')}</span><span>Goal $60</span></div></div></div>`;

// A cache folder that stays, so nothing needs clearing up afterwards.
const work = join(app, 'node_modules/.cache/og');
mkdirSync(work, { recursive: true });
const page = join(work, 'og.html');
const out = join(app, 'public/og.png');
writeFileSync(page, html);
execFileSync(
  browser,
  ['--headless=new', '--disable-gpu', '--no-first-run', '--hide-scrollbars', '--force-device-scale-factor=1', `--user-data-dir=${join(work, 'profile')}`,
    '--window-size=1200,630', '--virtual-time-budget=3000', `--screenshot=${out}`, pathToFileURL(page).href],
  { stdio: 'ignore', timeout: 45_000 },
);
const png = readFileSync(out);
const size = `${png.readUInt32BE(16)}x${png.readUInt32BE(20)}`;
if (size !== '1200x630') throw new Error(`Expected 1200x630, got ${size}`);
console.log(`Wrote public/og.png (${Math.round(png.length / 1024)} KB)`);
