import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

export default defineConfig({
  plugins: [react(), tailwindcss()],
  server: {
    host: true, // reachable from phone on the same Wi-Fi
    allowedHosts: true, // allow HTTPS tunnel hostnames (cloudflared / ngrok)
    proxy: {
      '/api': 'http://localhost:8000',
      '/demo-bank': 'http://localhost:8000',
    },
  },
})
