import { bindings, defineConfig, exports as workerExports, triggers } from 'cf/config';

const name = process.env.CLAWTASK_WORKER || 'clawtask';
const domain = process.env.CLAWTASK_DOMAIN;

export default defineConfig({
  worker: {
    name,
    compatibilityDate: '2026-11-17',
    entrypoint: './src/index.ts',
    workersDev: true,
    previewUrls: false,
    domains: domain ? [domain] : undefined,
    assets: { runWorkerFirst: ['/api/*'] },
    env: {
      ASSETS: bindings.assets(),
      DB: bindings.d1({ name: process.env.CLAWTASK_DATABASE || 'clawtask-db', id: process.env.CLAWTASK_DATABASE_ID }),
      AI: bindings.ai({ dev: { remote: process.env.CLAWTASK_REMOTE_AI === '1' } }),
      WECHAT: bindings.durableObject({ worker: name, exportName: 'WeChat' }),
      ADMIN_PASSWORD: bindings.secret(),
      DATA_KEY: bindings.secret()
    },
    exports: { WeChat: workerExports.durableObject({ storage: 'sqlite' }) },
    triggers: [triggers.scheduled({ schedule: '* * * * *' })],
    observability: { enabled: true }
  }
});
