import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwind from '@tailwindcss/vite';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.dirname(fileURLToPath(import.meta.url));
// Builder assets use root-relative metadata URLs. Prefix them only in the hosted
// client build, keeping the pinned builder source and its original assets intact.
function previewAssetBase() {
  let base = '/';
  return {
    name: 'preview-asset-base',
    enforce: 'pre',
    configResolved(config) { base = config.base; },
    transform(code, id) {
      if (base === '/' || !id.split('?')[0].endsWith('.asset.json')) return null;
      const asset = JSON.parse(code);
      if (typeof asset.url !== 'string' || !asset.url.startsWith('/__l5e/')) return null;
      return { code: JSON.stringify({ ...asset, url: base + asset.url.slice(1) }), map: null };
    },
  };
}
export default defineConfig({
  root,
  plugins: [previewAssetBase(), react(), tailwind()],
  resolve: { alias: { '@': path.join(root, 'src') }, dedupe: ['react', 'react-dom'] },
  server: { host: '127.0.0.1', port: 5192, strictPort: true },
  build: { outDir: 'dist' },
});
