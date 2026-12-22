import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import path from 'path';
import {defineConfig} from 'vite';
import {VitePWA} from 'vite-plugin-pwa';

export default defineConfig(() => {
  return {
    base: process.env.VITE_BASE_PATH || '/',
    plugins: [
      react(),
      tailwindcss(),
      VitePWA({
        registerType: 'autoUpdate',
        injectRegister: false,
        includeAssets: ['icon.svg', 'icon-maskable.svg', 'apple-touch-icon.png', 'kop-surat-nmsa-full.png'],
        manifest: {
          name: 'Portal Pembayaran HO - PT. Nusantara Mineral Sukses Abadi',
          short_name: 'Portal NMSA',
          description:
            'Aplikasi Satu-Pintu Input Formulir Pengajuan HO, Bukti Pengeluaran Kas/Bank, SPPD, Internal Memo Direksi, dan Absensi Harian NMSA.',
          theme_color: '#1c1917',
          background_color: '#faf8f5',
          display: 'standalone',
          orientation: 'any',
          scope: '/',
          start_url: '/',
          id: '/?source=pwa',
          categories: ['business', 'finance', 'productivity'],
          icons: [
            {
              src: '/pwa-192x192.png',
              sizes: '192x192',
              type: 'image/png',
              purpose: 'any',
            },
            {
              src: '/pwa-512x512.png',
              sizes: '512x512',
              type: 'image/png',
              purpose: 'any',
            },
            {
              src: '/pwa-maskable-512x512.png',
              sizes: '512x512',
              type: 'image/png',
              purpose: 'maskable',
            },
          ],
        },
        workbox: {
          globPatterns: ['**/*.{js,css,html,ico,png,svg,woff2}'],
          maximumFileSizeToCacheInBytes: 8 * 1024 * 1024,
          navigateFallbackDenylist: [/^\/api/, /^\/__/],
          runtimeCaching: [
            {
              urlPattern: /^https:\/\/fonts\.(?:googleapis|gstatic)\.com\/.*/i,
              handler: 'CacheFirst',
              options: {
                cacheName: 'google-fonts-cache',
                expiration: {
                  maxEntries: 10,
                  maxAgeSeconds: 60 * 60 * 24 * 365,
                },
                cacheableResponse: {
                  statuses: [0, 200],
                },
              },
            },
            {
              urlPattern: ({url}) => url.pathname.startsWith('/api/'),
              handler: 'NetworkOnly',
            },
          ],
        },
        devOptions: {
          enabled: false,
        },
      }),
    ],
    resolve: {
      alias: {
        '@': path.resolve(__dirname, '.'),
      },
    },
    server: {
      host: '0.0.0.0',
      port: 3000,
      allowedHosts: true as const,
      hmr: false,
      ws: false as const,
      watch: {
        ignored: [
          '**/auth_info_baileys/**',
          '**/data-store.json',
          '**/holidays-cache.json',
          '**/wa_session_backup.json',
          '**/tmp/**',
        ],
      },
    },
    build: {
      chunkSizeWarningLimit: 3000,
    },
  };
});
