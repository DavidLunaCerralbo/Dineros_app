import react from '@vitejs/plugin-react'
import { defineConfig } from 'vitest/config'

// Las fechas locales y las UTC solo se distinguen al oeste de UTC; solo cuando corre vitest, no en vite dev ni build
if (process.env.VITEST) process.env.TZ = 'America/New_York'

export default defineConfig({
  plugins: [react()],
  server: {
    // La API de Django corre en el 8000
    proxy: { '/api': 'http://127.0.0.1:8000' },
  },
  test: { environment: 'jsdom', setupFiles: ['./src/test/setup.ts'] },
})
