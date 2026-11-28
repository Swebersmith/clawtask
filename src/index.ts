import { audit, body, day, equal, int, json, Problem, reserve, seal, secretIssue, secretStatus, sessionSignature, settings, str, editSettings } from './core.ts';
import type { Env } from './core.ts';
import { chat, memoryRows, storeMemory } from './chat.ts';
import { model } from './model.ts';
import { changeTask, confirm, history, proposeDeletion, prune, saveTask, tasks, tick } from './tasks.ts';
import { WeChat, wechatCall } from './wechat.ts';

export { WeChat };
const cookie = 'clawtask_session';
const sessionSeconds = 7 * 24 * 60 * 60;

async function authenticated(env: Env, request: Request) {
  const value = request.headers.get('Cookie')?.split(';').map(part => part.trim()).find(part => part.startsWith(cookie + '='))?.slice(cookie.length + 1);
  if (!value || value.length > 150) return false;
  const [exp, nonce, proof, remaining] = value.split('.');
  return !remaining && /^\d{10}$/.test(exp) && Number(exp) > Math.floor(Date.now() / 1000) &&
    /^[\w-]{36}$/.test(nonce ?? '') && !!proof && await equal(proof, await sessionSignature(env, exp + '.' + nonce));
}
function setCookie(request: Request, value: string, age: number) {
  return cookie + '=' + value + '; Path=/; HttpOnly; SameSite=Strict; Max-Age=' + age +
    (new URL(request.url).protocol === 'https:' ? '; Secure' : '');
}
async function signIn(env: Env, request: Request) {
  const login = await body(request, 4096);
  const password = typeof login.password === 'string' ? login.password : '';
  const window = Math.floor(Date.now() / 60_000);
  if (!await reserve(env.DB, 'login:' + window, 10)) throw new Problem('登录尝试过多，请一分钟后重试', 429);
  if (!await equal(password, env.ADMIN_PASSWORD!)) throw new Problem('密码错误', 401);
  const value = (Math.floor(Date.now() / 1000) + sessionSeconds) + '.' + crypto.randomUUID();
  const response = json({ ok: true });
  response.headers.set('Set-Cookie', setCookie(request, value + '.' + await sessionSignature(env, value), sessionSeconds));
  return response;
}

async function testWeChat(env: Env) {
  if (!await reserve(env.DB, 'wechat_test', 15)) throw new Problem('今日测试消息次数已用完', 429);
  return wechatCall(env, 'test', {});
}

async function api(request: Request, env: Env, url: URL) {
  const path = url.pathname;
  const method = request.method;
  if (path === '/api/health' && method === 'GET') {
    const setup = secretStatus(env);
    if (!setup.passwordConfigured || !setup.dataKeyConfigured) return json({ service: 'clawtask', ready: false, setup }, 503);
    const database = !!(await env.DB.prepare("SELECT name FROM sqlite_master WHERE name='tasks'").first());
    return json({ service: 'clawtask', ready: database }, database ? 200 : 503);
  }
  const issue = secretIssue(env);
  if (issue) throw new Problem(issue, 503);
  if (method !== 'GET' && request.headers.get('Origin') !== url.origin) throw new Problem('请求来源无效', 403);
  if (path === '/api/login' && method === 'POST') return signIn(env, request);
  if (!await authenticated(env, request)) throw new Problem('请登录管理后台', 401);

  if (path === '/api/logout' && method === 'POST') {
    const response = json({ ok: true });
    response.headers.set('Set-Cookie', setCookie(request, '', 0));
    return response;
  }
  if (path === '/api/wechat/status' && method === 'GET') return wechatCall(env, 'status');
  if (path === '/api/wechat/test' && method === 'POST') return testWeChat(env);
  if (method === 'POST' && ['/api/wechat/qr/start','/api/wechat/qr/status','/api/wechat/unbind'].includes(path)) {
    return wechatCall(env, path.slice('/api/wechat/'.length), await body(request));
  }
  const config = await settings(env.DB);
  if (path === '/api/overview' && method === 'GET') {
    const [usage, wx, upcoming, runs, modelStatus] = await Promise.all([
      env.DB.prepare("SELECT kind,count FROM usage WHERE day=? AND kind NOT LIKE 'login:%'").bind(day()).all<{kind:string;count:number}>(),
      wechatCall(env, 'status').then(res => res.json()),
      tasks(env.DB), history(env.DB, undefined, 5),
      env.DB.prepare("SELECT value FROM settings WHERE key='model_health'").first<string>('value')
    ]);
    return json({ usage: Object.fromEntries(usage.results.map(row => [row.kind, row.count])), wx, timezone: config.timezone,
      model: config.model, modelStatus: modelStatus ? JSON.parse(modelStatus) : null, upcoming, runs,
      limits: { ai: config.calls, run: config.runs, poll: config.polls } });
  }
  if (path === '/api/tasks' && method === 'GET') return json(await tasks(env.DB));
  if (path === '/api/tasks' && method === 'POST') return json(await saveTask(env.DB, config, await body(request)), 201);
  if (path === '/api/tasks/delete' && method === 'POST') {
    const data = await body(request);
    if (!Array.isArray(data.ids) || data.ids.some(id => typeof id !== 'string')) throw new Problem('任务 ID 无效');
    return json(await proposeDeletion(env.DB, 'web', data.ids));
  }
  if (path === '/api/tasks/confirm' && method === 'POST') return json({ deleted: await confirm(env.DB, 'web', str((await body(request)).code).toUpperCase()) });
  const match = /^\/api\/tasks\/([a-f\d-]{36})(?:\/(pause|resume|run))?$/.exec(path);
  if (match && method === 'PUT' && !match[2]) return json(await saveTask(env.DB, config, await body(request), match[1]));
  if (match && method === 'POST' && match[2]) return json(await changeTask(env.DB, match[1], match[2] as 'pause' | 'resume' | 'run'));
  if (path === '/api/runs' && method === 'GET') return json(await history(env.DB, str(url.searchParams.get('task'), 50) || undefined, int(Number(url.searchParams.get('limit')), 1, 100, 35)));
  const redeliver = /^\/api\/runs\/([a-f\d:-]{36,60})\/redeliver$/.exec(path);
  if (redeliver && method === 'POST') {
    const [result] = await env.DB.batch([
      env.DB.prepare("UPDATE runs SET delivery='pending',delivery_error=NULL WHERE id=? AND delivery IN ('blocked','failed','unknown')").bind(redeliver[1]),
      audit(env.DB, 'wechat.retry', redeliver[1])
    ]);
    if (!result.meta.changes) throw new Problem('该记录当前无法重发', 409);
    return json({ ok: true });
  }
  if (path === '/api/chat' && method === 'POST') return json({ reply: await chat(env, config, 'web', str((await body(request)).message, 2001), async () => {
    const response = await testWeChat(env);
    if (!response.ok) throw new Problem(str((await response.json<{error?: string}>()).error) || '微信测试消息发送失败', response.status);
  }) });
  if (path === '/api/settings' && method === 'GET') {
    const keys = (await env.DB.prepare("SELECT key FROM settings WHERE key IN ('model_key','search_key')").all<{key:string}>()).results.map(row => row.key);
    return json({ ...config, modelKeySet: keys.includes('model_key'), searchKeySet: keys.includes('search_key') });
  }
  if (path === '/api/settings' && method === 'PUT') {
    const data = await body(request);
    const updated = editSettings(data, config);
    const statements = [
      env.DB.prepare("INSERT INTO settings VALUES('config',?) ON CONFLICT(key) DO UPDATE SET value=excluded.value").bind(JSON.stringify(updated)),
      env.DB.prepare("DELETE FROM settings WHERE key='model_health'"),
      audit(env.DB, 'settings.update', '')
    ];
    for (const [key, field] of [['model_key','modelKey'], ['search_key','searchKey']]) {
      if (data[field] === null) statements.push(env.DB.prepare('DELETE FROM settings WHERE key=?').bind(key));
      else if (str(data[field], 4096)) {
        const value = await seal(env, key, str(data[field], 4096));
        statements.push(env.DB.prepare('INSERT INTO settings VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value').bind(key, value));
      }
    }
    await env.DB.batch(statements);
    return json({ ok: true });
  }
  if (path === '/api/model/test' && method === 'POST') {
    let status;
    try {
      const response = await model(env, { ...config, maxTokens: 128 }, '返回 JSON 对象 {"ok":true}', '测试结构化输出', true);
      if (!response || typeof response === 'string' || response.ok !== true) throw new Problem('模型未遵循结构化输出要求');
      status = { ok: true, time: Date.now() };
    } catch (error) { status = { ok: false, time: Date.now(), error: error instanceof Problem ? error.message : '连接测试失败' }; }
    await env.DB.prepare("INSERT INTO settings VALUES('model_health',?) ON CONFLICT(key) DO UPDATE SET value=excluded.value").bind(JSON.stringify(status)).run();
    return json(status, status.ok ? 200 : 502);
  }
  if (path === '/api/memory' && method === 'GET') return json(await memoryRows(env, 100));
  if (path === '/api/memory' && method === 'PUT') {
    const value = await body(request);
    if (!config.memory) throw new Problem('记忆已关闭');
    await storeMemory(env, str(value.key, 71), str(value.value, 1201));
    await audit(env.DB, 'memory.write', '').run();
    return json({ ok: true });
  }
  if (path === '/api/memory' && method === 'DELETE') {
    const value = await body(request);
    const key = str(value.key, 70);
    if (!key && value.confirm !== '清空记忆') throw new Problem('请确认清空记忆');
    await env.DB.batch([key ? env.DB.prepare('DELETE FROM memory WHERE key=?').bind(key) : env.DB.prepare('DELETE FROM memory'),
      audit(env.DB, key ? 'memory.delete' : 'memory.clear', '')]);
    return json({ ok: true });
  }
  throw new Problem('找不到接口', 404);
}

export default {
  async fetch(request: Request, env: Env) {
    const url = new URL(request.url);
    if (!url.pathname.startsWith('/api/')) return env.ASSETS.fetch(request);
    try { return await api(request, env, url); }
    catch (error) {
      if (!(error instanceof Problem)) console.error('API error', request.method, url.pathname);
      return json({ error: error instanceof Problem ? error.message : '服务暂不可用，请检查 Cloudflare 日志与 D1 迁移' }, error instanceof Problem ? error.status : 500);
    }
  },
  async scheduled(event: ScheduledController, env: Env) {
    if (secretIssue(env)) return;
    const config = await settings(env.DB);
    const poll = config.poll ? wechatCall(env, 'poll').then(response => {
      if (!response.ok) throw new Error('WeChat poll failed');
    }) : Promise.resolve();
    const schedule = tick(env, config).then(async () => {
      const pending = await env.DB.prepare("SELECT 1 FROM runs WHERE delivery IN ('pending','sending') LIMIT 1").first();
      if (pending && !(await wechatCall(env, 'deliver')).ok) throw new Error('WeChat delivery worker failed');
    });
    const cleanup = event.scheduledTime % 86_400_000 === 0 ? prune(env.DB) : Promise.resolve();
    const results = await Promise.allSettled([poll, schedule, cleanup]);
    for (const result of results) if (result.status === 'rejected') throw result.reason;
  }
} satisfies ExportedHandler<Env>;
