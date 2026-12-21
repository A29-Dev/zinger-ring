import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],
  server: {
    port: 5174,
    // In dev, the phone page talks to the local game server through this proxy.
    proxy: { '/socket.io': { target: 'http://localhost:3001', ws: true } },
  },
});
