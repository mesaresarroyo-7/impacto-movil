import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';
import manifest from './package.json' with { type: 'json' };
export default defineConfig({
  plugins: [react()],
  define: { 'import.meta.env.VITE_IMPACTO_RELEASE': JSON.stringify(`${manifest.version}+test`) },
  test: { environment: 'jsdom', include: ['tests/**/*.test.{ts,tsx}'], restoreMocks: true, testTimeout: 10000 },
});

