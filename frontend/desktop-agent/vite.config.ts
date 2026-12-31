import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

// https://vite.dev/config/
export default defineConfig({
  base: './',
  plugins: [react()],
  // The Work view imports the shared auction screens from the admin dashboard; both must use this app's React.
  resolve: { dedupe: ['react', 'react-dom'] },
  server: {
    fs: {
      allow: ['.', '../admin-dashboard/src/features/auction-houses', '../admin-dashboard/public/fonts'],
    },
  },
  build: {
    outDir: 'dist-khaliduo',
  },
})
