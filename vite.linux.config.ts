import path from 'node:path';
import { defineConfig } from 'vite';

// Linux & KylinOS V10 SP1 frontend bundle: aliases `three` to `three@0.162.0` (`three-webgl1`)
// so modern Linux uses WebGL 2 while WebKitGTK 2.28-2.38 (Kylin V10 SP1) and legacy OpenGL
// drivers seamlessly fall back to WebGL 1.0 (`WebGL1Renderer`) instead of forcing 2D mode.
export default defineConfig({
  clearScreen: false,
  assetsInclude: ['**/*.glb'],
  resolve: {
    alias: {
      three: 'three-webgl1',
    },
  },
  build: {
    target: ['safari13', 'chrome90'],
    assetsInlineLimit: 0,
    rollupOptions: {
      input: {
        main: path.resolve(__dirname, 'index.html'),
        menu: path.resolve(__dirname, 'menu.html'),
        obs: path.resolve(__dirname, 'obs.html'),
      },
    },
  },
  server: {
    port: 1420,
    strictPort: true,
    watch: {
      ignored: ['**/src-tauri/**'],
    },
  },
});
