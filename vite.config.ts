/// <reference types="vitest/config" />
import path from 'node:path'
import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import { VitePWA } from 'vite-plugin-pwa'

// Tauri expects a fixed dev-server port and must not have the screen cleared.
const host = process.env.TAURI_DEV_HOST

export default defineConfig({
  plugins: [
    react(),
    tailwindcss(),
    // Installable phone app (PWA). The service worker only caches the app's own files;
    // it never caches database, bank or AI responses, so no financial data is stored offline.
    VitePWA({
      injectRegister: false, // registered in main.tsx, and only outside the desktop app
      registerType: 'autoUpdate',
      includeAssets: ['favicon.svg', 'apple-touch-icon.png'],
      manifest: {
        name: 'Lara',
        short_name: 'Lara',
        description: 'Your personal finances',
        start_url: './',
        scope: './',
        display: 'standalone',
        orientation: 'portrait',
        background_color: '#0c0a0a',
        theme_color: '#0c0a0a',
        icons: [
          { src: 'pwa-192.png', sizes: '192x192', type: 'image/png' },
          { src: 'pwa-512.png', sizes: '512x512', type: 'image/png' },
          { src: 'pwa-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
        ],
      },
      workbox: {
        globPatterns: ['**/*.{js,css,html,svg,png,jpg,woff2}'],
        importScripts: ['push-sw.js'], // shows notifications
        // One self-contained file, so the notification handler is registered the moment the worker
        // starts. Loaded later, a phone waking Lara for a message would find nobody listening.
        inlineWorkboxRuntime: true,
        globIgnores: ['push-sw.js'],
        navigateFallback: 'index.html',
        runtimeCaching: [],
        cleanupOutdatedCaches: true,
        maximumFileSizeToCacheInBytes: 3 * 1024 * 1024,
      },
    }),
  ],
  resolve: {
    alias: { '@': path.resolve(__dirname, './src') },
  },
  clearScreen: false,
  server: {
    port: 1420,
    strictPort: true,
    host: host || false,
    hmr: host ? { protocol: 'ws', host, port: 1421 } : undefined,
    watch: { ignored: ['**/src-tauri/**'] },
  },
  envPrefix: ['VITE_', 'TAURI_ENV_'],
  // Shown in Settings so you can tell which version your phone is running.
  define: { __BUILD_TIME__: JSON.stringify(new Date().toISOString()) },
  build: {
    target: 'es2021',
    sourcemap: false,
    rollupOptions: {
      output: {
        manualChunks: {
          // Libraries rarely change, so phones keep these files between updates.
          react: ['react', 'react-dom', 'react-dom/client', 'react-router-dom'],
          cloud: ['@supabase/supabase-js'],
          ui: ['radix-ui', 'lucide-react', 'sonner'],
        },
      },
    },
  },
  test: {
    environment: 'node',
    include: ['src/**/*.test.ts', 'server/**/*.test.ts', 'supabase/tests/**/*.test.ts'],
  },
})
