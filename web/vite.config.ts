import { defineConfig, loadEnv } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, '.', 'VITE_');
  const apiProxyTarget = env.VITE_PROXY_TARGET || 'http://localhost:3000';

  const proxy = {
    '/api': {
      target: apiProxyTarget,
      changeOrigin: false,
      rewrite: (path: string) => path.replace(/^\/api/, ''),
    },
    '/socket.io': {
      target: apiProxyTarget,
      ws: true,
      changeOrigin: false,
    },
  };

  return {
    plugins: [react()],
    server: {
      port: 5173,
      proxy,
    },
    preview: {
      port: 5173,
      proxy,
    },
  };
});
