import { audit, body, dict, equal, json, minute, Problem, publicUrl, readText, remote, reserve, seal, settings, str, unseal } from './core.ts';
import type { Env, Settings } from './core.ts';
import { chat } from './chat.ts';
import { runMessages } from './tasks.ts';

const TG_SETTINGS_KEY = 'telegram_config';
const TG_TOKEN_REGEX = /^\d{5,20}:[A-Za-z0-9_-]{20,128}$/;
const BIND_CODE_TTL = 30 * minute;

export interface TelegramState {
  token: string;
  botId: number;
  botUsername: string;
  botName: string;
  webhookSecret: string;
  webhookUrl: string;
  chatId?: string;
  ownerName?: string;
  boundAt?: number;
  bindCode?: string;
  bindCodeExpires?: number;
  lastMessageAt?: number;
  lastDeliveryAt?: number;
  deliveryError?: string;
}

class TelegramApiError extends Error {
  constructor(readonly status: number, readonly description: string) {
    super(telegramErrorHint(status, description));
  }
}

function telegramErrorHint(status: number, description: string): string {
  const desc = str(description, 220);
  if (status === 401) return 'Telegram Bot Token 无效，请核对 @BotFather 生成的 Token';
  if (status === 403 && /blocked/i.test(desc)) return '你已在 Telegram 中停用或拉黑了机器人，请重新点开机器人发送 /start';
  if (status === 400 && /chat not found/i.test(desc)) return '找不到绑定的 Telegram 会话，请在机器人对话中重新完成绑定';
  if (status === 429) return 'Telegram 发送频率受限，请稍后重试';
  return 'Telegram 接口错误' + (desc ? '：' + desc : '（HTTP ' + status + '）');
}

function randomHex(byteCount: number): string {
  return Array.from(crypto.getRandomValues(new Uint8Array(byteCount)), b => b.toString(16).padStart(2, '0')).join('');
}

function newBindCode(): { bindCode: string; bindCodeExpires: number } {
  return { bindCode: randomHex(4).toUpperCase(), bindCodeExpires: Date.now() + BIND_CODE_TTL };
}

export function splitTelegramText(text: string, maxLen = 3900): string[] {
  const clean = text.trim();
  if (!clean) return [];
  if (clean.length <= maxLen) return [clean];
  const chunks: string[] = [];
  let rest = clean;
  while (rest.length > maxLen) {
    let cut = rest.lastIndexOf('\n\n', maxLen);
    if (cut < maxLen * 0.45) cut = rest.lastIndexOf('\n', maxLen);
    if (cut < maxLen * 0.45) cut = maxLen;
    chunks.push(rest.slice(0, cut).trim());
    rest = rest.slice(cut).trim();
  }
  if (rest) chunks.push(rest);
  return chunks.filter(Boolean);
}

async function tgCall(token: string, method: string, payload?: Record<string, unknown>, timeout = 12_000): Promise<Record<string, unknown>> {
  const url = new URL('https://api.telegram.org/bot' + token + '/' + method);
  let res: Response;
  let raw: string;
  try {
    res = await remote(url, {
      method: payload ? 'POST' : 'GET',
      headers: payload ? { 'Content-Type': 'application/json', Accept: 'application/json' } : { Accept: 'application/json' },
      ...(payload ? { body: JSON.stringify(payload) } : {})
    }, timeout);
    raw = await readText(res.body, 128_000);
  } catch (error) {
    if (error instanceof Problem) throw error;
    throw new Problem('连接 Telegram 接口超时或网络异常', 502);
  }
  let parsed: Record<string, unknown> = {};
  try { parsed = dict(JSON.parse(raw)); } catch { /* handled below */ }
  if (!res.ok || parsed.ok !== true) {
    throw new TelegramApiError(res.status, str(parsed.description, 220) || 'HTTP ' + res.status);
  }
  return parsed;
}

export async function loadTelegram(env: Env): Promise<TelegramState | null> {
  const sealed = await env.DB.prepare('SELECT value FROM settings WHERE key=?').bind(TG_SETTINGS_KEY).first<string>('value');
  if (!sealed) return null;
  try { return await unseal<TelegramState>(env, TG_SETTINGS_KEY, sealed); }
  catch { return null; }
}

export async function saveTelegram(env: Env, state: TelegramState) {
  const sealed = await seal(env, TG_SETTINGS_KEY, state);
  await env.DB.prepare('INSERT INTO settings VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value')
    .bind(TG_SETTINGS_KEY, sealed).run();
}

export function formatTelegramStatus(state: TelegramState | null, config: Settings) {
  const hasCode = Boolean(state?.bindCode && state.bindCodeExpires && state.bindCodeExpires > Date.now());
  return {
    configured: Boolean(state),
    bound: Boolean(state?.chatId),
    state: !state ? 'unbound' : !state.chatId ? 'waiting' : state.deliveryError ? 'degraded' : 'bound',
    botUsername: state?.botUsername ?? '',
    botName: state?.botName ?? '',
    ownerName: state?.ownerName ?? '',
    boundAt: state?.boundAt ?? null,
    lastMessage: state?.lastMessageAt ?? null,
    lastDelivery: state?.lastDeliveryAt ?? null,
    deliveryError: state?.deliveryError ?? '',
    webhookUrl: state?.webhookUrl ?? '',
    bindCode: hasCode ? state!.bindCode! : '',
    bindCodeExpires: hasCode ? state!.bindCodeExpires! : null,
    deepLink: hasCode && state?.botUsername ? `https://t.me/${state.botUsername}?start=${state.bindCode}` : '',
    notifyChannel: config.notifyChannel
  };
}

export async function telegramStatus(env: Env, config: Settings) {
  const state = await loadTelegram(env);
  return formatTelegramStatus(state, config);
}

export async function setupTelegram(env: Env, config: Settings, rawToken: string, origin: string) {
  const existing = await loadTelegram(env);
  const token = str(rawToken, 200) || existing?.token || '';
  if (!TG_TOKEN_REGEX.test(token)) throw new Problem('请输入有效的 Telegram Bot Token（格式如 123456:ABC...）');

  let webhookUrl: string;
  try {
    webhookUrl = publicUrl(origin.replace(/\/+$/, '') + '/api/telegram/webhook').href;
  } catch {
    throw new Problem('注册 Telegram Webhook 需要通过部署后的公开 HTTPS 域名访问管理后台');
  }

  let me: Record<string, unknown>;
  try {
    me = dict((await tgCall(token, 'getMe')).result);
  } catch (error) {
    throw new Problem(error instanceof TelegramApiError || error instanceof Problem ? error.message : '校验 Bot Token 失败', 502);
  }
  const botId = typeof me.id === 'number' ? me.id : Number(me.id);
  const botUsername = str(me.username, 120);
  const botName = str(me.first_name, 120) || botUsername || 'ClawTask Bot';
  if (!Number.isFinite(botId) || !botUsername) throw new Problem('Telegram 未返回有效的机器人信息', 502);

  const webhookSecret = randomHex(32);
  try {
    await tgCall(token, 'setWebhook', {
      url: webhookUrl,
      secret_token: webhookSecret,
      allowed_updates: ['message'],
      drop_pending_updates: true
    });
  } catch (error) {
    throw new Problem(error instanceof TelegramApiError || error instanceof Problem ? error.message : '注册 Telegram Webhook 失败', 502);
  }

  // Best-effort native command menu in Telegram client
  await tgCall(token, 'setMyCommands', {
    commands: [
      { command: 'tasks', description: '查看所有定时任务' },
      { command: 'test', description: '测试机器人连通性' },
      { command: 'help', description: '查看使用示例' }
    ]
  }).catch(() => {});

  const sameBot = existing?.botId === botId;
  const code = sameBot && existing?.chatId ? {} : newBindCode();
  const nextState: TelegramState = {
    token,
    botId,
    botUsername,
    botName,
    webhookSecret,
    webhookUrl,
    ...(sameBot && existing?.chatId ? {
      chatId: existing.chatId,
      ownerName: existing.ownerName,
      boundAt: existing.boundAt,
      lastMessageAt: existing.lastMessageAt,
      lastDeliveryAt: existing.lastDeliveryAt
    } : {}),
    ...code
  };
  await saveTelegram(env, nextState);
  await audit(env.DB, 'telegram.setup', '@' + botUsername).run();
  return formatTelegramStatus(nextState, config);
}

export async function regenerateTelegramBindCode(env: Env, config: Settings) {
  const existing = await loadTelegram(env);
  if (!existing) throw new Problem('请先配置 Telegram Bot Token');
  const updated: TelegramState = { ...existing, ...newBindCode() };
  await saveTelegram(env, updated);
  return formatTelegramStatus(updated, config);
}

export async function unbindTelegram(env: Env) {
  const existing = await loadTelegram(env);
  if (existing?.token) {
    await tgCall(existing.token, 'deleteWebhook', { drop_pending_updates: true }).catch(() => {});
  }
  await env.DB.batch([
    env.DB.prepare('DELETE FROM settings WHERE key=?').bind(TG_SETTINGS_KEY),
    env.DB.prepare("DELETE FROM confirmations WHERE channel LIKE 'tg:%'"),
    audit(env.DB, 'telegram.unbind', existing?.botUsername ? '@' + existing.botUsername : '')
  ]);
  return { ok: true };
}

export async function sendTelegramText(token: string, chatId: string, text: string) {
  const chunks = splitTelegramText(text);
  for (const chunk of chunks) {
    await tgCall(token, 'sendMessage', {
      chat_id: chatId,
      text: chunk,
      link_preview_options: { is_disabled: true }
    });
  }
}

export async function testTelegram(env: Env) {
  if (!await reserve(env.DB, 'telegram_test', 15)) throw new Problem('今日 Telegram 测试次数已用完', 429);
  const state = await loadTelegram(env);
  if (!state) throw new Problem('Telegram 机器人尚未配置', 409);
  if (!state.chatId) throw new Problem('请先在 Telegram 中点击一键绑定链接或发送绑定码完成所有者绑定', 409);
  try {
    await sendTelegramText(
      state.token,
      state.chatId,
      '✅ ClawTask Telegram 测试消息\n\n双向对话与推送通道已连通，永久在线无需手动续期。'
    );
    await saveTelegram(env, { ...state, lastDeliveryAt: Date.now(), deliveryError: undefined });
    return { status: 'accepted' };
  } catch (error) {
    const msg = error instanceof TelegramApiError || error instanceof Problem ? error.message : 'Telegram 发送失败';
    await saveTelegram(env, { ...state, deliveryError: msg });
    throw new Problem(msg, 502);
  }
}

function ownerDisplayName(from: Record<string, unknown>): string {
  const name = [str(from.first_name, 60), str(from.last_name, 60)].filter(Boolean).join(' ');
  const username = str(from.username, 60);
  if (name && username) return `${name} (@${username})`;
  return username ? '@' + username : name || 'Telegram 用户';
}

export async function handleTelegramWebhook(request: Request, env: Env, ctx?: ExecutionContext): Promise<Response> {
  const state = await loadTelegram(env);
  if (!state) return json({ error: 'Telegram 未配置' }, 404);
  const secretHeader = request.headers.get('X-Telegram-Bot-Api-Secret-Token') ?? '';
  if (!secretHeader || !await equal(secretHeader, state.webhookSecret)) {
    return json({ error: 'Forbidden' }, 403);
  }

  let update: Record<string, unknown>;
  try { update = await body(request, 65_536); }
  catch { return json({ ok: true }); }

  const updateId = typeof update.update_id === 'number' || typeof update.update_id === 'string' ? String(update.update_id) : '';
  const message = dict(update.message);
  const chatObj = dict(message.chat);
  const from = dict(message.from);
  if (!updateId || chatObj.type !== 'private' || from.is_bot === true) return json({ ok: true });

  const chatId = chatObj.id !== undefined && chatObj.id !== null ? String(chatObj.id) : '';
  const text = str(message.text, 2000);
  if (!chatId || !text) return json({ ok: true });

  const inboxId = 'tg:' + state.botId + ':' + updateId;
  const claim = await env.DB.prepare("INSERT OR IGNORE INTO inbox VALUES(?,?,'processing')").bind(inboxId, Date.now()).run();
  if (!claim.meta.changes) return json({ ok: true });

  const bindMatch = /^\/(?:start|bind)(?:@\w+)?\s+([A-Za-z0-9]{6,16})$/i.exec(text);
  if (bindMatch) {
    const code = bindMatch[1].toUpperCase();
    const valid = Boolean(state.bindCode && state.bindCodeExpires && Date.now() < state.bindCodeExpires && await equal(code, state.bindCode));
    if (valid) {
      const ownerName = ownerDisplayName(from);
      await saveTelegram(env, {
        ...state,
        chatId,
        ownerName,
        boundAt: Date.now(),
        lastMessageAt: Date.now(),
        bindCode: undefined,
        bindCodeExpires: undefined,
        deliveryError: undefined
      });
      await audit(env.DB, 'telegram.bind', ownerName).run();
      const welcome =
        '✅ Telegram 所有者绑定成功！\n\n' +
        '通道永久有效，无需手动续期。你现在可以直接发自然语言创建、修改或查询任务。\n' +
        '💡 记得在网页后台「Telegram 连接」中将推送通道切换为「仅 Telegram」或「微信 + Telegram 双推」。';
      let status = 'accepted';
      try { await sendTelegramText(state.token, chatId, welcome); } catch { status = 'send_failed'; }
      await env.DB.prepare('UPDATE inbox SET status=? WHERE id=?').bind(status, inboxId).run();
      return json({ ok: true });
    }
    if (!state.chatId || state.chatId === chatId) {
      try {
        await sendTelegramText(state.token, chatId, '⚠️ 绑定码无效或已过期，请在 ClawTask 管理后台「Telegram 连接」页面重新生成绑定链接。');
      } catch { /* ignore */ }
    }
    await env.DB.prepare("UPDATE inbox SET status='ignored' WHERE id=?").bind(inboxId).run();
    return json({ ok: true });
  }

  if (!state.chatId) {
    if (/^\/start(?:@\w+)?$/i.test(text)) {
      await sendTelegramText(
        state.token,
        chatId,
        '👋 你好！请在 ClawTask 管理后台「Telegram 连接」页面点击「打开 Telegram 一键绑定」，或发送后台生成的 /bind 绑定码完成绑定。'
      ).catch(() => {});
    }
    await env.DB.prepare("UPDATE inbox SET status='ignored' WHERE id=?").bind(inboxId).run();
    return json({ ok: true });
  }

  // Strictly ignore messages from non-owners
  if (chatId !== state.chatId) {
    await env.DB.prepare("UPDATE inbox SET status='ignored' WHERE id=?").bind(inboxId).run();
    return json({ ok: true });
  }

  const processOwnerMessage = async () => {
    await saveTelegram(env, { ...state, lastMessageAt: Date.now(), deliveryError: undefined });
    let reply: string;
    if (/^\/(?:start|help)(?:@\w+)?$/i.test(text)) {
      reply =
        '👋 ClawTask Telegram 助手已就绪（永久在线，无需续期）\n\n' +
        '你可以直接用自然语言发消息，例如：\n' +
        '• 目前有什么任务\n' +
        '• 每天早上 8 点总结最新 AI 新闻\n' +
        '• 15 分钟后提醒我喝水\n' +
        '• 看一下有什么新通知\n\n' +
        '快捷命令：/tasks 查看任务 · /test 测试连通';
    } else {
      await tgCall(state.token, 'sendChatAction', { chat_id: chatId, action: 'typing' }, 5_000).catch(() => {});
      const config = await settings(env.DB);
      try { reply = await chat(env, config, 'tg:' + state.botId, text); }
      catch (error) { reply = error instanceof Problem ? error.message : '任务处理失败，请在管理后台查看'; }
    }
    let status = 'accepted';
    try { await sendTelegramText(state.token, chatId, reply); }
    catch { status = 'send_failed'; }
    await env.DB.prepare('UPDATE inbox SET status=? WHERE id=?').bind(status, inboxId).run();
  };

  if (ctx?.waitUntil) {
    ctx.waitUntil(processOwnerMessage());
  } else {
    await processOwnerMessage();
  }
  return json({ ok: true });
}

export type WeChatPushFn = (runId: string, messages: string[]) => Promise<{ ok: boolean; blocked: boolean; error: string }>;

async function pushTelegramRun(env: Env, messages: string[]): Promise<{ ok: boolean; blocked: boolean; error: string }> {
  const state = await loadTelegram(env);
  if (!state) return { ok: false, blocked: true, error: 'Telegram 未配置' };
  if (!state.chatId) return { ok: false, blocked: true, error: 'Telegram 尚未完成所有者绑定' };
  try {
    for (const msg of messages) {
      await sendTelegramText(state.token, state.chatId, msg);
    }
    await saveTelegram(env, { ...state, lastDeliveryAt: Date.now(), deliveryError: undefined });
    return { ok: true, blocked: false, error: '' };
  } catch (error) {
    const err = error instanceof TelegramApiError || error instanceof Problem ? error.message : 'Telegram 推送失败';
    await saveTelegram(env, { ...state, deliveryError: err });
    return { ok: false, blocked: false, error: err };
  }
}

export async function deliverTelegramOrBoth(env: Env, config: Settings, pushWeChat?: WeChatPushFn) {
  const db = env.DB;
  const run = await db.prepare("SELECT id,title,definition,result,error,delivery_part FROM runs WHERE delivery='pending' ORDER BY scheduled_at LIMIT 1")
    .first<{ id: string; title: string; definition: string; result: string | null; error: string | null; delivery_part: number }>();
  await db.prepare("UPDATE runs SET delivery='unknown',delivery_error='发送中断，送达状态未知' WHERE delivery='sending' AND delivery_started_at<?")
    .bind(Date.now() - 4 * minute).run();
  if (!run) return;
  const claim = await db.prepare("UPDATE runs SET delivery='sending',delivery_started_at=? WHERE id=? AND delivery='pending'").bind(Date.now(), run.id).run();
  if (!claim.meta.changes) return;

  const messages = runMessages(run);
  let finalState = 'accepted';
  let finalError: string | null = null;

  if (config.notifyChannel === 'telegram') {
    const tg = await pushTelegramRun(env, messages);
    if (!tg.ok) {
      finalState = tg.blocked ? 'blocked' : 'failed';
      finalError = tg.error;
    }
  } else {
    // 'both': send to Telegram and WeChat independently so one channel's expiry never blocks the other
    const [tg, wx] = await Promise.all([
      pushTelegramRun(env, messages),
      pushWeChat ? pushWeChat(run.id, messages) : Promise.resolve({ ok: false, blocked: true, error: '微信推送服务未连接' })
    ]);
    if (tg.ok && wx.ok) {
      finalState = 'accepted';
      finalError = null;
    } else if (tg.ok && !wx.ok) {
      finalState = 'accepted';
      finalError = 'Telegram 已送达；微信未送达：' + wx.error;
    } else if (!tg.ok && wx.ok) {
      finalState = 'accepted';
      finalError = '微信已送达；Telegram 未送达：' + tg.error;
    } else {
      finalState = tg.blocked && wx.blocked ? 'blocked' : 'failed';
      finalError = `Telegram：${tg.error}；微信：${wx.error}`;
    }
  }

  await db.prepare("UPDATE runs SET delivery=?,delivery_error=? WHERE id=? AND delivery IN ('sending','unknown')")
    .bind(finalState, finalError, run.id).run();
}
