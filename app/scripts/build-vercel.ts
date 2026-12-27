/**
 * Packages the built site and the relayer as Vercel's Build Output API v3 (https://vercel.com/docs/build-output-api),
 * so the relayer that runs in production is the bundle built and tested here. Runs after `vite build`.
 */
import { cpSync, existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { build } from 'vite';
import { BSC_PUBLIC_RPCS } from '../src/lib/chains';
import { ONECLICK_BASE_URL } from '../src/lib/constants';

const app = fileURLToPath(new URL('..', import.meta.url));
const output = `${app}/.vercel/output`;
const relayer = `${output}/functions/api/relay.func`;

/** Exactly the hosts the page talks to: its own relayer, BNB Chain, and the swap service. */
export function securityHeaders(rpcUrls: readonly string[]): Record<string, string> {
  const connect = ["'self'", ONECLICK_BASE_URL, ...rpcUrls.map((url) => new URL(url).origin)];
  return {
    'content-security-policy': [
      "default-src 'none'",
      "script-src 'self'",
      "style-src 'self'",
      "font-src 'self'",
      "img-src 'self' data:",
      `connect-src ${[...new Set(connect)].join(' ')}`,
      "base-uri 'none'",
      "form-action 'none'",
      "frame-ancestors 'none'",
    ].join('; '),
    'referrer-policy': 'no-referrer',
    'x-content-type-options': 'nosniff',
    'permissions-policy': 'camera=(), microphone=(), geolocation=()',
    'strict-transport-security': 'max-age=63072000; includeSubDomains',
  };
}

async function main() {
  if (!existsSync(`${app}/dist/index.html`)) throw new Error('Run `vite build` first.');
  // Our own generated folder: start clean so nothing stale is deployed.
  rmSync(output, { recursive: true, force: true });
  mkdirSync(relayer, { recursive: true });
  cpSync(`${app}/dist`, `${output}/static`, { recursive: true, filter: (source) => !source.endsWith('.map') });

  await build({
    root: app,
    configFile: false,
    publicDir: false,
    logLevel: 'warn',
    ssr: { noExternal: true, target: 'node' },
    build: {
      ssr: 'server/vercel.ts',
      target: 'node22',
      outDir: relayer,
      emptyOutDir: false,
      rolldownOptions: { output: { entryFileNames: 'index.mjs', format: 'es', codeSplitting: false } },
    },
  });
  writeFileSync(
    `${relayer}/.vc-config.json`,
    JSON.stringify({ runtime: 'nodejs22.x', handler: 'index.mjs', launcherType: 'Nodejs', shouldAddHelpers: false, maxDuration: 60 }, null, 2),
  );

  const configured = process.env.VITE_BSC_RPC_URLS?.split(',').map((s) => s.trim()).filter(Boolean);
  writeFileSync(
    `${output}/config.json`,
    JSON.stringify(
      {
        version: 3,
        routes: [
          { src: '/.*', headers: securityHeaders(configured?.length ? configured : BSC_PUBLIC_RPCS), continue: true },
          { src: '/assets/.*', headers: { 'cache-control': 'public, max-age=31536000, immutable' }, continue: true },
          { handle: 'filesystem' },
        ],
      },
      null,
      2,
    ),
  );
  console.log('Wrote .vercel/output');
}

if (process.argv[1] === fileURLToPath(import.meta.url)) await main();
