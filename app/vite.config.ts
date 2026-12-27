import { defineConfig } from 'vitest/config';
import type { Plugin } from 'vite';
import react from '@vitejs/plugin-react';

/** Link previews need absolute URLs. On Vercel the production domain is known at build time. */
function absoluteSocialUrls(): Plugin {
  const vercelHost = process.env.VERCEL_PROJECT_PRODUCTION_URL;
  const site = (process.env.SITE_URL ?? (vercelHost ? `https://${vercelHost}` : '')).replace(/\/$/, '');
  return {
    name: 'absolute-social-urls',
    transformIndexHtml: (html) =>
      site
        ? html
            .replace('content="/og.png"', `content="${site}/og.png"`)
            .replace('<meta property="og:type"', `<meta property="og:url" content="${site}/" />\n    <meta property="og:type"`)
        : html,
  };
}

export default defineConfig({
  plugins: [react(), absoluteSocialUrls()],
  build: {
    target: 'es2022',
    sourcemap: true,
    rolldownOptions: {
      output: {
        // Libraries change far less often than the app: separate chunks stay cached across deploys.
        codeSplitting: {
          groups: [
            { name: 'react', test: /node_modules[\\/](react|react-dom|scheduler)[\\/]/ },
            { name: 'viem', test: /node_modules[\\/](viem|ox|abitype|@noble|@scure)[\\/]/ },
            { name: 'vendor', test: /node_modules[\\/]/ },
          ],
        },
      },
    },
  },
  test: {
    environment: 'node',
    include: ['src/**/*.test.ts', 'server/**/*.test.ts', 'scripts/**/*.test.ts'],
  },
});
