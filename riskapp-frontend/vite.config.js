// SPDX-License-Identifier: Apache-2.0
// Copyright (C) 2026 Wightman Brown Limited
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],

  // In dev: proxy /api to the Express backend so the browser doesn't hit CORS.
  // Port and proxy target default to the normal dev values but can be overridden
  // (VITE_PORT / VITE_API_TARGET) so the E2E stack can run on separate ports
  // against riskapp_test without colliding with the dev servers.
  server: {
    port: parseInt(process.env.VITE_PORT || '5173', 10),
    proxy: {
      '/api': {
        target: process.env.VITE_API_TARGET || 'http://localhost:3000',
        changeOrigin: true,
      },
    },
  },

  // In production: Express serves the built bundle from its own /public dir.
  // Run: vite build   then start the Express server.
  build: {
    outDir: '../public',
    emptyOutDir: true,
    rollupOptions: {
      output: {
        // Libraries in chunks of their own, so a CIRKS release does not make
        // browsers download them again. Written as a function because Vite 8
        // (Rolldown) no longer accepts the object form.
        manualChunks(id) {
          if (!id.includes('/node_modules/')) return undefined;
          // React core — changes rarely, long cache life
          if (/\/node_modules\/(react|react-dom|react-router|react-router-dom|scheduler)\//.test(id)) return 'vendor-react';
          // Cytoscape only loads on Control/System detail pages
          if (id.includes('/node_modules/cytoscape/')) return 'vendor-cytoscape';
          // Axios — small but stable
          if (id.includes('/node_modules/axios/')) return 'vendor-axios';
          return undefined;
        },
      },
    },
  },
});
