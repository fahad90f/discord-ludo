import react from '@vitejs/plugin-react';
import { defineConfig, loadEnv } from 'vite';

export default defineConfig(({ mode }) => {
  // .env lives at the repo root so the client and the server share one file.
  const env = loadEnv(mode, process.cwd(), '');
  const server = `http://localhost:${process.env.PORT ?? env.PORT ?? 3001}`;

  return {
    root: 'client',
    envDir: '..',
    plugins: [react()],
    build: {
      outDir: '../dist/client',
      emptyOutDir: true,
    },
    server: {
      port: 5173,
      // Discord reaches the dev server through a tunnel with a random hostname.
      allowedHosts: true,
      // The client imports the rules engine from ../shared.
      fs: { allow: ['..'] },
      proxy: {
        '/api': { target: server, changeOrigin: true, ws: true },
      },
    },
  };
});
