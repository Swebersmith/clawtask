import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { definition, describeSchedule, editSettings, engineeringFeed, newsFeed, nextRun, normalizeHost, publicUrl, remote, reserve, seal, secretIssue, secretStatus, settings, shouldSendKeepalive, societyFeed, unseal } from '../src/core.ts';
import type { Env } from '../src/core.ts';
import { changeTask, confirm, history, proposeDeletion, runMessages, saveTask, tasks, tick } from '../src/tasks.ts';
import { chat, chatRich, memoryRows, parseTaskDraft, RECENT_DIALOG_KEY, storeMemory } from '../src/chat.ts';
import { filterAndRankModels, listRemoteModels, model, modelWithSearch, nativeSearchKind } from '../src/model.ts';
import { execute, externalSearch, feed, sanitizeNewsText } from '../src/tools.ts';
import { deliverTelegramOrBoth, handleTelegramWebhook, loadTelegram, setupTelegram, splitTelegramText, telegramStatus, testTelegram, unbindTelegram } from '../src/telegram.ts';

function environment() {
  const sql = new DatabaseSync(':memory:');
  for (const file of readdirSync('migrations').filter(name => name.endsWith('.sql')).sort()) sql.exec(readFileSync('migrations/' + file, 'utf8'));
  const db = {
    prepare(query: string, values: any[] = []) {
      const prep = sql.prepare(query);
      return {
        bind: (...args: any[]) => db.prepare(query, args),
        first: async (name?: string) => {
          const row = prep.get(...values);
          return name ? row?.[name] ?? null : row ?? null;
        },
        all: async () => ({ results: prep.all(...values) }),
        run: async () => ({ meta: { changes: Number(prep.run(...values).changes) } })
      };
    },
    async batch(list: ReturnType<typeof db.prepare>[]) {
      sql.exec('BEGIN');
      try {
        const results = [];
        for (const statement of list) results.push(await statement.run());
        sql.exec('COMMIT'); return results;
      } catch (error) { sql.exec('ROLLBACK'); throw error; }
    }
  };
  return { env: { DB: db, DATA_KEY: '2b'.repeat(32) } as unknown as Env, sql };
}
const reminder = (title = '整理资料') => ({ title, type:'reminder', schedule:{type:'interval',minutes:30}, params:{text:title} });

test('test-message chat bypasses AI and propagates the real delivery outcome', async () => {
  const { env } = environment(), cfg = await settings(env.DB);
  let calls = 0;
  const send = async () => { calls++; };
  assert.match(await chat(env, cfg, 'web', '你先发给我一个测试消息我看看。', send), /已接受/);
  assert.match(await chat(env, cfg, 'wx:owner', '给我发一条测试消息', send), /测试消息/);
  assert.equal(calls, 1);
  await assert.rejects(chat(env, cfg, 'web', '发送微信测试消息', async () => { throw Error('请先绑定微信'); }), /请先绑定微信/);
});

test('changing recurrence and adding a digest preserves the reminder hour and content', async () => {
  const { env } = environment(), cfg = await settings(env.DB);
  const task = await saveTask(env.DB, cfg, {...reminder(),schedule:{type:'once',at:'2030-01-01T22:00:00+08:00'}});
  env.AI = {run:async () => ({response:{action:'update',id:task.id,task:{type:'summary',schedule:{type:'cron',expression:'0 8 * * *'}}}})} as unknown as Ai;
  await chat(env, cfg, 'web', '改成每天，还是同一个任务，同时总结当天的社会、AI 和机械领域热点。');
  const [saved] = await tasks(env.DB);
  assert.equal(saved.id, task.id);
  assert.equal(saved.definition.schedule.expression,'0 22 * * *');
  assert.equal(saved.definition.params.reminder,'整理资料');
  assert.match(saved.definition.params.query,/社会、AI 和机械/);
  assert.deepEqual(runMessages({...saved,definition:JSON.stringify(saved.definition),result:'今日摘要',error:null}), ['整理资料','整理资料\n今日摘要']);
  const date = saved.next_at;
  await chat(env, cfg, 'web', '增加一条社会资讯。');
  assert.equal((await tasks(env.DB))[0].next_at,date);
});

test('a model-created digest patch reuses the explicitly referred reminder', async () => {
  const { env } = environment(), cfg = await settings(env.DB);
  const task = await saveTask(env.DB, cfg, {...reminder('资料提醒'),schedule:{type:'cron',expression:'0 22 * * *'}});
  env.AI = {run:async () => ({response:{action:'create',task:{title:'资料与社会摘要',type:'summary',schedule:{type:'cron',expression:'0 8 * * *'}}}})} as unknown as Ai;
  await chat(env,cfg,'web','在提醒我整理资料的同时总结当天社会热点。');
  const rows = await tasks(env.DB);
  assert.equal(rows.length,1);
  assert.equal(rows[0].id,task.id);
  assert.equal(rows[0].definition.schedule.expression,'0 22 * * *');
  assert.equal(rows[0].definition.params.reminder,'资料提醒');
});

test('a cross-topic digest uses all three built-in feeds and keeps a separate reminder', async () => {
  const { env } = environment(), cfg = await settings(env.DB);
  env.AI = {run:async () => ({response:'摘要'})} as unknown as Ai;
  const task = definition({...reminder(),type:'summary',params:{query:'社会、AI 和机械热点',reminder:'提醒文本'}},cfg);
  const seen: string[] = [];
  const original = globalThis.fetch;
  globalThis.fetch = async input => {
    const url = new URL(String(input));
    seen.push(url.href);
    return new Response('<rss><item><title>'+url.hostname+'</title><link>'+url.origin+'/article</link></item></rss>');
  };
  try {
    const result = await execute(env,cfg,task,null);
    assert.deepEqual(seen.sort(),[societyFeed,newsFeed,engineeringFeed].sort());
    const messages = runMessages({title:task.title,definition:JSON.stringify(task),result:result.text,error:null});
    assert.equal(messages.length,2);
    assert.equal(messages[0],'提醒文本');
    assert.match(messages[1],/feeds\.bbci\.co\.uk/);
    assert.match(messages[1],/spectrum\.ieee\.org/);
  } finally { globalThis.fetch = original; }
});

test('admin secret requires a non-empty password of any length and a valid data key', () => {
  const { env } = environment();
  assert.deepEqual(secretStatus({ ...env, DATA_KEY: undefined }), { passwordConfigured: false, dataKeyConfigured: false });
  assert.deepEqual(secretStatus({ ...env, ADMIN_PASSWORD: 'example8', DATA_KEY: 'invalid' }), { passwordConfigured: true, dataKeyConfigured: false });
  assert.equal(secretIssue({ ...env, ADMIN_PASSWORD: 'example8' }), null);
  assert.equal(secretIssue({ ...env, ADMIN_PASSWORD: 'x' }), null);
  assert.match(secretIssue({ ...env, ADMIN_PASSWORD: '' })!, /ADMIN_PASSWORD/);
  assert.match(secretIssue({ ...env, ADMIN_PASSWORD: 'example8', DATA_KEY: 'invalid' })!, /DATA_KEY/);
});

test('5-field schedule respects Asia/Shanghai and DST; rejects non-determinism', async () => {
  const { env } = environment(), cfg = await settings(env.DB);
  const parsed = definition({ ...reminder(), schedule:{type:'cron',expression:'0 8 * * *'} }, cfg);
  assert.equal(new Date(nextRun(parsed.schedule, Date.parse('2026-11-27T23:59:00Z'))!).toISOString(), '2026-11-28T00:00:00.000Z');
  const summer = { ...parsed.schedule, timezone:'America/New_York' };
  assert.equal(new Date(nextRun(summer, Date.parse('2026-06-01T00:00:00Z'))!).toISOString(), '2026-06-01T12:00:00.000Z');
  assert.throws(() => definition({ ...reminder(), schedule:{type:'cron',expression:'H 8 * * *'} }, cfg));
  assert.throws(() => definition({ ...reminder(), schedule:{type:'once',at:'2026-12-01T08:00:00'} }, cfg));
});
test('manual queue, cron deduplication, delivery and quota', async () => {
  const { env, sql } = environment(), cfg = await settings(env.DB);
  const row = await saveTask(env.DB, cfg, reminder());
  sql.prepare('UPDATE tasks SET next_at=? WHERE id=?').run(Date.now()-1000,row.id);
  await tick(env, cfg);
  await tick(env, cfg);
  const runs = await history(env.DB);
  assert.equal(runs.length, 1);
  assert.equal(runs[0].status, 'success');
  assert.equal(runs[0].delivery, 'pending');
  await changeTask(env.DB,row.id,'run');
  await assert.rejects(changeTask(env.DB,row.id,'run'));
  await tick(env, {...cfg,runs:1});
  assert.equal((await history(env.DB))[0].status, 'queued');
  await tick(env, cfg);
  assert.equal((await history(env.DB))[0].status, 'success');
  assert.equal(await reserve(env.DB,'bounded',1),true);
  assert.equal(await reserve(env.DB,'bounded',1),false);
});
test('scoped confirmation, multi-delete, and stale selection', async () => {
  const { env, sql } = environment(), cfg = await settings(env.DB);
  const a = await saveTask(env.DB,cfg,reminder('一')), b = await saveTask(env.DB,cfg,reminder('二'));
  const stale = await proposeDeletion(env.DB,'web',[a.id,b.id]);
  await assert.rejects(confirm(env.DB,'wx:owner',stale.code));
  sql.prepare('UPDATE tasks SET updated_at=updated_at+1 WHERE id=?').run(b.id);
  await assert.rejects(confirm(env.DB,'web',stale.code));
  assert.equal((await tasks(env.DB)).length,2);
  const pending = await proposeDeletion(env.DB,'web',[a.id,b.id]);
  assert.equal(await confirm(env.DB,'web',pending.code),2);
  assert.equal((await tasks(env.DB)).length,0);
  await assert.rejects(confirm(env.DB,'web',pending.code));
});
test('owner command creates recurring AI news, scheduled execution lists actual links', async () => {
  const { env, sql } = environment(), cfg = await settings(env.DB);
  env.AI = { run: async (_name: string, payload: any) => ({ response:payload.response_format ?
    { action:'create',task:{title:'AI 新闻',type:'summary',schedule:{type:'cron',expression:'0 8 * * *'}} } :
    '报道记录了公开模型发布 [1]。', usage:{prompt_tokens:80,completion_tokens:30} }) } as unknown as Ai;
  assert.match(await chat(env,cfg,'wx:owner','每天早上8点给我总结最新AI新闻'), /已创建/);
  const [row] = await tasks(env.DB);
  sql.prepare('UPDATE tasks SET next_at=? WHERE id=?').run(Date.now()-1000,row.id);
  const original = globalThis.fetch;
  globalThis.fetch = async () => new Response('<rss><channel><item><title>公开模型发布</title><link>https://example.com.cn/model</link><description>新版本已发布。</description></item></channel></rss>');
  try { await tick(env, cfg); } finally { globalThis.fetch = original; }
  const [run] = await history(env.DB);
  assert.equal(run.status,'success');
  assert.match(String(run.result),/公开模型发布/);
  assert.match(String(run.result),/https:\/\/example.com.cn\/model/);
  assert.equal(run.delivery,'pending');
  assert.match(await chat(env,cfg,'web','查看我的所有定时任务'), /AI 新闻/);
});
test('invalid destination rejected and AEAD is bound to the secret purpose', async () => {
  const { env } = environment();
  for (const url of ['file:///etc/passwd','https://service.local','https://127.0.0.1','https://user:pass@cloudflare.com','https://cloudflare.com:444']) assert.throws(()=>publicUrl(url));
  const result = await seal(env,'model_key','test-model');
  assert.equal(await unseal(env,'model_key',result),'test-model');
  await assert.rejects(unseal(env,'search_key',result));
  const cfg = await settings(env.DB);
  assert.throws(()=>definition({ ...reminder(),type:'website',params:{urls:['https://www.cloudflare.com/']} },cfg),/批准/);
});
test('outbound requests block redirects before any second fetch', async () => {
  const original = globalThis.fetch;
  globalThis.fetch = async (_input, init) => {
    assert.equal(init?.redirect, 'manual');
    return new Response(null, { status: 302, headers: { Location: 'https://other.example.com.cn/' } });
  };
  try { await assert.rejects(remote(new URL('https://example.com.cn/')), /重定向/); }
  finally { globalThis.fetch = original; }
});
test('retry schedule after source failure and notify only at exhaustion', async () => {
  const { env, sql } = environment(), cfg = await settings(env.DB);
  const task = await saveTask(env.DB,cfg,{...reminder(),type:'github',params:{repo:'owner/repo'},retries:1});
  await changeTask(env.DB,task.id,'run');
  const original = globalThis.fetch;
  globalThis.fetch = async () => new Response('',{status:502});
  try {
    await tick(env,cfg);
    assert.equal((await history(env.DB))[0].status,'queued');
    sql.exec('UPDATE runs SET ready_at=0');
    await tick(env,cfg);
    const [run] = await history(env.DB);
    assert.equal(run.status,'failed');
    assert.equal(run.attempts,2);
    assert.equal(run.delivery,'pending');
  } finally { globalThis.fetch = original; }
});
test('API condition triggers once until a subsequent threshold crossing', async () => {
  const { env } = environment(), cfg = {...await settings(env.DB),hosts:['example.com.cn']};
  const def = definition({...reminder(),type:'api',params:{urls:['https://example.com.cn/api'],path:'value',operator:'gte',value:'30'}},cfg);
  const original = globalThis.fetch;
  let value=29;
  globalThis.fetch = async () => Response.json({value});
  try {
    const first = await execute(env,cfg,def,null);
    value=30;
    const second = await execute(env,cfg,def,first.fingerprint);
    const third = await execute(env,cfg,def,second.fingerprint);
    assert.deepEqual([first.notify,second.notify,third.notify],[false,true,false]);
  } finally { globalThis.fetch = original; }
  assert.equal(feed('<feed><entry><title>A</title><link href="https://example.com.cn/a" /></entry></feed>', new URL('https://example.com.cn/feed'))[0].url, 'https://example.com.cn/a');
});

test('ai custom task type executes arbitrary prompt and formats localized result', async () => {
  const { env } = environment(), cfg = await settings(env.DB);
  env.AI = { run: async () => ({ response: '• Break a leg：祝你好运！\n• Piece of cake：小菜一碟。' }) } as unknown as Ai;
  const def = definition({
    title: '每日英语学习',
    type: 'ai',
    schedule: { type: 'cron', expression: '30 8 * * *' },
    params: { text: '给我 2 个实用英语习语' }
  }, cfg);
  assert.equal(describeSchedule(def.schedule), '每天 08:30');
  const res = await execute(env, cfg, def, null);
  assert.equal(res.notify, true);
  assert.match(res.text, /Break a leg/);
  assert.match(res.text, /生成时间/);
});

test('natural language chat supports relative delayMinutes, batch creation, history, and prompt host auto-approval', async () => {
  const { env } = environment(), cfg = await settings(env.DB);
  let seenHistory: unknown = null;
  env.AI = {
    run: async (_name: string, payload: any) => {
      const parsed = JSON.parse(payload.messages[1].content);
      seenHistory = parsed.conversationHistory;
      return {
        response: {
          action: 'create',
          tasks: [
            { title: '喝水提醒', type: 'reminder', schedule: { type: 'once', delayMinutes: 15 }, params: { text: '休息喝水' } },
            { title: '官网状态监控', type: 'website', schedule: { type: 'interval', minutes: 10 }, params: { urls: ['https://status.example.org/health'] } }
          ]
        }
      };
    }
  } as unknown as Ai;
  const result = await chatRich(env, cfg, 'web', '15分钟后提醒我喝水，同时每10分钟监控 https://status.example.org/health', {
    history: [{ role: 'user', text: '我想建两个任务' }, { role: 'assistant', text: '请告诉我具体内容和时间' }]
  });
  assert.equal(Array.isArray(seenHistory) && seenHistory.length, 2);
  assert.equal(result.action, 'create');
  assert.equal(result.tasks?.length, 2);
  assert.deepEqual(result.autoApprovedHosts, ['status.example.org']);
  assert.match(result.reply, /已批量创建 2 个定时任务/);
  assert.match(result.reply, /status\.example\.org/);
  const saved = await tasks(env.DB);
  assert.equal(saved.length, 2);
  const updatedCfg = await settings(env.DB);
  assert.ok(updatedCfg.hosts.includes('status.example.org'));
});

test('chat does not auto-approve hosts that were not typed by the user in prompt', async () => {
  const { env } = environment(), cfg = await settings(env.DB);
  env.AI = {
    run: async () => ({
      response: {
        action: 'create',
        task: { title: '未授权站点', type: 'website', schedule: { type: 'interval', minutes: 15 }, params: { urls: ['https://untrusted.example.org/'] } }
      }
    })
  } as unknown as Ai;
  await assert.rejects(chat(env, cfg, 'web', '帮我监控某个站点'), /批准/);
});

test('normalizeHost extracts hostnames from URLs, model lists remote models and falls back when response_format is rejected', async () => {
  const { env } = environment(), cfg = await settings(env.DB);
  assert.equal(normalizeHost('https://News.Example.org/rss.xml'), 'news.example.org');
  const edited = editSettings({ hosts: ['https://blog.example.org/feed'] }, cfg);
  assert.deepEqual(edited.hosts, ['blog.example.org']);

  const original = globalThis.fetch;
  let calls = 0;
  globalThis.fetch = async (input, init) => {
    const href = String(input);
    if (href.endsWith('/models')) {
      return Response.json({ data: [{ id: 'gpt-4o-mini' }, { id: 'deepseek-chat' }] });
    }
    calls++;
    const bodyObj = JSON.parse(String(init?.body || '{}'));
    if (bodyObj.response_format) return Response.json({ error: { message: 'response_format json_object unsupported' } }, { status: 400 });
    return Response.json({ choices: [{ message: { content: '以下是结果：\n```json\n{"ok":true}\n```' } }] });
  };
  try {
    const models = await listRemoteModels(env, 'https://api.example.org/v1', 'sk-test');
    assert.deepEqual(models, ['gpt-4o-mini', 'deepseek-chat']);
    assert.deepEqual(
      filterAndRankModels(['models/gemini-2.5-flash', 'models/gemini-2.5-flash-preview-tts', 'models/gemini-embedding-001', 'models/gemini-3.5-flash', 'models/gemini-3.8-flash', 'models/gemini-4-neon', 'models/lyria-3.5']),
      ['gemini-4-neon', 'gemini-3.8-flash', 'gemini-3.5-flash', 'gemini-2.5-flash']
    );
    assert.deepEqual(
      filterAndRankModels(['qwen/qwen3.8-27b', 'openai/gpt-oss-120b', 'openai/gpt-oss-safeguard-20b', 'meta-llama/llama-prompt-guard-2-86m', 'canopylabs/orpheus-v1-english', 'whisper-large-v3']),
      ['qwen/qwen3.8-27b', 'openai/gpt-oss-120b']
    );
    const customCfg = { ...cfg, provider: 'custom' as const, baseUrl: 'https://api.example.org/v1', model: 'deepseek-chat' };
    const out = await model(env, customCfg, 'return json', 'test', true, { apiKey: 'sk-test' });
    assert.deepEqual(out, { ok: true });
    assert.equal(calls, 2);
  } finally { globalThis.fetch = original; }
});

test('parseTaskDraft parses natural language into structured task preview and detects unapproved hosts', async () => {
  const { env } = environment(), cfg = await settings(env.DB);
  env.AI = {
    run: async () => ({
      response: {
        ok: true,
        task: { title: 'RSS 监控', type: 'rss', schedule: { type: 'interval', minutes: 30 }, params: { urls: ['https://feeds.example.org/tech.xml'] } }
      }
    })
  } as unknown as Ai;
  const draft = await parseTaskDraft(env, cfg, '每30分钟监控 https://feeds.example.org/tech.xml');
  assert.equal(draft.ok, true);
  assert.deepEqual(draft.unapprovedHosts, ['feeds.example.org']);
});

test('chat handles non-task questions even when model omits action, uses unknown action, or replies in plain text', async () => {
  const { env } = environment(), cfg = await settings(env.DB);

  // Case 1: Model omits action and returns { reply }
  env.AI = { run: async () => ({ response: { reply: '目前支持定时提醒、AI 智能任务、资讯总结等 8 类任务。' } }) } as unknown as Ai;
  assert.match(await chat(env, cfg, 'web', '目前可以添加什么任务'), /8 类任务/);

  // Case 2: Model invents unknown action like "help" with message
  env.AI = { run: async () => ({ response: { action: 'help', message: '你可以直接告诉我时间和内容，比如每天 8 点提醒我喝水。' } }) } as unknown as Ai;
  assert.match(await chat(env, cfg, 'web', '怎么用'), /提醒我喝水/);

  // Case 3: Model replies with plain conversational text instead of JSON
  env.AI = { run: async () => ({ response: '你好！我是 ClawTask，可以帮你创建任意定时任务。' }) } as unknown as Ai;
  assert.match(await chat(env, cfg, 'web', '你好'), /ClawTask/);

  // Case 4: Model returns structured JSON object without action or reply key
  env.AI = { run: async () => ({ response: { supported_tasks: [{ name: '定时提醒', description: '到点推送提醒' }] } }) } as unknown as Ai;
  assert.match(await chat(env, cfg, 'web', '支持什么'), /定时提醒/);

  // Case 5: AI call quota accepts up to 5000
  const updated = editSettings({ calls: 2000, runs: 500 }, cfg);
  assert.equal(updated.calls, 2000);
  assert.equal(updated.runs, 500);
});

test('expanded long-term memory supports batch remember, auto memorize, rolling 8-turn summary, and ai task context', async () => {
  const { env } = environment(), cfg = await settings(env.DB);
  // Supports longer memory values (up to 4000 chars)
  await storeMemory(env, '个人背景', 'a'.repeat(2500));

  // Batch remember
  env.AI = {
    run: async () => ({
      response: {
        action: 'remember',
        items: [
          { key: '称呼', value: '小明' },
          { key: '职业', value: '机械工程师' }
        ]
      }
    })
  } as unknown as Ai;
  const remReply = await chat(env, cfg, 'web', '记住我叫小明，是一名机械工程师');
  assert.match(remReply, /2 条信息/);

  // Auto memorize inside reply + rolling dialog history (keeps multiple turns)
  env.AI = {
    run: async () => ({
      response: { action: 'reply', reply: '好的小明！', memorize: [{ key: '偏好', value: '回答要简洁' }] }
    })
  } as unknown as Ai;
  const r1 = await chat(env, cfg, 'web', '第一轮对话内容');
  assert.match(r1, /已顺便记住：偏好/);
  env.AI = { run: async () => ({ response: { action: 'reply', reply: '收到第二轮！' } }) } as unknown as Ai;
  await chat(env, cfg, 'web', '第二轮对话内容');

  const rows = await memoryRows(env, 30);
  const recent = rows.find(r => r.key === RECENT_DIALOG_KEY);
  assert.ok(recent?.value.includes('第一轮对话内容'));
  assert.ok(recent?.value.includes('第二轮对话内容'));

  // AI scheduled task receives userMemory
  let seenInput = '';
  env.AI = {
    run: async (_name: string, payload: any) => {
      seenInput = payload.messages[1].content;
      return { response: '定制每日内容' };
    }
  } as unknown as Ai;
  const def = definition({ title: '每日学习', type: 'ai', schedule: { type: 'cron', expression: '0 8 * * *' }, params: { text: '推荐学习内容' } }, cfg);
  await execute(env, cfg, def, null);
  assert.match(seenInput, /机械工程师/);
  assert.match(seenInput, /回答要简洁/);
});

test('native web search supports Gemini google_search, Groq browser_search, live chat search, and scheduled summary', async () => {
  const { env } = environment(), baseCfg = await settings(env.DB);
  assert.equal(nativeSearchKind({ provider: 'workers', baseUrl: '', model: '@cf/meta/llama-3.3-70b-instruct-fp8-fast' }), null);
  assert.equal(nativeSearchKind({ provider: 'custom', baseUrl: 'https://generativelanguage.googleapis.com/v1beta/openai', model: 'gemini-3.5-flash' }), 'gemini');
  assert.equal(nativeSearchKind({ provider: 'custom', baseUrl: 'https://api.groq.com/openai/v1', model: 'openai/gpt-oss-120b' }), 'groq');
  assert.equal(nativeSearchKind({ provider: 'custom', baseUrl: 'https://api.groq.com/openai/v1', model: 'qwen/qwen3.8-27b' }), null);
  assert.equal(nativeSearchKind({ provider: 'custom', baseUrl: 'https://dashscope.aliyuncs.com/compatible-mode/v1', model: 'qwen-plus' }), 'dashscope');

  const sealedKey = await seal(env, 'model_key', 'test-api-key');
  await env.DB.prepare("INSERT INTO settings VALUES('model_key',?)").bind(sealedKey).run();

  const original = globalThis.fetch;
  try {
    // 1. Test Gemini native generateContent + google_search + groundingChunks extraction
    const geminiCfg = { ...baseCfg, provider: 'custom' as const, baseUrl: 'https://generativelanguage.googleapis.com/v1beta/openai', model: 'gemini-3.5-flash', webSearch: true };
    globalThis.fetch = async (input, init) => {
      const href = String(input);
      assert.match(href, /generativelanguage\.googleapis\.com\/v1beta\/models\/gemini-3\.5-flash:generateContent/);
      const bodyObj = JSON.parse(String(init?.body || '{}'));
      assert.deepEqual(bodyObj.tools, [{ google_search: {} }]);
      return Response.json({
        candidates: [{
          content: { parts: [{ text: '• 今日 AI 行业发布新模型。' }] },
          groundingMetadata: { groundingChunks: [{ web: { title: 'Tech News', uri: 'https://technews.example.org/ai' } }] }
        }],
        usageMetadata: { promptTokenCount: 20, candidatesTokenCount: 15 }
      });
    };
    const gemRes = await modelWithSearch(env, geminiCfg, 'system', '今天有什么 AI 新闻');
    assert.equal(gemRes.usedSearch, true);
    assert.equal(gemRes.provider, 'gemini');
    assert.match(gemRes.text, /今日 AI 行业/);
    assert.deepEqual(gemRes.sources, [{ title: 'Tech News', url: 'https://technews.example.org/ai' }]);

    // 2. Test Groq browser_search in two-step live chat + citation cleanup
    const groqCfg = { ...baseCfg, provider: 'custom' as const, baseUrl: 'https://api.groq.com/openai/v1', model: 'openai/gpt-oss-120b', webSearch: true };
    let step = 0;
    globalThis.fetch = async (_input, init) => {
      step++;
      const bodyObj = JSON.parse(String(init?.body || '{}'));
      if (step === 1) {
        // Step 1: JSON router returns search action
        assert.deepEqual(bodyObj.response_format, { type: 'json_object' });
        return Response.json({ choices: [{ message: { content: JSON.stringify({ action: 'search', query: '今日上海天气' }) } }] });
      }
      // Step 2: Native browser_search without response_format
      assert.equal(bodyObj.response_format, undefined);
      assert.deepEqual(bodyObj.tools, [{ type: 'browser_search' }]);
      return Response.json({
        choices: [{
          message: {
            content: '今天上海晴转多云，气温 12°C–18°C【1†L2-L3】。',
            executed_tools: [{ search_results: { results: [{ title: '上海天气预报', url: 'https://weather.example.org/shanghai' }] } }]
          }
        }]
      });
    };
    const chatReply = await chat(env, groqCfg, 'web', '今天上海天气怎么样？');
    assert.equal(step, 2);
    assert.match(chatReply, /联网查询结果/);
    assert.match(chatReply, /12°C–18°C。/); // 【1†L2-L3】 cleaned up!
    assert.match(chatReply, /https:\/\/weather\.example\.org\/shanghai/);

    // 3. Test scheduled summary uses native search automatically when enabled
    globalThis.fetch = async (_input, init) => {
      const bodyObj = JSON.parse(String(init?.body || '{}'));
      assert.deepEqual(bodyObj.tools, [{ type: 'browser_search' }]);
      return Response.json({
        choices: [{
          message: {
            content: '• 黄金价格今日小幅上涨。',
            executed_tools: [{ search_results: { results: [{ title: '金价行情', url: 'https://gold.example.org/price' }] } }]
          }
        }]
      });
    };
    const sumDef = definition({ title: '黄金日报', type: 'summary', schedule: { type: 'cron', expression: '0 8 * * *' }, params: { query: '今日国际黄金价格' } }, groqCfg);
    const sumRes = await execute(env, groqCfg, sumDef, null);
    assert.match(sumRes.text, /黄金价格今日小幅上涨/);
    assert.match(sumRes.text, /https:\/\/gold\.example\.org\/price/);
  } finally { globalThis.fetch = original; }
});

test('externalSearch supports Exa POST x-api-key highlights and integrates with chat search', async () => {
  const { env } = environment(), baseCfg = await settings(env.DB);
  const sealedSearchKey = await seal(env, 'search_key', 'exa-secret-key');
  await env.DB.prepare("INSERT INTO settings VALUES('search_key',?)").bind(sealedSearchKey).run();
  const cfg = { ...baseCfg, searchUrl: 'https://api.exa.ai/search' };

  const original = globalThis.fetch;
  try {
    globalThis.fetch = async (input, init) => {
      assert.equal(String(input), 'https://api.exa.ai/search');
      assert.equal(init?.method, 'POST');
      const headers = new Headers(init?.headers);
      assert.equal(headers.get('x-api-key'), 'exa-secret-key');
      const bodyObj = JSON.parse(String(init?.body || '{}'));
      assert.equal(bodyObj.query, 'latest AI models');
      assert.equal(bodyObj.type, 'auto');
      return Response.json({
        results: [
          {
            title: 'Exa AI Report',
            url: 'https://exa-report.example.org/2026',
            publishedDate: '2026-11-30T00:00:00.000Z',
            highlights: ['New AI models achieved major speed gains.']
          }
        ]
      });
    };
    const results = await externalSearch(env, cfg, 'latest AI models');
    assert.equal(results.length, 1);
    assert.equal(results[0].title, 'Exa AI Report');
    assert.equal(results[0].url, 'https://exa-report.example.org/2026');
    assert.match(results[0].excerpt, /major speed gains/);

    // Verify chat uses Exa search results and summarizes with AI
    env.AI = {
      run: async (_name: string, payload: any) => payload.response_format
        ? { response: { action: 'search', query: 'latest AI models' } }
        : { response: '• 新一代 AI 模型在速度上取得重大突破 [1]。' }
    } as unknown as Ai;
    const reply = await chat(env, cfg, 'web', '查一下最新 AI 模型进展');
    assert.match(reply, /联网查询结果/);
    assert.match(reply, /Exa AI Report/);
    assert.match(reply, /https:\/\/exa-report\.example\.org\/2026/);
  } finally { globalThis.fetch = original; }
});

test('chat executes multi-action compound commands and batch run/pause/resume in one turn', async () => {
  const { env } = environment(), cfg = await settings(env.DB);
  const a = await saveTask(env.DB, cfg, reminder('新闻总结'));
  const b = await saveTask(env.DB, cfg, reminder('喝水提醒'));

  // Compound 1: list + run all
  env.AI = {
    run: async () => ({
      response: {
        actions: [
          { action: 'list' },
          { action: 'run', all: true }
        ]
      }
    })
  } as unknown as Ai;
  const r1 = await chatRich(env, cfg, 'web', '目前有什么任务，都给我执行一次');
  assert.equal(r1.action, 'multi');
  assert.match(r1.reply, /当前共有 2 个任务/);
  assert.match(r1.reply, /已批量加入执行队列（2 个任务）/);
  assert.equal((await history(env.DB)).length, 2);

  // Compound 2: update task 1 + propose delete task 2
  env.AI = {
    run: async () => ({
      response: {
        actions: [
          { action: 'update', id: a.id, task: { schedule: { type: 'cron', expression: '0 10 * * *' } } },
          { action: 'delete', ids: [b.id] }
        ]
      }
    })
  } as unknown as Ai;
  const r2 = await chatRich(env, cfg, 'web', '第二个删了，第一个改到每天早上十点');
  assert.equal(r2.action, 'multi');
  assert.match(r2.reply, /已更新定时任务/);
  assert.match(r2.reply, /即将删除以下任务/);
  assert.ok(r2.pendingDelete?.code);
  assert.deepEqual(r2.pendingDelete?.titles, ['喝水提醒']);
  const updatedA = (await tasks(env.DB)).find(t => t.id === a.id);
  assert.equal(updatedA?.definition.schedule.expression, '0 10 * * *');
});

test('chat blocks replayed run/delete actions from past dialog context when current prompt has no such intent', async () => {
  const { env } = environment(), cfg = await settings(env.DB);
  await saveTask(env.DB, cfg, reminder('国内外新闻总结'));
  await saveTask(env.DB, cfg, reminder('抖音续火花提醒'));
  await storeMemory(env, RECENT_DIALOG_KEY, '用户：目前有什么任务，都给我执行一次\n助手：当前共有 2 个任务');

  let seenPayload: Record<string, unknown> = {};
  env.AI = {
    run: async (_name: string, payload: any) => {
      seenPayload = JSON.parse(payload.messages[1].content);
      // Simulate model accidentally replaying stale run:all from history alongside remembering the new preference
      return {
        response: {
          actions: [
            { action: 'run', all: true },
            { action: 'remember', key: '偏好', value: '希望多一些科技相关的内容' }
          ]
        }
      };
    }
  } as unknown as Ai;

  const res = await chatRich(env, cfg, 'wx:owner', '希望多一些科技相关的内容');
  // Verify recent dialog is separated from long-term memory
  assert.ok(!Array.isArray(seenPayload.memory) || !(seenPayload.memory as any[]).some(m => m.key === RECENT_DIALOG_KEY));
  assert.equal(seenPayload.currentInstruction, '希望多一些科技相关的内容');
  // Verify replayed run:all was blocked, only remember ran!
  assert.equal(res.action, 'remember');
  assert.match(res.reply, /已长期记住「偏好」/);
  assert.doesNotMatch(res.reply, /加入执行队列/);
  assert.equal((await history(env.DB)).length, 0);
});

test('haobit task performs baseline init, incremental cross-source dedup, keyword filter, and optional AI body extraction', async () => {
  const { env } = environment(), cfg = await settings(env.DB);
  const def = definition({
    title: '北理教务与通用通知',
    type: 'haobit',
    schedule: { type: 'interval', minutes: 10 },
    params: { sources: ['通用', '公开通知', '教务部'], keywords: '奖学金|选课', aiExtract: true }
  }, cfg);

  const noticesV1 = [
    { title: '关于2026年春季选课安排的通知', link: 'https://jwb.bit.edu.cn/n1.htm', date: '2026-11-29T16:00:00.000Z', source: '教务部' },
    { title: '无关的食堂装修公告', link: 'https://www.bit.edu.cn/n2.htm', date: '2026-11-29T16:00:00.000Z', source: '通用' }
  ];
  const noticesV2 = [
    // New notice appearing in BOTH 通用 and 公开通知 (should merge into 1!)
    { title: '关于2026年诺康达奖学金评选的通知', link: 'https://www.bit.edu.cn/n3.htm', date: '2026-11-30T08:00:00.000Z', source: '通用' },
    { title: '关于2026年诺康达奖学金评选的通知', link: 'https://xxgk.bit.edu.cn/n3.htm', date: '2026-11-30T08:00:00.000Z', source: '公开通知' },
    ...noticesV1
  ];

  let stage = 1;
  const original = globalThis.fetch;
  env.AI = { run: async () => ({ response: '[1] 面向对象：全体本科生；截止时间：12月10日；请登录系统提交申请。' }) } as unknown as Ai;
  globalThis.fetch = async input => {
    const href = String(input);
    if (href.includes('notices.json')) return Response.json(stage === 1 ? noticesV1 : noticesV2);
    if (href.includes('feed.rss')) return new Response('<rss><channel></channel></rss>');
    if (href.includes('bit.edu.cn/n3.htm')) return new Response('<html><body><article>全体本科生可申请，截止日期2026年12月10日。</article></body></html>');
    return new Response('', { status: 404 });
  };
  try {
    // 1. Cold start: builds baseline, silent notify=false
    const first = await execute(env, cfg, def, null);
    assert.equal(first.notify, false);
    assert.match(first.text, /已初始化/);
    assert.match(first.text, /春季选课安排/);
    assert.doesNotMatch(first.text, /食堂装修/);

    // 2. Second run with no changes: silent notify=false
    const second = await execute(env, cfg, def, first.fingerprint);
    assert.equal(second.notify, false);
    assert.match(second.text, /暂无新增通知/);

    // 3. Third run with new cross-source notice: notify=true, merged sources, AI extracted points!
    stage = 2;
    const third = await execute(env, cfg, def, second.fingerprint);
    assert.equal(third.notify, true);
    assert.match(third.text, /共 1 条/);
    assert.match(third.text, /【通用 \/ 公开通知】/);
    assert.match(third.text, /AI 要点提炼/);
    assert.match(third.text, /12月10日/);
    assert.doesNotMatch(third.text, /春季选课安排/);
  } finally { globalThis.fetch = original; }
});

test('chat cancel_runs cancels other queued runs and provides queuedRuns + lastUpdatedTask context to AI', async () => {
  const { env } = environment(), cfg = await settings(env.DB);
  const t1 = await saveTask(env.DB, cfg, reminder('科技新闻总结'));
  const t2 = await saveTask(env.DB, cfg, reminder('抖音续火花'));
  const t3 = await saveTask(env.DB, cfg, reminder('喝水提醒'));
  await changeTask(env.DB, t1.id, 'run');
  await changeTask(env.DB, t2.id, 'run');
  await changeTask(env.DB, t3.id, 'run');

  let seenContext: Record<string, unknown> = {};
  env.AI = {
    run: async (_name: string, payload: any) => {
      seenContext = JSON.parse(payload.messages[1].content);
      return { response: { action: 'cancel_runs', keepId: t1.id } };
    }
  } as unknown as Ai;

  const res = await chatRich(env, cfg, 'wx:owner', '停下来，只需要执行我上面说的那个任务');
  assert.equal(Array.isArray(seenContext.queuedRuns) && (seenContext.queuedRuns as any[]).length, 3);
  assert.ok(seenContext.lastUpdatedTask);
  assert.equal(res.action, 'cancel_runs');
  assert.match(res.reply, /已取消其他 2 个排队中的执行/);
  assert.match(res.reply, /科技新闻总结/);

  const runs = await history(env.DB);
  assert.equal(runs.filter(r => r.status === 'queued').length, 1);
  assert.equal(runs.filter(r => r.status === 'cancelled').length, 2);
});

test('chat check action and fake please-wait recovery fetch live HaoBIT notices immediately', async () => {
  const { env } = environment(), cfg = await settings(env.DB);
  const task = await saveTask(env.DB, cfg, {
    title: 'HaoBIT 校园通知监控',
    type: 'haobit',
    schedule: { type: 'interval', minutes: 10 },
    params: { sources: ['教务部'] }
  });

  const original = globalThis.fetch;
  globalThis.fetch = async input => {
    const href = String(input);
    if (href.includes('notices.json')) {
      return Response.json([
        { title: '关于期末考试安排的通知', link: 'https://jwb.bit.edu.cn/exam.htm', date: '2026-11-30T10:00:00.000Z', source: '教务部' }
      ]);
    }
    if (href.includes('feed.rss')) return new Response('<rss><channel></channel></rss>');
    return new Response('', { status: 404 });
  };
  try {
    // Case 1: Model properly calls check action
    env.AI = { run: async () => ({ response: { action: 'check', id: task.id } }) } as unknown as Ai;
    const r1 = await chat(env, cfg, 'wx:owner', '看一下有什么新通知');
    assert.match(r1, /最新通知/);
    assert.match(r1, /期末考试安排/);

    // Case 2: Model hallucinates a fake "正在为您检查...请稍候..." reply -> auto-recovered live!
    env.AI = { run: async () => ({ response: { action: 'reply', reply: `正在为您检查 HaoBIT 校园通知监控（ID: ${task.id}）的最新消息，请稍候...` } }) } as unknown as Ai;
    const r2 = await chat(env, cfg, 'wx:owner', '看一下有什么新通知');
    assert.match(r2, /最新通知/);
    assert.match(r2, /期末考试安排/);
  } finally { globalThis.fetch = original; }
});

test('sanitizeNewsText rewrites sensitive leader phrasing cleanly without duplicated titles in news summaries', async () => {
  assert.equal(sanitizeNewsText('习近平发表重要讲话'), '中国国家主席发表重要讲话');
  assert.equal(sanitizeNewsText('国家主席习近平出席会议'), '中国国家主席出席会议');
  assert.equal(sanitizeNewsText('中国国家主席习近平会见外宾'), '中国国家主席会见外宾');
  assert.equal(sanitizeNewsText('习近平总书记强调科技创新'), '中国国家主席强调科技创新');
  assert.equal(sanitizeNewsText('习近平主席致贺信'), '中国国家主席致贺信');

  const { env } = environment(), cfg = await settings(env.DB);
  env.AI = { run: async () => ({ response: '• 国家主席习近平出席人工智能峰会 [1]。' }) } as unknown as Ai;
  const def = definition({ title: '科技新闻', type: 'summary', schedule: { type: 'cron', expression: '0 8 * * *' }, params: { query: 'AI' } }, cfg);
  const original = globalThis.fetch;
  globalThis.fetch = async () => new Response('<rss><channel><item><title>习近平出席峰会</title><link>https://news.example.org/1</link></item></channel></rss>');
  try {
    const res = await execute(env, cfg, def, null);
    assert.doesNotMatch(res.text, /习近平/);
    assert.match(res.text, /中国国家主席出席人工智能峰会/);
    assert.match(res.text, /中国国家主席出席峰会/);
  } finally { globalThis.fetch = original; }
});

test('shouldSendKeepalive respects interval, waking hours, dedupe, and urgent overdue override', () => {
  const hour = 3_600_000;
  // 2026-12-10 14:00+08:00 (daytime) and 2026-12-10 03:00+08:00 (quiet night)
  const daytime = Date.parse('2026-12-10T14:00:00+08:00');
  const night = Date.parse('2026-12-10T03:00:00+08:00');
  // Before 48h -> false
  assert.equal(shouldSendKeepalive(daytime - 47 * hour, undefined, 48, 'Asia/Shanghai', daytime), false);
  // Disabled (0h) -> false
  assert.equal(shouldSendKeepalive(daytime - 60 * hour, undefined, 0, 'Asia/Shanghai', daytime), false);
  // At 48h during daytime -> true
  assert.equal(shouldSendKeepalive(daytime - 48 * hour, undefined, 48, 'Asia/Shanghai', daytime), true);
  // Already sent for the same contextAt -> false
  assert.equal(shouldSendKeepalive(daytime - 50 * hour, daytime - 50 * hour, 48, 'Asia/Shanghai', daytime), false);
  // At 49h during quiet night (03:00 CST) -> defer until daytime
  assert.equal(shouldSendKeepalive(night - 49 * hour, undefined, 48, 'Asia/Shanghai', night), false);
  // Overdue by 12h+ (60h >= 48 + 12) even at 03:00 CST -> urgent send!
  assert.equal(shouldSendKeepalive(night - 60 * hour, undefined, 48, 'Asia/Shanghai', night), true);
});

test('WeChat keepalive pings and basic task-list queries bypass AI without consuming quota', async () => {
  const { env } = environment(), cfg = await settings(env.DB);
  await saveTask(env.DB, cfg, reminder('每日早报'));
  let aiCalls = 0;
  env.AI = {
    run: async () => { aiCalls++; return { response: { action: 'reply', reply: 'AI 回复' } }; }
  } as unknown as Ai;

  // Keepalive pings on wx: bypass AI
  const r1 = await chatRich(env, cfg, 'wx:owner', '1');
  assert.equal(r1.action, 'keepalive');
  assert.match(r1.reply, /已续期/);
  const r2 = await chatRich(env, cfg, 'wx:owner', '续期');
  assert.equal(r2.action, 'keepalive');
  assert.equal(aiCalls, 0);

  // Basic task listing bypasses AI
  const r3 = await chatRich(env, cfg, 'web', '目前有什么任务');
  assert.equal(r3.action, 'list');
  assert.match(r3.reply, /每日早报/);
  assert.equal(aiCalls, 0);

  // Compound instruction still reaches AI
  await chatRich(env, cfg, 'web', '目前有什么任务，都给我执行一次');
  assert.equal(aiCalls, 1);

  // Numbered choice "1" right after an AI disambiguation question reaches AI
  await storeMemory(env, RECENT_DIALOG_KEY, '用户：改一下任务\n助手：请问你想修改哪一个？\n1. 每日早报\n2. 喝水提醒');
  const r4 = await chatRich(env, cfg, 'wx:owner', '1');
  assert.equal(r4.action, 'reply');
  assert.equal(aiCalls, 2);
});

test('custom model retries transient HTTP 503 and falls back to Workers AI unless noFallback is set', async () => {
  const { env } = environment();
  const baseCfg = await settings(env.DB);
  const customCfg = editSettings({
    provider: 'custom',
    baseUrl: 'https://generativelanguage.googleapis.com/v1beta/openai',
    model: 'gemini-3.5-flash',
    keepaliveHours: 72
  }, baseCfg);
  assert.equal(customCfg.keepaliveHours, 72);

  let fetchCount = 0;
  let fallbackUsed = false;
  env.AI = {
    run: async () => { fallbackUsed = true; return { response: '{"action":"reply","reply":"兜底成功"}' }; }
  } as unknown as Ai;
  const original = globalThis.fetch;
  globalThis.fetch = async () => {
    fetchCount++;
    return new Response(JSON.stringify({ error: { message: 'This model is currently experiencing high demand.' } }), { status: 503 });
  };
  try {
    // Normal chat/task call: retries once (2 fetches) then seamlessly falls back to Workers AI
    const res = await model(env, customCfg, 'sys', 'hi', true, { apiKey: 'test-key' });
    assert.equal(fetchCount, 2);
    assert.equal(fallbackUsed, true);
    assert.deepEqual(res, { action: 'reply', reply: '兜底成功' });

    // /api/model/test with noFallback: fails immediately on first 503 without hiding the error
    fetchCount = 0;
    fallbackUsed = false;
    await assert.rejects(
      () => model(env, customCfg, 'sys', 'hi', true, { apiKey: 'test-key', skipQuota: true, noFallback: true }),
      /HTTP 503/
    );
    assert.equal(fetchCount, 1);
    assert.equal(fallbackUsed, false);
  } finally { globalThis.fetch = original; }
});

test('Telegram setup, secret-verified webhook binding, stranger isolation, owner commands, and dual delivery', async () => {
  const { env } = environment();
  const baseCfg = await settings(env.DB);
  assert.equal(baseCfg.notifyChannel, 'wechat');
  assert.throws(() => editSettings({ notifyChannel: 'invalid' }, baseCfg), /推送通道/);

  // 1. Long text chunking respects maxLen without losing content
  const longBody = Array.from({ length: 120 }, (_, i) => `第 ${i + 1} 条资讯摘要内容测试数据。`).join('\n');
  const chunks = splitTelegramText(longBody, 500);
  assert.ok(chunks.length >= 3);
  assert.ok(chunks.every(c => c.length <= 500));
  assert.match(chunks[0], /第 1 条/);
  assert.match(chunks[chunks.length - 1], /第 120 条/);

  // Mock api.telegram.org
  const sentMessages: { chat_id: string; text: string }[] = [];
  let registeredSecret = '';
  let deletedWebhook = false;
  const original = globalThis.fetch;
  globalThis.fetch = async (input, init) => {
    const href = String(input);
    const bodyObj = init?.body ? JSON.parse(String(init.body)) : {};
    if (href.endsWith('/getMe')) {
      return Response.json({ ok: true, result: { id: 998877, username: 'clawtask_test_bot', first_name: 'ClawTask Test' } });
    }
    if (href.endsWith('/setWebhook')) {
      registeredSecret = bodyObj.secret_token;
      return Response.json({ ok: true, result: true });
    }
    if (href.endsWith('/setMyCommands') || href.endsWith('/sendChatAction')) {
      return Response.json({ ok: true, result: true });
    }
    if (href.endsWith('/sendMessage')) {
      sentMessages.push({ chat_id: String(bodyObj.chat_id), text: String(bodyObj.text) });
      return Response.json({ ok: true, result: { message_id: sentMessages.length } });
    }
    if (href.endsWith('/deleteWebhook')) {
      deletedWebhook = true;
      return Response.json({ ok: true, result: true });
    }
    return new Response('', { status: 404 });
  };

  try {
    // 2. Setup Bot Token & webhook
    const setupRes = await setupTelegram(env, baseCfg, '123456789:TEST_TOKEN_ABCDEFGHIJKLMNOPQRSTUV', 'https://clawtask.example.com');
    assert.equal(setupRes.configured, true);
    assert.equal(setupRes.bound, false);
    assert.equal(setupRes.botUsername, 'clawtask_test_bot');
    assert.ok(setupRes.bindCode.length >= 6);
    assert.equal(setupRes.deepLink, `https://t.me/clawtask_test_bot?start=${setupRes.bindCode}`);
    assert.ok(registeredSecret.length >= 32);

    const makeWebhookReq = (update: unknown, secret = registeredSecret) => new Request('https://clawtask.example.com/api/telegram/webhook', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...(secret ? { 'X-Telegram-Bot-Api-Secret-Token': secret } : {}) },
      body: JSON.stringify(update)
    });

    // 3. Reject missing / wrong webhook secret
    assert.equal((await handleTelegramWebhook(makeWebhookReq({ update_id: 1 }, 'wrong-secret'), env)).status, 403);

    // 4. Owner binds via /start <bindCode>
    const bindRes = await handleTelegramWebhook(makeWebhookReq({
      update_id: 100,
      message: { chat: { id: 555001, type: 'private' }, from: { id: 555001, is_bot: false, first_name: 'Alice', username: 'alice' }, text: '/start ' + setupRes.bindCode }
    }), env);
    assert.equal(bindRes.status, 200);
    assert.equal(sentMessages.length, 1);
    assert.match(sentMessages[0].text, /绑定成功/);
    const afterBind = await telegramStatus(env, baseCfg);
    assert.equal(afterBind.bound, true);
    assert.equal(afterBind.ownerName, 'Alice (@alice)');
    assert.equal(afterBind.bindCode, '');

    // 5. Stranger message is strictly ignored (0 replies, 0 AI calls)
    let aiCalls = 0;
    env.AI = { run: async () => { aiCalls++; return { response: { action: 'reply', reply: '你好，这是 AI 回复' } }; } } as unknown as Ai;
    await handleTelegramWebhook(makeWebhookReq({
      update_id: 101,
      message: { chat: { id: 999999, type: 'private' }, from: { id: 999999, is_bot: false, first_name: 'Mallory' }, text: '目前有什么任务' }
    }), env);
    assert.equal(sentMessages.length, 1);
    assert.equal(aiCalls, 0);

    // 6. Owner sends AI-free /tasks and ping, plus duplicate update_id dedup
    await saveTask(env.DB, baseCfg, reminder('晨间提醒'));
    await handleTelegramWebhook(makeWebhookReq({
      update_id: 102,
      message: { chat: { id: 555001, type: 'private' }, from: { id: 555001, is_bot: false, first_name: 'Alice' }, text: '/tasks@clawtask_test_bot' }
    }), env);
    assert.equal(sentMessages.length, 2);
    assert.match(sentMessages[1].text, /晨间提醒/);
    assert.equal(aiCalls, 0);

    // Duplicate update_id 102 should NOT send twice
    await handleTelegramWebhook(makeWebhookReq({
      update_id: 102,
      message: { chat: { id: 555001, type: 'private' }, from: { id: 555001, is_bot: false, first_name: 'Alice' }, text: '/tasks' }
    }), env);
    assert.equal(sentMessages.length, 2);

    // 7. Test message endpoint works
    await testTelegram(env);
    assert.equal(sentMessages.length, 3);
    assert.match(sentMessages[2].text, /测试消息/);

    // 8. Dual delivery: 'telegram' succeeds cleanly; 'both' delivers TG even if WeChat returns -2!
    const tgCfg = editSettings({ notifyChannel: 'telegram' }, baseCfg);
    const task = await saveTask(env.DB, tgCfg, reminder('定时测试'));
    await env.DB.prepare("INSERT INTO runs(id,task_id,title,definition,scheduled_at,manual,status,ready_at,result,delivery) VALUES(?,?,?,?,?,0,'success',?,?, 'pending')")
      .bind('run-tg-1', task.id, '定时测试', JSON.stringify(task.definition), Date.now(), Date.now(), 'TG 推送成功内容').run();
    await deliverTelegramOrBoth(env, tgCfg);
    const r1 = await env.DB.prepare('SELECT delivery,delivery_error FROM runs WHERE id=?').bind('run-tg-1').first<{ delivery: string; delivery_error: string | null }>();
    assert.equal(r1?.delivery, 'accepted');
    assert.equal(r1?.delivery_error, null);
    assert.match(sentMessages[sentMessages.length - 1].text, /TG 推送成功内容/);

    const bothCfg = editSettings({ notifyChannel: 'both' }, baseCfg);
    await env.DB.prepare("INSERT INTO runs(id,task_id,title,definition,scheduled_at,manual,status,ready_at,result,delivery) VALUES(?,?,?,?,?,0,'success',?,?, 'pending')")
      .bind('run-both-1', task.id, '双推测试', JSON.stringify(task.definition), Date.now(), Date.now(), '双推正文').run();
    await deliverTelegramOrBoth(env, bothCfg, async () => ({ ok: false, blocked: false, error: 'iLink 返回错误 -2' }));
    const r2 = await env.DB.prepare('SELECT delivery,delivery_error FROM runs WHERE id=?').bind('run-both-1').first<{ delivery: string; delivery_error: string | null }>();
    assert.equal(r2?.delivery, 'accepted');
    assert.match(r2?.delivery_error ?? '', /Telegram 已送达.*iLink 返回错误 -2/);

    // 9. Unbind deletes webhook & clears config
    await unbindTelegram(env);
    assert.equal(deletedWebhook, true);
    assert.equal(await loadTelegram(env), null);
  } finally { globalThis.fetch = original; }
});
