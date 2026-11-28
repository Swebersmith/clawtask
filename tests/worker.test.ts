import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { definition, engineeringFeed, newsFeed, nextRun, publicUrl, remote, reserve, seal, secretIssue, secretStatus, settings, societyFeed, unseal } from '../src/core.ts';
import type { Env } from '../src/core.ts';
import { changeTask, confirm, history, proposeDeletion, runMessages, saveTask, tasks, tick } from '../src/tasks.ts';
import { chat } from '../src/chat.ts';
import { execute, feed } from '../src/tools.ts';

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
