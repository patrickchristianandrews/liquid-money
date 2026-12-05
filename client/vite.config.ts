import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const serverDir = path.resolve(__dirname, '../server');
const localDir = path.resolve(__dirname, 'src/local');

export default defineConfig(({ mode }) => {
  const isStatic = mode === 'static';

  return {
    base: isStatic ? './' : '/',
    define: isStatic
      ? {
          'import.meta.env.VITE_STATIC_PWA': JSON.stringify('true'),
        }
      : {},
    resolve: isStatic
      ? {
          alias: [
            // Redirect shared server DB/tax/crypto modules to 100% browser-local WebCrypto + sql.js shims
            { find: /^node:crypto$/, replacement: path.join(localDir, 'browserCryptoShim.ts') },
            { find: /^\.\.?\/db\/database(\.js)?$/, replacement: path.join(localDir, 'browserVault.ts') },
            { find: /^\.\/database(\.js)?$/, replacement: path.join(localDir, 'browserVault.ts') },
            { find: /^\.\.?\/db\/taxLoader(\.js)?$/, replacement: path.join(localDir, 'browserTaxLoader.ts') },
            { find: path.join(serverDir, 'db/database.js'), replacement: path.join(localDir, 'browserVault.ts') },
            { find: path.join(serverDir, 'db/taxLoader.js'), replacement: path.join(localDir, 'browserTaxLoader.ts') },
          ],
        }
      : {
          alias: [
            // In server-backed builds, stub out the browser SQLite router so bundle stays tiny
            { find: /^\.\/local\/localRouter(\.ts)?$/, replacement: path.join(localDir, 'noopRouter.ts') },
          ],
        },
    plugins: [react()],
    build: isStatic
      ? {
          outDir: path.resolve(__dirname, '../dist-static'),
          emptyOutDir: true,
        }
      : undefined,
    server: {
      host: '127.0.0.1',
      port: 5173,
      proxy: {
        '/api': {
          target: 'http://127.0.0.1:4173',
          changeOrigin: true,
        },
      },
    },
  };
});
