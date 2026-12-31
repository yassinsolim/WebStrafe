import { defineConfig } from 'vitest/config';

// ports are overridable so several checkouts can run dev servers side by side
const serverPort = Number(process.env.WEBSTRAFE_SERVER_PORT ?? 8787);
const vitePort = process.env.WEBSTRAFE_VITE_PORT ? Number(process.env.WEBSTRAFE_VITE_PORT) : undefined;

export default defineConfig({
  server: {
    port: vitePort,
    strictPort: vitePort !== undefined,
    proxy: {
      '/api': {
        target: `http://127.0.0.1:${serverPort}`,
        changeOrigin: true,
      },
      '/ws': {
        target: `ws://127.0.0.1:${serverPort}`,
        ws: true,
      },
    },
  },
  build: {
    rollupOptions: {
      output: {
        // three rarely changes, so returning players keep it across our releases
        manualChunks: (id) => (/[\\/]node_modules[\\/]three(-mesh-bvh)?[\\/]/.test(id) ? 'three' : undefined),
      },
    },
  },
  test: {
    environment: 'node',
    include: ['src/**/*.test.ts', 'server/**/*.test.ts', 'tools/**/*.test.ts'],
    coverage: {
      reporter: ['text', 'html'],
    },
  },
});
