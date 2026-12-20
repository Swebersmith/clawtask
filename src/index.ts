import { audit, body, builtinHosts, day, dict, editSettings, equal, int, isUrlAllowed, json, Problem, publicUrl, reserve, seal, secretIssue, secretStatus, sessionSignature, settings, str } from './core.ts';
import type { Env, Settings } from './core.ts';
import { chatRich, memoryRows, parseTaskDraft, storeMemory } from './chat.ts';
import type { ChatTurn } from './chat.ts';
import { listRemoteModels, model } from './model.ts';
import { cancelQueuedRuns, changeTask, confirm, history, proposeDeletion, prune, saveTask, tasks, tick } from './tasks.ts';
import { externalSearch, fetchHaobitSources } from './tools.ts';
import { deliverTelegramOrBoth, handleTelegramWebhook, regenerateTelegramBindCode, setupTelegram, telegramStatus, testTelegram, unbindTelegram } from './telegram.ts';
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

async function maybeApproveTaskHosts(env: Env, config: Settings, payload: Record<string, unknown>): Promise<Settings> {
  if (payload.approveHosts !== true) return config;
  const params = dict(payload.params);
  if (!Array.isArray(params.urls) || !params.urls.length) return config;
  const hosts = [...config.hosts];
  const added: string[] = [];
  for (const rawUrl of params.urls.slice(0, 3)) {
    const url = publicUrl(rawUrl);
    if (!isUrlAllowed(url, { ...config, hosts })) {
      if (hosts.length >= 30) throw new Problem('已达到 30 个批准域名上限，请先在设置中清理');
      hosts.push(url.hostname.toLowerCase());
      added.push(url.hostname.toLowerCase());
    }
  }
  if (!added.length) return config;
  const updated: Settings = { ...config, hosts };
  await env.DB.batch([
    env.DB.prepare("INSERT INTO settings VALUES('config',?) ON CONFLICT(key) DO UPDATE SET value=excluded.value").bind(JSON.stringify(updated)),
    audit(env.DB, 'settings.approve_host', added.join(','))
  ]);
  return updated;
}

async function readQuota(db: D1Database, config: Settings) {
  const today = day();
  const rows = (await db.prepare("SELECT kind,count FROM usage WHERE day=? AND kind NOT LIKE 'login:%'").bind(today).all<{ kind: string; count: number }>()).results;
  const resetAt = Date.parse(today + 'T00:00:00Z') + 86_400_000;
  return {
    day: today,
    usage: Object.fromEntries(rows.map(row => [row.kind, row.count])),
    limits: { ai: config.calls, run: config.runs, poll: config.polls },
    resetAt,
    updatedAt: Date.now()
  };
}

async function testWeChat(env: Env) {
  if (!await reserve(env.DB, 'wechat_test', 15)) throw new Problem('今日测试消息次数已用完', 429);
  return wechatCall(env, 'test', {});
}

async function pushWeChatMessages(env: Env, runId: string, messages: string[]) {
  const res = await wechatCall(env, 'push', { runId, messages });
  if (res.ok) return { ok: true, blocked: false, error: '' };
  const payload = await res.json<{ error?: string }>().catch(() => ({ error: '' }));
  return { ok: false, blocked: res.status === 409, error: str(payload.error, 220) || '微信推送失败' };
}

async function api(request: Request, env: Env, url: URL, ctx?: ExecutionContext) {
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
  if (path === '/api/telegram/webhook' && method === 'POST') {
    return handleTelegramWebhook(request, env, ctx);
  }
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
  if (path === '/api/telegram/status' && method === 'GET') return json(await telegramStatus(env, config));
  if (path === '/api/telegram/setup' && method === 'POST') {
    const data = await body(request).catch(() => ({} as Record<string, unknown>));
    return json(await setupTelegram(env, config, str(data.token, 200), url.origin));
  }
  if (path === '/api/telegram/bind-code' && method === 'POST') return json(await regenerateTelegramBindCode(env, config));
  if (path === '/api/telegram/test' && method === 'POST') return json(await testTelegram(env));
  if (path === '/api/telegram/unbind' && method === 'POST') return json(await unbindTelegram(env));
  if (path === '/api/usage' && method === 'GET') {
    return json(await readQuota(env.DB, config));
  }
  if (path === '/api/overview' && method === 'GET') {
    const [quota, wx, tg, upcoming, runs, modelStatus] = await Promise.all([
      readQuota(env.DB, config),
      wechatCall(env, 'status').then(res => res.json()),
      telegramStatus(env, config),
      tasks(env.DB), history(env.DB, undefined, 5),
      env.DB.prepare("SELECT value FROM settings WHERE key='model_health'").first<string>('value')
    ]);
    return json({ usage: quota.usage, limits: quota.limits, resetAt: quota.resetAt, updatedAt: quota.updatedAt, wx, tg, notifyChannel: config.notifyChannel, timezone: config.timezone,
      model: config.model, modelStatus: modelStatus ? JSON.parse(modelStatus) : null, upcoming, runs });
  }
  if (path === '/api/tasks' && method === 'GET') return json(await tasks(env.DB));
  if (path === '/api/tasks/parse' && method === 'POST') {
    const data = await body(request);
    return json(await parseTaskDraft(env, config, str(data.prompt, 2001)));
  }
  if (path === '/api/tasks' && method === 'POST') {
    const data = await body(request);
    const effective = await maybeApproveTaskHosts(env, config, data);
    return json(await saveTask(env.DB, effective, data), 201);
  }
  if (path === '/api/tasks/delete' && method === 'POST') {
    const data = await body(request);
    if (!Array.isArray(data.ids) || data.ids.some(id => typeof id !== 'string')) throw new Problem('任务 ID 无效');
    return json(await proposeDeletion(env.DB, 'web', data.ids));
  }
  if (path === '/api/tasks/confirm' && method === 'POST') return json({ deleted: await confirm(env.DB, 'web', str((await body(request)).code).toUpperCase()) });
  const match = /^\/api\/tasks\/([a-f\d-]{36})(?:\/(pause|resume|run))?$/.exec(path);
  if (match && method === 'PUT' && !match[2]) {
    const data = await body(request);
    const effective = await maybeApproveTaskHosts(env, config, data);
    return json(await saveTask(env.DB, effective, data, match[1]));
  }
  if (match && method === 'POST' && match[2]) return json(await changeTask(env.DB, match[1], match[2] as 'pause' | 'resume' | 'run'));
  if (path === '/api/haobit/sources' && method === 'GET') {
    return json({ sources: await fetchHaobitSources(url.searchParams.get('refresh') === '1') });
  }
  if (path === '/api/runs' && method === 'GET') return json(await history(env.DB, str(url.searchParams.get('task'), 50) || undefined, int(Number(url.searchParams.get('limit')), 1, 100, 35)));
  if (path === '/api/runs/cancel' && method === 'POST') {
    const data = await body(request).catch(() => ({} as Record<string, unknown>));
    const cancelled = await cancelQueuedRuns(env.DB, {
      taskId: str(data.taskId, 50) || undefined,
      keepTaskId: str(data.keepTaskId, 50) || undefined
    });
    return json({ ok: true, cancelled });
  }
  const redeliver = /^\/api\/runs\/([a-f\d:-]{36,60})\/redeliver$/.exec(path);
  if (redeliver && method === 'POST') {
    const [result] = await env.DB.batch([
      env.DB.prepare("UPDATE runs SET delivery='pending',delivery_error=NULL WHERE id=? AND delivery IN ('blocked','failed','unknown')").bind(redeliver[1]),
      audit(env.DB, 'wechat.retry', redeliver[1])
    ]);
    if (!result.meta.changes) throw new Problem('该记录当前无法重发', 409);
    return json({ ok: true });
  }
  if (path === '/api/chat' && method === 'POST') {
    const data = await body(request);
    const chatHistory: ChatTurn[] = Array.isArray(data.history)
      ? data.history.slice(-16).map(item => {
        const entry = dict(item);
        return { role: entry.role === 'assistant' ? 'assistant' as const : 'user' as const, text: str(entry.text, 600) };
      }).filter(item => item.text)
      : [];
    const result = await chatRich(env, config, 'web', str(data.message, 2001), {
      history: chatHistory,
      sendTest: async () => {
        if (config.notifyChannel === 'telegram') {
          await testTelegram(env);
          return;
        }
        if (config.notifyChannel === 'both') {
          const [tgRes, wxRes] = await Promise.allSettled([
            testTelegram(env),
            testWeChat(env).then(async r => {
              if (!r.ok) throw new Problem(str((await r.json<{ error?: string }>()).error) || '微信测试消息发送失败', r.status);
            })
          ]);
          if (tgRes.status === 'rejected' && wxRes.status === 'rejected') {
            const tgMsg = tgRes.reason instanceof Problem ? tgRes.reason.message : 'Telegram 失败';
            const wxMsg = wxRes.reason instanceof Problem ? wxRes.reason.message : '微信失败';
            throw new Problem(`Telegram：${tgMsg}；微信：${wxMsg}`, 502);
          }
          return;
        }
        const response = await testWeChat(env);
        if (!response.ok) throw new Problem(str((await response.json<{error?: string}>()).error) || '微信测试消息发送失败', response.status);
      }
    });
    return json({ ...result, quota: await readQuota(env.DB, config) });
  }
  if (path === '/api/settings' && method === 'GET') {
    const [keysResult, modelStatus] = await Promise.all([
      env.DB.prepare("SELECT key FROM settings WHERE key IN ('model_key','search_key')").all<{key:string}>(),
      env.DB.prepare("SELECT value FROM settings WHERE key='model_health'").first<string>('value')
    ]);
    const keys = keysResult.results.map(row => row.key);
    return json({
      ...config,
      modelKeySet: keys.includes('model_key'),
      searchKeySet: keys.includes('search_key'),
      builtinHosts: [...builtinHosts],
      modelStatus: modelStatus ? JSON.parse(modelStatus) : null
    });
  }
  if (path === '/api/settings' && method === 'PUT') {
    const data = await body(request);
    const updated = editSettings(data, config);
    const modelChanged = updated.provider !== config.provider || updated.model !== config.model ||
      updated.baseUrl !== config.baseUrl || data.modelKey === null || Boolean(str(data.modelKey, 4096));
    const statements = [
      env.DB.prepare("INSERT INTO settings VALUES('config',?) ON CONFLICT(key) DO UPDATE SET value=excluded.value").bind(JSON.stringify(updated)),
      ...(modelChanged ? [env.DB.prepare("DELETE FROM settings WHERE key='model_health'")] : []),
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
  if (path === '/api/model/models' && method === 'POST') {
    const data = await body(request);
    const baseUrl = str(data.baseUrl, 2000) || config.baseUrl;
    if (!baseUrl) throw new Problem('请先填写 API Base URL');
    const models = await listRemoteModels(env, baseUrl, str(data.modelKey, 4096) || undefined);
    return json({ models });
  }
  if (path === '/api/model/test' && method === 'POST') {
    const data = await body(request).catch(() => ({} as Record<string, unknown>));
    const hasDraft = Boolean(data.provider || data.model || data.baseUrl || data.modelKey);
    const testConfig = hasDraft
      ? editSettings({
        provider: data.provider ?? config.provider,
        model: data.model ?? config.model,
        baseUrl: data.baseUrl ?? config.baseUrl,
        maxTokens: 512,
        temperature: 0
      }, config)
      : { ...config, maxTokens: 512 };
    const apiKey = str(data.modelKey, 4096) || undefined;
    const started = Date.now();
    let status: { ok: boolean; time: number; durationMs: number; provider: string; model: string; draft: boolean; error?: string };
    try {
      const response = await model(env, testConfig, '返回 JSON 对象 {"ok":true}', '测试结构化输出', true, { apiKey, noFallback: true });
      if (!response || typeof response === 'string' || response.ok !== true) throw new Problem('模型未遵循结构化输出要求');
      status = { ok: true, time: Date.now(), durationMs: Date.now() - started, provider: testConfig.provider, model: testConfig.model, draft: hasDraft };
    } catch (error) {
      status = {
        ok: false,
        time: Date.now(),
        durationMs: Date.now() - started,
        provider: testConfig.provider,
        model: testConfig.model,
        draft: hasDraft,
        error: error instanceof Problem ? error.message : '连接测试失败'
      };
    }
    const matchesSaved = !apiKey && testConfig.provider === config.provider && testConfig.model === config.model && testConfig.baseUrl === config.baseUrl;
    if (!hasDraft || matchesSaved) {
      await env.DB.prepare("INSERT INTO settings VALUES('model_health',?) ON CONFLICT(key) DO UPDATE SET value=excluded.value").bind(JSON.stringify(status)).run();
    }
    return json({ ...status, quota: await readQuota(env.DB, config) }, status.ok ? 200 : 502);
  }
  if (path === '/api/search/test' && method === 'POST') {
    const data = await body(request).catch(() => ({} as Record<string, unknown>));
    const started = Date.now();
    const sources = await externalSearch(env, config, str(data.query, 80) || 'AI news', {
      searchUrl: str(data.searchUrl, 2000) || undefined,
      searchKey: str(data.searchKey, 4096) || undefined
    });
    return json({ ok: true, count: sources.length, durationMs: Date.now() - started, sampleTitle: sources[0]?.title || '' });
  }
  if (path === '/api/memory' && method === 'GET') return json(await memoryRows(env, 200));
  if (path === '/api/memory' && method === 'PUT') {
    const value = await body(request);
    if (!config.memory) throw new Problem('记忆已关闭');
    await storeMemory(env, str(value.key, 101), str(value.value, 4001));
    await audit(env.DB, 'memory.write', '').run();
    return json({ ok: true });
  }
  if (path === '/api/memory' && method === 'DELETE') {
    const value = await body(request);
    const key = str(value.key, 100);
    if (!key && value.confirm !== '清空记忆') throw new Problem('请确认清空记忆');
    await env.DB.batch([key ? env.DB.prepare('DELETE FROM memory WHERE key=?').bind(key) : env.DB.prepare('DELETE FROM memory'),
      audit(env.DB, key ? 'memory.delete' : 'memory.clear', '')]);
    return json({ ok: true });
  }
  throw new Problem('找不到接口', 404);
}

export default {
  async fetch(request: Request, env: Env, ctx: ExecutionContext) {
    const url = new URL(request.url);
    if (!url.pathname.startsWith('/api/')) return env.ASSETS.fetch(request);
    try { return await api(request, env, url, ctx); }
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
      if (!pending) return;
      if (config.notifyChannel === 'wechat') {
        if (!(await wechatCall(env, 'deliver')).ok) throw new Error('WeChat delivery worker failed');
      } else {
        await deliverTelegramOrBoth(env, config, (runId, messages) => pushWeChatMessages(env, runId, messages));
      }
    });
    const cleanup = event.scheduledTime % 86_400_000 === 0 ? prune(env.DB) : Promise.resolve();
    const results = await Promise.allSettled([poll, schedule, cleanup]);
    for (const result of results) if (result.status === 'rejected') throw result.reason;
  }
} satisfies ExportedHandler<Env>;
