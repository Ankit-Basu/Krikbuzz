import path from 'node:path'
import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'
import { VitePWA } from 'vite-plugin-pwa'

export default defineConfig({
  plugins: [
    react(),
    tailwindcss(),
    VitePWA({
      registerType: 'autoUpdate',
      injectRegister: false, // registered in main.tsx
      includeAssets: ['favicon.svg', 'apple-touch-icon.png'],
      manifest: {
        name: 'Krikbuzz Live',
        short_name: 'Krikbuzz',
        description: 'Live cricket match centre: ball-by-ball in under a second, AI commentary, predictions, fan chat and Ask the match.',
        theme_color: '#0f1420',
        background_color: '#0f1420',
        display: 'standalone',
        orientation: 'portrait',
        start_url: '/match/demo',
        scope: '/',
        categories: ['sports', 'entertainment'],
        icons: [
          { src: '/pwa-192.png', sizes: '192x192', type: 'image/png' },
          { src: '/pwa-512.png', sizes: '512x512', type: 'image/png' },
          { src: '/pwa-maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
        ],
      },
      workbox: {
        // app shell offline; API snapshots network-first so the last scorecard survives a dead network
        globPatterns: ['**/*.{js,css,html,svg,png,woff2}'],
        // pages are handled in push-sw.js (network first), so Workbox must not answer them from its cache
        navigateFallback: null,
        directoryIndex: '',
        importScripts: ['/push-sw.js'],
        runtimeCaching: [
          {
            // the stadium pictures are too big to download up front; once seen they work offline too
            urlPattern: ({ url, sameOrigin }) => sameOrigin && url.pathname.endsWith('.webp'),
            handler: 'CacheFirst',
            options: { cacheName: 'kb-pictures', expiration: { maxEntries: 16, maxAgeSeconds: 60 * 60 * 24 * 60 } },
          },
          {
            urlPattern: ({ url }) => url.pathname.startsWith('/api/matches') && !url.pathname.endsWith('/ask'),
            handler: 'NetworkFirst',
            method: 'GET',
            options: { cacheName: 'kb-api', networkTimeoutSeconds: 4, expiration: { maxEntries: 40, maxAgeSeconds: 60 * 60 * 24 } },
          },
        ],
      },
    }),
  ],
  resolve: {
    alias: {
      '@': path.resolve(__dirname, './src'),
      '@shared': path.resolve(__dirname, '../shared'),
    },
  },
  build: {
    target: 'es2022',
    chunkSizeWarningLimit: 900,
    rolldownOptions: {
      output: {
        // React has to be claimed first: otherwise it lands inside the gsap chunk (because @gsap/react imports it)
        // and every page downloads GSAP just to get React.
        codeSplitting: {
          groups: [
            { name: 'react', test: /node_modules[\\/](react|react-dom|react-router|scheduler)[\\/]/, priority: 30 },
            { name: 'motion', test: /node_modules[\\/](motion|motion-dom|motion-utils|framer-motion)[\\/]/, priority: 20 },
            { name: 'gsap', test: /node_modules[\\/](gsap|@gsap)[\\/]/, priority: 10 },
          ],
        },
      },
    },
  },
  server: {
    port: 5173,
    proxy: {
      '/api': 'http://localhost:8787',
      '/ws': { target: 'ws://localhost:8787', ws: true },
    },
  },
})
