import { defineConfig } from 'vite';
import { cloudflare } from '@cloudflare/vite-plugin';

export default defineConfig({
  plugins: [cloudflare({ remoteBindings: process.env.CLAWTASK_REMOTE_AI === '1' })],
  publicDir: 'public'
});
