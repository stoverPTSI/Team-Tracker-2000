import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import pkg from './package.json' with { type: 'json' };

// Relative base so the build works at https://<user>.github.io/Team-Tracker-2000/
export default defineConfig({
  base: './',
  plugins: [react()],
  define: { __APP_VERSION__: JSON.stringify(pkg.version.replace(/\.0$/, '')) }, // 0.90.0 shows as 0.90
  build: { chunkSizeWarningLimit: 800 },
});
