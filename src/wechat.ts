import { DurableObject } from 'cloudflare:workers';
import { audit, body, day, dict, json, minute, Problem, readText, remote, reserve, seal, settings, shouldSendKeepalive, str, unseal } from './core.ts';
import type { Env, Settings } from './core.ts';
import { chat } from './chat.ts';
import { runMessages } from './tasks.ts';

const origin = 'https://ilinkai.weixin.qq.com';
const version = '2.4.8';
interface Binding {
  id: string; token: string; owner: string; base: string; cursor: string; boundAt: number;
  context?: string; contextAt?: number; lastPoll?: number; failure?: string; expired?: boolean;
  failures?: number; nextPoll?: number; deliveryError?: string; keepaliveSentFor?: number;
}
interface Login { id: string; qr: string; base: string; expires: number; state: string }
class ILinkError extends Error { constructor(readonly code: number) { super('iLink 返回错误 ' + code); } }

function ilinkOrigin(input: unknown) {
  const raw = str(input, 300);
  const url = new URL(raw.startsWith('https://') ? raw : 'https://' + raw);
  if (!/^(?:[a-z0-9-]+\.)+weixin\.qq\.com$/i.test(url.hostname) ||
    url.protocol !== 'https:' || url.port || url.username || url.password || url.pathname !== '/' || url.search || url.hash)
    throw new Problem('iLink 返回未受信任的服务地址', 502);
  return url.origin;
}

async function ilink(base: string, endpoint: string, data?: object, token?: string, timeout = 9_000) {
  const headers = new Headers({ 'iLink-App-Id': 'bot', 'iLink-App-ClientVersion': String(0x020408), Accept: 'application/json' });
  if (data) {
    headers.set('Content-Type', 'application/json');
    headers.set('AuthorizationType', 'ilink_bot_token');
    headers.set('X-WECHAT-UIN', btoa(String(crypto.getRandomValues(new Uint32Array(1))[0])));
  }
  if (token) headers.set('Authorization', 'Bearer ' + token);
  const payload = token ? { ...data, base_info: { channel_version: version, bot_agent: 'ClawTask/0.1' } } : data;
  const res = await remote(new URL('/ilink/bot/' + endpoint, base), { headers, method: data ? 'POST' : 'GET', body: payload && JSON.stringify(payload) }, timeout);
  if (!res.ok) {
    void res.body?.cancel().catch(() => {});
    throw new ILinkError(res.status);
  }
  const result = dict(JSON.parse(await readText(res.body, 200_000)));
  const codes = [result.ret, result.errcode].filter((code): code is number => typeof code === 'number' && code !== 0);
  if (codes.length) throw new ILinkError(codes.includes(-14) ? -14 : codes[0]);
  return result;
}

export function ownerText(input: unknown, owner: string) {
  const message = dict(input);
  if (message.from_user_id !== owner || message.message_type !== 1) return null;
  const id = typeof message.message_id === 'number' && message.message_id ? String(message.message_id) :
    str(message.message_id, 200) || str(message.client_id, 200) || (message.seq ? String(message.seq) : '');
  if (!id) return null;
  const context = str(message.context_token, 10_000);
  const items = Array.isArray(message.item_list) ? message.item_list : [];
  const text = items.map(dict).filter(item => item.type === 1).map(item => str(dict(item.text_item).text, 2000)).filter(Boolean).join('\n').slice(0, 2000);
  return { id, context, text };
}

const expired = (err: unknown) => err instanceof ILinkError && [-14, 401, 403].includes(err.code);
function contextProblem(binding: Binding | undefined, config: Settings) {
  if (!binding) return '微信未绑定';
  if (binding.expired) return '微信登录失效，请重新绑定';
  if (!binding.context || !binding.contextAt) return '请先在微信中给机器人发送一条消息';
  if (config.contextHours && Date.now() - binding.contextAt > config.contextHours * 3_600_000) return '已超过设置的会话使用时限，请在微信中给机器人发一条消息';
  return '';
}
export const wechat = (env: Env) => env.WECHAT.get(env.WECHAT.idFromName('owner'));
export const wechatCall = (env: Env, operation: string, data?: unknown) => wechat(env).fetch('https://wechat.internal/' + operation,
  data === undefined ? undefined : { method: 'POST', body: JSON.stringify(data) });

export class WeChat extends DurableObject<Env> {
  private polling = false;
  private delivering = false;
  private qrBusy = false;

  private async load<T>(key: string) {
    const value = await this.ctx.storage.get<string>(key);
    return value ? await unseal<T>(this.env, 'wechat:' + key, value) : undefined;
  }
  private async save(key: string, value: object) {
    await this.ctx.storage.put(key, await seal(this.env, 'wechat:' + key, value));
  }
  private async update(id: string, patch: Partial<Binding>) {
    return this.ctx.blockConcurrencyWhile(async () => {
      const current = await this.load<Binding>('binding');
      if (current?.id !== id) return false;
      await this.save('binding', { ...current, ...patch });
      return true;
    });
  }

  async fetch(request: Request) {
    try {
      switch (new URL(request.url).pathname) {
        case '/status': {
          const b = await this.load<Binding>('binding');
          const config = await settings(this.env.DB);
          const keepaliveDueAt = b?.contextAt && config.keepaliveHours ? b.contextAt + config.keepaliveHours * 3_600_000 : null;
          const keepaliveSent = Boolean(b?.contextAt && b?.keepaliveSentFor === b.contextAt);
          return json({ bound: !!b, state: !b ? 'unbound' : b.expired ? 'expired' : !config.poll ? 'paused' : b.failure ? 'degraded' : b.lastPoll ? 'bound' : 'waiting',
            boundAt: b?.boundAt, lastPoll: b?.lastPoll, lastMessage: b?.contextAt, pollError: b?.failure,
            pushBlock: contextProblem(b, config), deliveryError: b?.deliveryError,
            keepaliveHours: config.keepaliveHours, keepaliveDueAt, keepaliveSent,
            notifyChannel: config.notifyChannel });
        }
        case '/qr/start': return json(await this.beginLogin());
        case '/qr/status': return json(await this.loginStatus(str((await body(request)).pin, 10)));
        case '/unbind':
          if (this.qrBusy) throw new Problem('二维码请求进行中，请稍后再试', 409);
          await this.ctx.storage.delete(['binding','login']);
          await this.env.DB.batch([
            this.env.DB.prepare("DELETE FROM confirmations WHERE channel LIKE 'wx:%'"),
            this.env.DB.prepare("UPDATE runs SET delivery='blocked',delivery_error='微信绑定已解除' WHERE delivery IN ('pending','sending')"),
            audit(this.env.DB, 'wechat.unbind', '')
          ]);
          return json({ ok: true });
        case '/test': return json(await this.send('ClawTask 微信测试消息', 'clawtask-' + crypto.randomUUID()));
        case '/push': {
          const payload = await body(request, 65_536);
          const runId = str(payload.runId, 80);
          const messages = Array.isArray(payload.messages) ? payload.messages.map(m => str(m, 9000)).filter(Boolean) : [];
          if (!runId || !messages.length) throw new Problem('缺少推送内容');
          const bindingId = (await this.load<Binding>('binding'))?.id;
          for (let i = 0; i < messages.length; i++) {
            const id = 'clawtask-run-' + runId + (messages.length > 1 ? '-' + (i + 1) : '');
            await this.send(messages[i], id, bindingId);
          }
          return json({ ok: true });
        }
        case '/poll': await this.poll(); return json({ ok: true });
        case '/deliver': await this.deliver(); return json({ ok: true });
        default: return json({ error: '找不到操作' }, 404);
      }
    } catch (error) {
      return json({ error: error instanceof Problem || error instanceof ILinkError ? error.message : '微信服务暂不可用，请重试' }, error instanceof Problem ? error.status : 502);
    }
  }

  private async beginLogin() {
    if (this.qrBusy) throw new Problem('二维码请求进行中', 409);
    this.qrBusy = true;
    try {
      const data = await ilink(origin, 'get_bot_qrcode?bot_type=3', { local_token_list: [] });
      const qr = str(data.qrcode, 2048);
      const image = str(data.qrcode_img_content, 16_000);
      if (!qr || !image) throw new Problem('iLink 未返回可用二维码', 502);
      const login: Login = { id: crypto.randomUUID(), qr, base: origin, expires: Date.now() + 5 * minute, state: 'wait' };
      await this.save('login', login);
      return { image, expires: login.expires };
    } finally { this.qrBusy = false; }
  }

  private async loginStatus(pin: string) {
    if (this.qrBusy) return { state: 'busy' };
    this.qrBusy = true;
    try {
      const login = await this.load<Login>('login');
      if (!login || login.expires < Date.now()) return { state: 'expired' };
      if (pin && (!login.state.includes('need_verifycode') || !/^\d{3,8}$/.test(pin))) throw new Problem('请输入微信显示的数字验证码');
      const query = new URLSearchParams({ qrcode: login.qr });
      if (pin) query.set('verify_code', pin);
      let res: Record<string, unknown>;
      try { res = await ilink(login.base, 'get_qrcode_status?' + query.toString(), undefined, undefined, 36_000); }
      catch (error) { if (error instanceof ILinkError) throw error; return { state: login.state }; }
      const state = str(res.status, 80);
      if (state === 'confirmed') {
        const owner = str(res.ilink_user_id, 256), token = str(res.bot_token, 10_000), bot = str(res.ilink_bot_id, 256);
        if (!owner || !token || !bot) throw new Problem('微信未返回完整的所有者凭证，无法安全绑定', 502);
        const binding: Binding = { id: crypto.randomUUID(), owner, token, base: res.baseurl ? ilinkOrigin(res.baseurl) : login.base, cursor: '', boundAt: Date.now() };
        await this.ctx.storage.put('binding', await seal(this.env, 'wechat:binding', binding));
        await this.ctx.storage.delete('login');
        await audit(this.env.DB, 'wechat.bind', '').run();
      } else if (state === 'scaned_but_redirect') {
        await this.save('login', { ...login, base: ilinkOrigin(res.redirect_host), state });
      } else if (state) {
        await this.save('login', { ...login, state });
      }
      return { state: state || 'wait' };
    } finally { this.qrBusy = false; }
  }

  private async send(text: string, id: string, requiredBinding?: string) {
    const config = await settings(this.env.DB);
    const binding = await this.load<Binding>('binding');
    const block = contextProblem(binding, config);
    if (block || !binding || requiredBinding && requiredBinding !== binding.id) throw new Problem(block || '绑定已更换', 409);
    try {
      const result = await ilink(binding.base, 'sendmessage', {
        msg: { from_user_id: '', to_user_id: binding.owner, client_id: id, message_type: 2, message_state: 2,
          context_token: binding.context, item_list: [{ type: 1, text_item: { text: text.slice(0, 7200) } }] }
      }, binding.token);
      if (result.ret !== 0 && !result.message_id) throw new Problem('iLink 返回未确认的发送状态', 502);
      if (binding.deliveryError) await this.update(binding.id, { deliveryError: undefined });
      return { status: 'accepted', messageId: str(result.message_id, 200) || undefined };
    } catch (error) {
      const failure = error instanceof ILinkError ? error.message : '微信发送失败或结果未知';
      await this.update(binding.id, { deliveryError: failure, ...(expired(error) ? { expired: true } : {}) });
      throw new Problem(failure + (expired(error) ? '，请重新绑定' : '，请从微信发一条消息后重试'), 502);
    }
  }

  private async poll() {
    if (this.polling) return;
    this.polling = true;
    try {
      const binding = await this.load<Binding>('binding');
      if (!binding || binding.expired || (binding.nextPoll ?? 0) > Date.now()) return;
      const config = await settings(this.env.DB);
      if (!config.poll || !await reserve(this.env.DB, 'poll', config.polls)) return;
      let response: Record<string, unknown>;
      try { response = await ilink(binding.base, 'getupdates', { get_updates_buf: binding.cursor }, binding.token, 38_000); }
      catch (error) {
        const failures = (binding.failures ?? 0) + 1;
        await this.update(binding.id, { failures, expired: expired(error), nextPoll: Date.now() + Math.min(15, 2 ** Math.min(failures, 4)) * minute,
          failure: error instanceof ILinkError ? error.message : '轮询超时或网络异常，正在退避' });
        return;
      }
      if (!await this.update(binding.id, { lastPoll: Date.now(), failures: 0, nextPoll: 0, failure: undefined })) return;
      const inbound = Array.isArray(response.msgs) ? response.msgs : [];
      // Do not advance the cursor past an unprocessed batch.
      let processed = false;
      for (const raw of inbound) {
        const msg = ownerText(raw, binding.owner);
        if (!msg || !msg.context && !msg.text) continue;
        const id = binding.id + ':' + msg.id;
        const exists = await this.env.DB.prepare('SELECT status FROM inbox WHERE id=?').bind(id).first();
        if (exists) continue;
        if (processed) return;
        let requeued = 0;
        if (msg.context) {
          await this.update(binding.id, { context: msg.context, contextAt: Date.now(), deliveryError: undefined, keepaliveSentFor: undefined });
          const res = await this.env.DB.prepare(
            "UPDATE runs SET delivery='pending',delivery_error=NULL WHERE delivery IN ('failed','blocked') AND scheduled_at>? AND (delivery_error LIKE '%iLink%' OR delivery_error LIKE '%微信%' OR delivery_error LIKE '%会话%')"
          ).bind(Date.now() - 24 * 3_600_000).run();
          requeued = res.meta.changes ?? 0;
          if (requeued > 0) await audit(this.env.DB, 'wechat.auto_redeliver', String(requeued)).run();
        }
        if (!await this.updateStillBound(binding.id)) return;
        const claim = await this.env.DB.prepare("INSERT OR IGNORE INTO inbox VALUES(?,?,'processing')").bind(id, Date.now()).run();
        if (!claim.meta.changes) continue;
        processed = true;
        let status = 'ignored';
        if (msg.text) {
          let reply: string;
          try { reply = await chat(this.env, config, 'wx:' + binding.id, msg.text); }
          catch (error) { reply = error instanceof Problem ? error.message : '任务处理失败，请在管理后台查看'; }
          if (requeued > 0) {
            reply += `\n\n🔁 已自动将最近 ${requeued} 条因断联失败的推送重新加入发送队列。`;
          }
          try { await this.send(reply, 'clawtask-reply-' + id, binding.id); status = 'accepted'; }
          catch { status = 'send_failed'; }
        }
        await this.env.DB.prepare('UPDATE inbox SET status=? WHERE id=?').bind(status, id).run();
      }
      const cursor = str(response.get_updates_buf, 20_000);
      if (cursor) await this.update(binding.id, { cursor });
      if (!processed) {
        const latest = await this.load<Binding>('binding');
        if (latest && latest.id === binding.id && !latest.expired && latest.context && latest.contextAt &&
            !contextProblem(latest, config) &&
            shouldSendKeepalive(latest.contextAt, latest.keepaliveSentFor, config.keepaliveHours, config.timezone)) {
          const sentFor = latest.contextAt;
          await this.update(latest.id, { keepaliveSentFor: sentFor });
          const hours = Math.max(1, Math.floor((Date.now() - sentFor) / 3_600_000));
          const reminder = `🔔 微信通道保活提醒：回个 1 即可续期\n（距上次微信互动已满 ${hours} 小时，防后续推送断联）`;
          try {
            await this.send(reminder, 'clawtask-keepalive-' + sentFor, latest.id);
            await audit(this.env.DB, 'wechat.keepalive', hours + 'h').run();
          } catch {
            // keepaliveSentFor stays marked so an already-expired token won't trigger minute-by-minute retries
          }
        }
      }
    } finally { this.polling = false; }
  }

  private async updateStillBound(id: string) { return (await this.load<Binding>('binding'))?.id === id; }

  private async deliver() {
    if (this.delivering) return;
    this.delivering = true;
    const db = this.env.DB;
    try {
      const run = await db.prepare("SELECT id,title,definition,result,error,delivery_part FROM runs WHERE delivery='pending' ORDER BY scheduled_at LIMIT 1")
        .first<{id:string; title:string; definition:string; result:string | null; error:string | null; delivery_part:number}>();
      await db.prepare("UPDATE runs SET delivery='unknown',delivery_error='发送中断，微信送达状态未知' WHERE delivery='sending' AND delivery_started_at<?")
        .bind(Date.now() - 4 * minute).run();
      if (!run) return;
      const claim = await db.prepare("UPDATE runs SET delivery='sending',delivery_started_at=? WHERE id=? AND delivery='pending'").bind(Date.now(), run.id).run();
      if (!claim.meta.changes) return;
      let state = 'accepted', failure: string | null = null;
      const messages = runMessages(run);
      const bindingId = (await this.load<Binding>('binding'))?.id;
      let index = run.delivery_part;
      try {
        for (; index < messages.length; index++) {
          const id = 'clawtask-run-' + run.id + (messages.length > 1 ? '-' + (index + 1) : '');
          await this.send(messages[index], id, bindingId);
          const saved = await db.prepare("UPDATE runs SET delivery_part=? WHERE id=? AND delivery='sending'").bind(index + 1, run.id).run();
          if (!saved.meta.changes) return;
        }
      } catch (error) {
        state = error instanceof Problem && error.status === 409 ? 'blocked' : 'failed';
        failure = (messages.length > 1 ? '第 ' + (index + 1) + '/' + messages.length + ' 条：' : '') + (error instanceof Problem ? error.message : '发送状态未知');
      }
      await db.prepare("UPDATE runs SET delivery=?,delivery_error=? WHERE id=? AND delivery IN ('sending','unknown')").bind(state, failure, run.id).run();
    } finally { this.delivering = false; }
  }
}
