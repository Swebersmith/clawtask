import { CronExpressionParser } from 'cron-parser';

export interface Env {
  DB: D1Database;
  AI: Ai;
  WECHAT: DurableObjectNamespace;
  ASSETS: Fetcher;
  ADMIN_PASSWORD?: string;
  DATA_KEY?: string;
}

export class Problem extends Error {
  constructor(message: string, readonly status = 400) { super(message); }
}

export const json = (data: unknown, status = 200) => Response.json(data, { status, headers: { 'Cache-Control': 'no-store' } });
export const dict = (value: unknown): Record<string, unknown> =>
  value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {};
export const str = (value: unknown, max = 500) => typeof value === 'string' ? value.trim().slice(0, max) : '';
export const int = (value: unknown, low: number, high: number, fallback: number) =>
  typeof value === 'number' && Number.isInteger(value) && value >= low && value <= high ? value : fallback;
export const day = () => new Date().toISOString().slice(0, 10);
export const minute = 60_000;
export const newsFeed = 'https://www.theverge.com/rss/ai-artificial-intelligence/index.xml';
export const societyFeed = 'https://feeds.bbci.co.uk/news/world/rss.xml';
export const engineeringFeed = 'https://spectrum.ieee.org/feeds/topic/robotics.rss';

export function summaryFeeds(topic: string) {
  const sources = [];
  if (/社会|时事|要闻|新闻热点|热点事件|world news/i.test(topic)) sources.push(societyFeed);
  if (/\bai\b|人工智能|大模型/i.test(topic)) sources.push(newsFeed);
  if (/机械|工程|制造|机器人|automation|robotics/i.test(topic)) sources.push(engineeringFeed);
  return sources.length ? sources : [newsFeed];
}

export type NotifyChannel = 'wechat' | 'telegram' | 'both';

export interface Settings {
  timezone: string;
  model: string;
  provider: 'workers' | 'custom';
  baseUrl: string;
  maxTokens: number;
  temperature: number;
  system: string;
  hosts: string[];
  searchUrl: string;
  webSearch: boolean;
  memory: boolean;
  poll: boolean;
  notifyChannel: NotifyChannel;
  runs: number;
  calls: number;
  polls: number;
  contextHours: number;
  keepaliveHours: number;
}
const defaults: Settings = {
  timezone: 'Asia/Shanghai', model: '@cf/meta/llama-3.3-70b-instruct-fp8-fast', provider: 'workers', baseUrl: '',
  maxTokens: 768, temperature: 0.2, system: '', hosts: [], searchUrl: '', webSearch: true, memory: true, poll: true,
  notifyChannel: 'wechat', runs: 300, calls: 25, polls: 1440, contextHours: 0, keepaliveHours: 48
};

export function timezone(value: unknown) {
  try { return new Intl.DateTimeFormat('en', { timeZone: str(value, 80) }).resolvedOptions().timeZone; }
  catch { throw new Problem('时区无效，请填写 IANA 时区'); }
}

export async function settings(db: D1Database): Promise<Settings> {
  const value = await db.prepare("SELECT value FROM settings WHERE key='config'").first<string>('value');
  return { ...defaults, ...(value ? JSON.parse(value) : {}) };
}

export function publicUrl(input: unknown): URL {
  try {
    const url = new URL(str(input, 2000));
    const host = url.hostname;
    if (url.protocol !== 'https:' || url.port || url.username || url.password || url.hash ||
        !/^(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)+[a-z][a-z0-9-]*$/i.test(host) ||
        /\.(?:local|localhost|internal|test|invalid|example|onion|arpa)$/i.test(host)) throw Error();
    return url;
  } catch { throw new Problem('需要使用公开域名的 HTTPS 地址，且不得包含凭证、片段或自定义端口'); }
}

export const builtinHosts = ['api.github.com', 'www.theverge.com', 'venturebeat.com', 'techcrunch.com', 'haobit.top'] as const;
const builtin = new Set<string>(builtinHosts);
const builtinFeeds = new Set([societyFeed, engineeringFeed]);
export function isUrlAllowed(url: URL, config: Settings) {
  return builtin.has(url.hostname) || builtinFeeds.has(url.href) || config.hosts.includes(url.hostname);
}
export function allowedUrl(value: unknown, config: Settings) {
  const url = publicUrl(value);
  if (!isUrlAllowed(url, config)) throw new Problem('请先在设置中批准该域名：' + url.hostname);
  return url;
}

export function normalizeHost(input: unknown): string {
  const raw = str(input, 2000);
  if (!raw) throw new Problem('请填写完整域名');
  const candidate = /^https?:\/\//i.test(raw) ? raw : 'https://' + raw.replace(/^\/+/, '');
  const url = publicUrl(candidate);
  if (!/^https?:\/\//i.test(raw) && !/^[\w.-]+(?:\/.*)?$/.test(raw)) throw new Problem('请填写完整域名');
  return url.hostname.toLowerCase();
}

export function editSettings(input: unknown, old: Settings): Settings {
  const v = dict(input);
  const result = { ...old, ...Object.fromEntries(Object.entries(v).filter(([key]) => key in old)) } as Settings;
  result.timezone = timezone(result.timezone);
  result.model = str(result.model, 160);
  result.baseUrl = str(result.baseUrl, 2000);
  result.searchUrl = str(result.searchUrl, 2000);
  if (!['workers', 'custom'].includes(result.provider) || !result.model) throw new Problem('请指定有效模型');
  if (result.provider === 'workers' && !/^@(cf|hf)\/[\w./-]+$/.test(result.model)) throw new Problem('Workers AI 模型名称无效');
  if (result.baseUrl && publicUrl(result.baseUrl).search) throw new Problem('模型 Base URL 不接受查询参数');
  if (result.provider === 'custom') publicUrl(result.baseUrl);
  if (result.searchUrl) publicUrl(result.searchUrl);
  if (!Array.isArray(result.hosts) || result.hosts.length > 30) throw new Problem('最多批准 30 个域名');
  result.hosts = [...new Set(result.hosts.map(host => normalizeHost(host)))];
  if (typeof result.memory !== 'boolean' || typeof result.poll !== 'boolean' || typeof result.webSearch !== 'boolean') throw new Problem('无效的开关配置');
  if (!['wechat', 'telegram', 'both'].includes(result.notifyChannel)) throw new Problem('无效的推送通道配置');
  result.system = str(result.system, 1200);
  result.temperature = typeof result.temperature === 'number' && result.temperature >= 0 && result.temperature <= 2 ? result.temperature : old.temperature;
  for (const [name, lower, upper] of [
    ['runs', 0, 1440], ['calls', 0, 5000], ['polls', 0, 1440], ['maxTokens', 128, 4096], ['contextHours', 0, 720], ['keepaliveHours', 0, 168]
  ] as const) result[name] = int(result[name], lower, upper, old[name]);
  return result;
}

export async function reserve(db: D1Database, kind: string, limit: number) {
  if (!limit) return false;
  const result = await db.prepare('INSERT INTO usage VALUES(?,?,1) ON CONFLICT(day,kind) DO UPDATE SET count=count+1 WHERE count < ?')
    .bind(day(), kind, limit).run();
  return result.meta.changes > 0;
}

export function audit(db: D1Database, action: string, detail: string) {
  return db.prepare('INSERT INTO audit(time,action,detail) VALUES(?,?,?)').bind(Date.now(), action, detail.slice(0, 240));
}

const encode = (value: Uint8Array) => btoa(String.fromCharCode(...value));
const decode = (value: string) => Uint8Array.from(atob(value), c => c.charCodeAt(0));
const bytes = (value: string) => new TextEncoder().encode(value);

function keyBytes(env: Env) {
  if (!env.DATA_KEY || !/^[0-9a-f]{64}$/i.test(env.DATA_KEY)) throw new Problem('请在 Cloudflare 配置 DATA_KEY Secret', 503);
  return Uint8Array.from(env.DATA_KEY.match(/../g)!, h => parseInt(h, 16));
}

export async function seal(env: Env, label: string, value: unknown) {
  const key = await crypto.subtle.importKey('raw', keyBytes(env), 'AES-GCM', false, ['encrypt']);
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const data = await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: bytes(label) }, key, bytes(JSON.stringify(value)));
  return encode(iv) + '.' + encode(new Uint8Array(data));
}
export async function unseal<T>(env: Env, label: string, value: string): Promise<T> {
  const [iv, data] = value.split('.');
  const key = await crypto.subtle.importKey('raw', keyBytes(env), 'AES-GCM', false, ['decrypt']);
  const plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: decode(iv), additionalData: bytes(label) }, key, decode(data));
  return JSON.parse(new TextDecoder().decode(plain));
}
export function secretStatus(env: Env) {
  return { passwordConfigured: Boolean(env.ADMIN_PASSWORD), dataKeyConfigured: /^[0-9a-f]{64}$/i.test(env.DATA_KEY ?? '') };
}

export function secretIssue(env: Env) {
  const { passwordConfigured, dataKeyConfigured } = secretStatus(env);
  if (!passwordConfigured) return '请在 Cloudflare 设置非空的 ADMIN_PASSWORD';
  if (!dataKeyConfigured) return '请在 Cloudflare 设置由 64 个十六进制字符组成的 DATA_KEY';
  return null;
}

export async function sessionSignature(env: Env, value: string) {
  const key = await crypto.subtle.importKey('raw', keyBytes(env), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return encode(new Uint8Array(await crypto.subtle.sign('HMAC', key, bytes('session:' + env.ADMIN_PASSWORD + ':' + value))));
}
export async function equal(a: string, b: string) {
  const [left, right] = await Promise.all([crypto.subtle.digest('SHA-256', bytes(a)), crypto.subtle.digest('SHA-256', bytes(b))]);
  const x = new Uint8Array(left);
  const y = new Uint8Array(right);
  return x.reduce((diff, byte, i) => diff | (byte ^ y[i]), 0) === 0;
}

export async function readText(body: ReadableStream<Uint8Array> | null, max: number) {
  if (!body) return '';
  const reader = body.getReader();
  try {
    let size = 0;
    const decoder = new TextDecoder();
    let text = '';
    for (;;) {
      const { value, done } = await reader.read();
      if (done) return text + decoder.decode();
      size += value.byteLength;
      if (size > max) throw new Problem('响应或请求超过大小限制', 413);
      text += decoder.decode(value, { stream: true });
    }
  } finally { void reader.cancel().catch(() => {}); }
}

export async function body(request: Request, max = 32_768) {
  try { return dict(JSON.parse(await readText(request.body, max))); }
  catch (error) { if (error instanceof Problem) throw error; throw new Problem('无效的 JSON'); }
}

export async function remote(url: URL, init: RequestInit = {}, ms = 6_000) {
  const response = await fetch(url, { ...init, redirect: 'manual', cache: 'no-store', signal: AbortSignal.timeout(ms) });
  if (response.status >= 300 && response.status < 400) {
    void response.body?.cancel().catch(() => {});
    throw new Problem('来源要求重定向，请使用最终 HTTPS 地址', 502);
  }
  return response;
}

export interface Schedule { type: 'once' | 'interval' | 'cron'; at?: number; minutes?: number; expression?: string; timezone: string }
export const taskTypes = ['reminder', 'ai', 'website', 'rss', 'github', 'github-search', 'api', 'summary', 'haobit'] as const;
export type TaskType = typeof taskTypes[number];
export const taskTypeLabels: Record<TaskType, string> = {
  reminder: '定时提醒',
  ai: 'AI 智能任务',
  summary: 'AI 资讯总结',
  haobit: 'HaoBIT 通知',
  website: '网站监控',
  rss: 'RSS 订阅',
  github: 'GitHub 发布',
  'github-search': 'GitHub 搜索',
  api: 'API 条件监控'
};
export interface Definition {
  title: string;
  type: TaskType;
  schedule: Schedule;
  params: {
    text: string;
    reminder?: string;
    urls: string[];
    repo: string;
    query: string;
    path: string;
    operator: string;
    value: string;
    sources?: string[];
    keywords?: string;
    aiExtract?: boolean;
  };
  notify: boolean;
  retries: number;
}

export function formatLocalTime(ts: number | null | undefined, tz: string) {
  if (!ts) return '无';
  return new Intl.DateTimeFormat('zh-CN', { dateStyle: 'medium', timeStyle: 'short', timeZone: tz }).format(ts);
}

const weekdayLabels: Record<string, string> = { '0': '周日', '7': '周日', '1': '周一', '2': '周二', '3': '周三', '4': '周四', '5': '周五', '6': '周六' };
export function describeSchedule(s: Schedule): string {
  if (s.type === 'once') return '单次 · ' + formatLocalTime(s.at, s.timezone);
  if (s.type === 'interval') {
    const m = s.minutes ?? 30;
    if (m % 1440 === 0) return '每 ' + (m / 1440) + ' 天';
    if (m % 60 === 0) return '每 ' + (m / 60) + ' 小时';
    return '每 ' + m + ' 分钟';
  }
  const parts = (s.expression ?? '').trim().split(/\s+/);
  if (parts.length === 5 && /^\d+$/.test(parts[0]) && /^\d+$/.test(parts[1])) {
    const clock = parts[1].padStart(2, '0') + ':' + parts[0].padStart(2, '0');
    if (parts[2] === '*' && parts[3] === '*' && parts[4] === '*') return '每天 ' + clock;
    if (parts[2] === '*' && parts[3] === '*' && parts[4] === '1-5') return '每个工作日 ' + clock;
    if (parts[2] === '*' && parts[3] === '*' && (parts[4] === '0,6' || parts[4] === '6,0')) return '每周末 ' + clock;
    if (parts[2] === '*' && parts[3] === '*' && weekdayLabels[parts[4]]) return '每' + weekdayLabels[parts[4]] + ' ' + clock;
    if (/^\d+$/.test(parts[2]) && parts[3] === '*' && parts[4] === '*') return '每月 ' + parts[2] + ' 日 ' + clock;
  }
  return 'Cron · ' + (s.expression ?? '');
}

export function nextRun(s: Schedule, after: number): number | null {
  if (s.type === 'once') return s.at! > after ? s.at! : null;
  if (s.type === 'interval') return after + s.minutes! * minute;
  try { return CronExpressionParser.parse(s.expression!, { currentDate: after, tz: s.timezone }).next().getTime(); }
  catch { throw new Problem('Cron 表达式无效，或找不到下次执行时间'); }
}

export function shouldSendKeepalive(
  contextAt: number | undefined,
  keepaliveSentFor: number | undefined,
  keepaliveHours: number,
  tz: string,
  now = Date.now()
): boolean {
  if (!contextAt || !keepaliveHours || keepaliveSentFor === contextAt) return false;
  const elapsedMs = now - contextAt;
  if (elapsedMs < keepaliveHours * 3_600_000) return false;
  // Urgent fallback: if overdue by 12h+, send even outside waking hours to avoid missing expiry
  if (elapsedMs >= (keepaliveHours + 12) * 3_600_000) return true;
  try {
    const hourPart = new Intl.DateTimeFormat('en', { timeZone: tz, hour: 'numeric', hourCycle: 'h23' })
      .formatToParts(now)
      .find(part => part.type === 'hour')?.value;
    const hour = Number(hourPart);
    return Number.isFinite(hour) ? hour >= 8 && hour < 23 : true;
  } catch {
    return true;
  }
}

export function definition(input: unknown, config: Settings): Definition {
  const raw = dict(input), schedule = dict(raw.schedule), params = dict(raw.params);
  const title = str(raw.title, 100);
  const type = raw.type as TaskType;
  if (!title || !(taskTypes as readonly string[]).includes(type)) throw new Problem('请提供任务名称和受支持的任务类型');
  const tz = schedule.timezone ? timezone(schedule.timezone) : config.timezone;
  const s: Schedule = { type: schedule.type as Schedule['type'], timezone: tz };
  if (s.type === 'once') {
    const delay = typeof schedule.delayMinutes === 'number' ? schedule.delayMinutes : typeof schedule.inMinutes === 'number' ? schedule.inMinutes : NaN;
    if (Number.isFinite(delay) && delay >= 1 && delay <= 525600) {
      s.at = Date.now() + Math.round(delay) * minute;
    } else {
      const at = schedule.at;
      s.at = typeof at === 'number' ? at : /(?:Z|[+-]\d\d:\d\d)$/i.test(str(at)) ? Date.parse(str(at)) : NaN;
      if (!Number.isFinite(s.at) || s.at < 0 || s.at > 4_102_444_800_000) throw new Problem('单次时间必须包含时区偏移');
    }
  } else if (s.type === 'interval') {
    s.minutes = int(schedule.minutes, 5, 525600, 0);
    if (!s.minutes) throw new Problem('时间间隔至少 5 分钟');
  } else if (s.type === 'cron') {
    s.expression = str(schedule.expression, 100);
    if (s.expression.split(/\s+/).length !== 5 || !/^[\w ,*/#?-]+$/.test(s.expression) || /[Hh]/.test(s.expression.replace(/THU/gi, ''))) throw new Problem('请输入确定性的五字段 Cron 表达式');
    nextRun(s, Date.now());
  } else throw new Problem('未知时间计划');
  const rawSources = Array.isArray(params.sources)
    ? [...new Set(params.sources.map(item => str(item, 40)).filter(Boolean))].slice(0, 30)
    : [];
  const p = {
    text: str(params.text, type === 'ai' ? 1600 : 800),
    reminder: type === 'summary' ? str(params.reminder, 800) : '',
    urls: Array.isArray(params.urls) ? params.urls.slice(0, 3).map(url => allowedUrl(url, config).href) : [],
    repo: str(params.repo, 150), query: str(params.query, 200), path: str(params.path, 160),
    operator: str(params.operator, 20) || 'change', value: str(params.value, 200),
    ...(type === 'haobit' ? {
      sources: rawSources,
      keywords: str(params.keywords, 200),
      aiExtract: Boolean(params.aiExtract)
    } : {})
  };
  if (type === 'ai' && !p.text) p.text = p.query || title;
  if (type === 'haobit' && !rawSources.length) throw new Problem('请至少选择一个 HaoBIT 通知来源');
  if (['website','rss','api'].includes(type) && !p.urls.length) throw new Problem('该任务需要来源地址');
  if (type === 'github' && !/^[\w.-]+\/[\w.-]+$/.test(p.repo)) throw new Problem('请输入 owner/repo');
  if (!['change','eq','ne','gt','gte','lt','lte'].includes(p.operator)) throw new Problem('条件运算符无效');
  return { title, type, schedule: s, params: p, notify: raw.notify !== false, retries: int(raw.retries, 0, 3, 2) };
}
