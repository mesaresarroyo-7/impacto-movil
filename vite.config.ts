import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { randomUUID } from 'node:crypto';
import manifest from './package.json' with { type: 'json' };

const buildId = process.env.IMPACTO_BUILD_ID || process.env.VERCEL_DEPLOYMENT_ID || process.env.VERCEL_URL?.split('.')[0]
  || process.env.VERCEL_GIT_COMMIT_SHA || `build-${randomUUID()}`;

export default defineConfig({
  plugins: [react()],
  define: { 'import.meta.env.VITE_IMPACTO_RELEASE': JSON.stringify(`${manifest.version}+${buildId}`) },
  server: { host: '127.0.0.1', port: 5173, strictPort: true },
  preview: { host: '127.0.0.1', port: 4173 },
});
