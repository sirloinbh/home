// Managed file. Edit it in sirloinbh/project-standards templates/app/frontend/
import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';
// Ports come from the central registry (slot 15). Browser tests run the API on 3215 so a local dev server can keep 3115.
const api = process.env['API_PROXY_TARGET'] ?? 'http://127.0.0.1:3115';
export default defineConfig({
  plugins: [react(), tailwindcss()],
  server: { port: 5215, strictPort: true, proxy: { '/api': api } },
});
