import { existsSync } from 'node:fs'
import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

const envFile = new URL('../../.env.local', import.meta.url)
if (existsSync(envFile)) process.loadEnvFile(envFile)

export default defineConfig({
  plugins: [react(), tailwindcss()],
  // Vite lets only one server work in each folder, and `pnpm dev` may be open while the tests run.
  cacheDir: process.env.PARLIX_E2E ? 'node_modules/.vite-e2e' : 'node_modules/.vite',
  server: {
    host: 'localhost',
    port: Number(process.env.PARLIX_WEB_PORT ?? 5173),
    strictPort: true,
    proxy: {
      '/api': {
        target: `http://127.0.0.1:${process.env.PARLIX_API_PORT ?? 8787}`,
        changeOrigin: true,
        // Says for whom it asks. Without it, everybody would come from this computer.
        xfwd: true,
      },
    },
  },
})
