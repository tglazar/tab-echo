import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig, type Plugin } from 'vite';

const rootDir = fileURLToPath(new URL('.', import.meta.url));

function injectThemeInitPlugin(): Plugin {
  return {
    name: 'inject-theme-init',
    transformIndexHtml(html) {
      return html.replace(
        '<meta name="color-scheme" content="light dark" />',
        '<meta name="color-scheme" content="light dark" />\n    <script src="./theme-init.js"></script>'
      );
    },
  };
}

export default defineConfig({
  base: './',
  plugins: [injectThemeInitPlugin()],
  build: {
    outDir: 'dist',
    emptyOutDir: true,
    target: 'es2022',
    minify: 'esbuild',
    modulePreload: false,
    rollupOptions: {
      input: {
        popup: resolve(rootDir, 'popup.html'),
        sidepanel: resolve(rootDir, 'sidepanel.html'),
        options: resolve(rootDir, 'options.html'),
        'background/service-worker': resolve(rootDir, 'src/background/service-worker.ts'),
      },
      output: {
        entryFileNames: (chunkInfo) => {
          if (chunkInfo.name === 'background/service-worker') {
            return 'background/service-worker.js';
          }
          return 'assets/[name]-[hash].js';
        },
        chunkFileNames: 'assets/[name]-[hash].js',
        assetFileNames: 'assets/[name]-[hash][extname]',
      },
    },
  },
});
