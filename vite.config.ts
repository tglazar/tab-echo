import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite-plus';

const rootDir = fileURLToPath(new URL('.', import.meta.url));

export default defineConfig({
  base: './',
  plugins: [
    {
      name: 'inject-theme-init',
      transformIndexHtml(html: string) {
        return html.replace(
          '<meta name="color-scheme" content="light dark" />',
          '<meta name="color-scheme" content="light dark" />\n    <script src="./theme-init.js"></script>'
        );
      },
    },
  ],
  build: {
    outDir: 'dist',
    emptyOutDir: true,
    target: 'es2022',
    minify: true,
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
  test: {
    include: ['tests/**/*.test.ts'],
    environment: 'node',
  },
  fmt: {
    semi: true,
    singleQuote: true,
    tabWidth: 2,
    printWidth: 100,
    trailingComma: 'es5',
    ignorePatterns: [
      'dist/**',
      'design/**',
      'public/icons/**',
      'pnpm-lock.yaml',
      '*.zip',
      'CHANGELOG.md',
      '.release-please-manifest.json',
      'public/manifest.json',
    ],
  },
  lint: {
    ignorePatterns: ['dist/**', 'design/**', 'public/icons/**'],
    options: {
      typeAware: true,
      typeCheck: true,
    },
  },
});
