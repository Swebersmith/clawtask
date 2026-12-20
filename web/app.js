import QRCode from 'qrcode';

const $ = selector => document.querySelector(selector);
const app = $('#app'), login = $('#login'), setup = $('#setup'), workspace = $('#workspace');

const names = { overview: '概览', chat: 'AI 对话', tasks: '任务管理', runs: '执行记录', wechat: '微信连接', telegram: 'Telegram', settings: '模型与设置' };
const channelOptions = [
  { id: 'telegram', name: '仅 Telegram', tag: '永不断联', desc: 'Webhook 秒回 · 无需手动续期' },
  { id: 'both', name: '微信 + Telegram 双推', tag: '双保险', desc: '两通道同时推送，互不阻塞' },
  { id: 'wechat', name: '仅微信 ClawBot', tag: '默认通道', desc: '个人微信 iLink 双向推送' }
];
const types = {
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
const typeCards = [
  { id: 'reminder', icon: '⏰', label: '定时提醒', hint: '到点发送提醒文案' },
  { id: 'ai', icon: '🤖', label: 'AI 智能任务', hint: '任意 AI 指令生成/分析' },
  { id: 'summary', icon: '📰', label: 'AI 资讯总结', hint: '抓取热点并生成简报' },
  { id: 'haobit', icon: '📢', label: 'HaoBIT 通知', hint: '北理多来源增量监控' },
  { id: 'website', icon: '🌐', label: '网站监控', hint: '检测站点状态异常' },
  { id: 'rss', icon: '📡', label: 'RSS 订阅', hint: '追踪 RSS/Atom 更新' },
  { id: 'github', icon: '🚀', label: 'GitHub 发布', hint: '监听仓库新 Release' },
  { id: 'github-search', icon: '🔍', label: 'GitHub 搜索', hint: '定期检索热门项目' },
  { id: 'api', icon: '📊', label: 'API 条件监控', hint: '监测 JSON 字段与阈值' }
];
const states = {
  active: '启用', paused: '暂停', finished: '已完成', running: '运行中', queued: '排队中',
  failed: '失败', success: '成功', cancelled: '已取消', bound: '已连接', unbound: '未绑定',
  waiting: '待连接', degraded: '连接异常', expired: '登录失效', pending: '等待发送',
  sending: '发送中', accepted: '已送达', blocked: '等待恢复', unknown: '发送状态未知', none: '无推送'
};

const providerPresets = [
  {
    id: 'workers', name: 'Cloudflare Workers AI', tag: '默认免费', desc: '免 Key · 边缘直连',
    provider: 'workers', baseUrl: '',
    defaultModel: '@cf/meta/llama-3.3-70b-instruct-fp8-fast',
    models: ['@cf/meta/llama-3.3-70b-instruct-fp8-fast', '@cf/qwen/qwen2.5-coder-32b-instruct', '@cf/meta/llama-3.1-8b-instruct-fast']
  },
  {
    id: 'deepseek', name: 'DeepSeek', tag: '国产推荐', desc: '性价比高 · 中文强',
    provider: 'custom', baseUrl: 'https://api.deepseek.com/v1',
    defaultModel: 'deepseek-chat',
    models: ['deepseek-chat', 'deepseek-reasoner']
  },
  {
    id: 'openai', name: 'OpenAI', tag: '官方兼容', desc: 'GPT-4o / GPT-4.1',
    provider: 'custom', baseUrl: 'https://api.openai.com/v1',
    defaultModel: 'gpt-4o-mini',
    models: ['gpt-4o-mini', 'gpt-4.1-mini', 'gpt-4o']
  },
  {
    id: 'zhipu', name: '智谱 GLM', tag: '国产推荐', desc: 'GLM-4 系列接口',
    provider: 'custom', baseUrl: 'https://open.bigmodel.cn/api/paas/v4',
    defaultModel: 'glm-4-flash',
    models: ['glm-4-flash', 'glm-4-plus', 'glm-4-air']
  },
  {
    id: 'dashscope', name: '通义千问', tag: '阿里云', desc: 'DashScope 兼容模式',
    provider: 'custom', baseUrl: 'https://dashscope.aliyuncs.com/compatible-mode/v1',
    defaultModel: 'qwen-plus',
    models: ['qwen-plus', 'qwen-turbo', 'qwen-max']
  },
  {
    id: 'moonshot', name: '月之暗面 Kimi', tag: '长上下文', desc: 'Moonshot API',
    provider: 'custom', baseUrl: 'https://api.moonshot.cn/v1',
    defaultModel: 'moonshot-v1-8k',
    models: ['moonshot-v1-8k', 'moonshot-v1-32k']
  },
  {
    id: 'siliconflow', name: '硅基流动', tag: '聚合平台', desc: '多开源模型聚合',
    provider: 'custom', baseUrl: 'https://api.siliconflow.cn/v1',
    defaultModel: 'Qwen/Qwen2.5-72B-Instruct',
    models: ['Qwen/Qwen2.5-72B-Instruct', 'deepseek-ai/DeepSeek-V3']
  },
  {
    id: 'openrouter', name: 'OpenRouter', tag: '全球聚合', desc: '一站调用主流大模型',
    provider: 'custom', baseUrl: 'https://openrouter.ai/api/v1',
    defaultModel: 'openai/gpt-4o-mini',
    models: ['openai/gpt-4o-mini', 'google/gemini-2.0-flash-001', 'anthropic/claude-3.5-sonnet']
  },
  {
    id: 'groq', name: 'GroqCloud', tag: '极速免费', desc: '超快推理 · Qwen / GPT-OSS',
    provider: 'custom', baseUrl: 'https://api.groq.com/openai/v1',
    defaultModel: 'qwen/qwen3.8-27b',
    models: ['qwen/qwen3.8-27b', 'openai/gpt-oss-120b', 'openai/gpt-oss-20b']
  },
  {
    id: 'gemini', name: 'Google Gemini', tag: 'OpenAI 兼容', desc: 'Gemini 3.5 / 3.8',
    provider: 'custom', baseUrl: 'https://generativelanguage.googleapis.com/v1beta/openai',
    defaultModel: 'gemini-3.5-flash',
    models: ['gemini-3.5-flash', 'gemini-3.5-flash-lite', 'gemini-3.8-flash', 'gemini-4-neon']
  },
  {
    id: 'custom', name: '自定义兼容接口', tag: '任意服务', desc: '任何 OpenAI 格式 API',
    provider: 'custom', baseUrl: '',
    defaultModel: '',
    models: []
  }
];

const searchPresets = [
  { id: 'exa', name: 'Exa Search', tag: 'AI 推荐', desc: '专为 AI 打造的语义搜索 · x-api-key', url: 'https://api.exa.ai/search' },
  { id: 'tavily', name: 'Tavily', tag: '免费额度', desc: '每月 1,000 次免费 · Bearer Key', url: 'https://api.tavily.com/search' },
  { id: 'brave', name: 'Brave Search', tag: '独立索引', desc: '实时网页索引 · Subscription Token', url: 'https://api.search.brave.com/res/v1/web/search' },
  { id: 'custom', name: '自定义 GET 接口', tag: '兼容格式', desc: '任意返回 results 数组的 HTTPS 接口', url: '' }
];

const chatStarters = [
  { title: '🌐 实时联网查询', desc: '直接调用模型自带联网搜索核查最新动态', prompt: '帮我联网查一下今天最新的 AI 行业重大新闻' },
  { title: '📰 每日 AI 热点早报', desc: '每天早上 8 点抓取并总结最新 AI 资讯', prompt: '每天早上 8 点给我总结最新 AI 新闻' },
  { title: '🤖 AI 每日英语学习', desc: '任意 AI 生成任务：每天推送高频词和例句', prompt: '每天早上 9 点给我生成 5 个实用职场英语高频表达，并附简短例句和中文解释' },
  { title: '⏰ 倒计时定时提醒', desc: '支持相对时间：几分钟/几小时后提醒', prompt: '15 分钟后提醒我起身活动并喝一杯水' },
  { title: '🚀 GitHub 版本追踪', desc: '自动监听开源项目 Release 新版本', prompt: '每 30 分钟检查 openai/openai-node 是否有新版本发布' },
  { title: '📋 查看全部定时任务', desc: '列出当前任务状态与下次执行时间', prompt: '查看我的所有定时任务' }
];

const taskTemplates = [
  { label: '📢 HaoBIT 校园通知', def: { title: 'HaoBIT 校园通知监控', type: 'haobit', schedule: { type: 'interval', minutes: 10 }, params: { sources: ['通用', '教务部'], keywords: '', aiExtract: false }, notify: true } },
  { label: '📰 每日 AI 早报', def: { title: '每日 AI 早报', type: 'summary', schedule: { type: 'cron', expression: '0 8 * * *' }, params: { query: 'AI 人工智能最新动态', urls: [] }, notify: true } },
  { label: '⏰ 工作日站会提醒', def: { title: '工作日站会提醒', type: 'reminder', schedule: { type: 'cron', expression: '50 9 * * 1-5' }, params: { text: '10:00 每日站会即将开始，请准备进度同步。' }, notify: true } },
  { label: '🤖 AI 每日英语', def: { title: 'AI 每日英语词汇', type: 'ai', schedule: { type: 'cron', expression: '30 8 * * *' }, params: { text: '请每天生成 5 个实用英语表达，包含中文含义和一个真实场景例句，排版简洁。' }, notify: true } },
  { label: '🌐 网站可用性监控', def: { title: '官网状态监控', type: 'website', schedule: { type: 'interval', minutes: 15 }, params: { urls: ['https://'] }, notify: true } },
  { label: '🚀 GitHub 发布追踪', def: { title: 'GitHub 新版本追踪', type: 'github', schedule: { type: 'interval', minutes: 30 }, params: { repo: 'openai/openai-node' }, notify: true } },
  { label: '📊 API 指标监控', def: { title: 'API 数值条件监控', type: 'api', schedule: { type: 'interval', minutes: 30 }, params: { urls: ['https://'], path: 'data.value', operator: 'change', value: '' }, notify: true } }
];

let zone = 'Asia/Shanghai';
let generation = 0;
let toastTimer;
let qrGeneration = 0;
let cachedSettings = null;
let cachedHaobitSources = null;
let liveQuota = null; // { usage, limits, resetAt, updatedAt }
let quotaPollTimer = null;
let pendingChatPrompt = '';
const chatMessages = []; // { role, text, time, error?, tasks?, pendingDelete?, autoApprovedHosts? }
const taskFilter = { query: '', status: 'all', type: 'all' };
const runFilter = { status: 'all' };

const el = (tag, cls, text) => {
  const node = document.createElement(tag);
  if (cls) node.className = cls;
  if (text !== undefined) node.textContent = text;
  return node;
};
const date = ts => ts ? new Intl.DateTimeFormat('zh-CN', { dateStyle: 'short', timeStyle: 'short', timeZone: zone }).format(ts) : '—';
const clockOnly = ts => ts ? new Intl.DateTimeFormat('zh-CN', { hour: '2-digit', minute: '2-digit', timeZone: zone }).format(ts) : '';
const clockSec = ts => ts ? new Intl.DateTimeFormat('zh-CN', { hour: '2-digit', minute: '2-digit', second: '2-digit', timeZone: zone }).format(ts) : '';

function formatResetCountdown(resetAt) {
  if (!resetAt) return 'UTC 00:00 重置';
  const diff = Math.max(0, resetAt - Date.now());
  const totalMin = Math.floor(diff / 60_000);
  const hours = Math.floor(totalMin / 60);
  const mins = totalMin % 60;
  return `距重置 ${hours}h ${mins}m`;
}

function quotaTone(used, cap) {
  if (!cap || used >= cap) return 'full';
  if (used / cap >= 0.8) return 'warn';
  return '';
}

function renderUsagePanelBody(container, quota) {
  if (!container || !quota) return;
  const usageGrid = el('div', 'usage-grid');
  for (const [key, label] of [['ai', 'AI 调用'], ['run', '任务执行'], ['poll', '微信轮询']]) {
    const box = el('div', 'usage-box');
    const used = quota.usage?.[key] ?? 0;
    const limit = quota.limits?.[key] ?? 0;
    const cap = limit || 1;
    const remain = Math.max(0, limit - used);
    const pct = limit ? Math.min(100, Math.round((used / limit) * 100)) : 100;
    const tone = quotaTone(used, limit);
    const head = el('div', 'usage-head');
    head.append(el('span', 'muted small', label), el('span', 'tile-count', used + ' / ' + limit));
    const meter = Object.assign(el('progress', 'meter' + (tone ? ' ' + tone : '')), { value: Math.min(used, cap), max: cap });
    const sub = el('div', 'sq-foot');
    sub.append(el('span', '', '已用 ' + pct + '%'), el('span', '', limit ? '剩余 ' + remain + ' 次' : '已停用'));
    box.append(head, meter, sub);
    if (used >= limit) box.append(el('p', 'error small', '本日额度已用完或已禁用'));
    usageGrid.append(box);
  }
  const promptTok = quota.usage?.prompt_tokens ?? 0;
  const compTok = quota.usage?.completion_tokens ?? 0;
  const usageFoot = el('div', 'usage-foot');
  usageFoot.append(
    el('span', 'muted small', formatResetCountdown(quota.resetAt) + '（UTC 00:00）· 同步于 ' + clockSec(quota.updatedAt || Date.now())),
    el('span', 'muted small', `累计 Token：${promptTok + compTok}（输入 ${promptTok} / 输出 ${compTok}）`)
  );
  container.replaceChildren(usageGrid, usageFoot);
}

function updateLiveQuotaUI() {
  const sq = $('#sidebar-quota');
  const topPill = $('#top-quota');
  const chatPill = $('#chat-quota');
  const overviewBox = $('#overview-usage');
  if (!liveQuota || app.hidden) {
    if (sq) sq.hidden = true;
    if (topPill) topPill.hidden = true;
    return;
  }
  const aiUsed = liveQuota.usage?.ai ?? 0;
  const aiLim = liveQuota.limits?.ai ?? 0;
  const aiRemain = Math.max(0, aiLim - aiUsed);
  const aiTone = quotaTone(aiUsed, aiLim);

  // Topbar Pill
  if (topPill) {
    topPill.hidden = false;
    topPill.className = 'quota-pill' + (aiTone ? ' ' + aiTone : '');
    topPill.textContent = `⚡ AI ${aiUsed}/${aiLim} · 剩 ${aiRemain}`;
    topPill.title = `今日 AI 调用 ${aiUsed}/${aiLim}，任务执行 ${liveQuota.usage?.run ?? 0}/${liveQuota.limits?.run ?? 0}，${formatResetCountdown(liveQuota.resetAt)}（点击调整上限）`;
  }

  // Chat Header Pill
  if (chatPill) {
    chatPill.className = 'tag ' + (aiTone === 'full' ? 'bad' : aiTone === 'warn' ? 'warn' : 'good');
    chatPill.textContent = `⚡ 今日 AI：${aiUsed}/${aiLim}（剩 ${aiRemain}）`;
  }

  // Sidebar Live Quota Widget
  if (sq) {
    sq.hidden = false;
    const head = el('div', 'sq-head');
    const titleSpan = el('span');
    titleSpan.append(el('span', 'live-dot'), document.createTextNode('今日实时额度'));
    const refreshBtn = button('↻', () => refreshQuota(true), 'ghost');
    refreshBtn.title = '立即刷新额度';
    head.append(titleSpan, refreshBtn);

    const rows = [];
    for (const [key, label] of [['ai', 'AI 调用'], ['run', '任务执行'], ['poll', '微信轮询']]) {
      const used = liveQuota.usage?.[key] ?? 0;
      const limit = liveQuota.limits?.[key] ?? 0;
      const cap = limit || 1;
      const tone = quotaTone(used, limit);
      const r = el('div', 'sq-row');
      const top = el('div', 'sq-row-top');
      top.append(el('span', '', label), el('strong', '', `${used}/${limit}`));
      const bar = Object.assign(el('progress', 'meter' + (tone ? ' ' + tone : '')), { value: Math.min(used, cap), max: cap });
      r.append(top, bar);
      rows.push(r);
    }
    const foot = el('div', 'sq-foot');
    foot.append(el('span', '', formatResetCountdown(liveQuota.resetAt)), anchor('调整 →', '#settings'));
    sq.replaceChildren(head, ...rows, foot);
  }

  // Overview Panel live in-place update
  if (overviewBox) renderUsagePanelBody(overviewBox, liveQuota);
}

function applyQuota(quota) {
  if (!quota || !quota.limits) return;
  liveQuota = {
    usage: quota.usage || {},
    limits: quota.limits,
    resetAt: quota.resetAt,
    updatedAt: quota.updatedAt || Date.now()
  };
  updateLiveQuotaUI();
}

async function refreshQuota(showFeedback = false) {
  if (app.hidden) return;
  try {
    const q = await api('usage');
    applyQuota(q);
    if (showFeedback) toast('已刷新今日额度');
  } catch { /* ignore transient background poll errors */ }
}

function startQuotaPolling() {
  if (quotaPollTimer) return;
  quotaPollTimer = setInterval(() => {
    if (!app.hidden && document.visibilityState === 'visible') void refreshQuota(false);
  }, 30_000);
}

function stopQuotaPolling() {
  if (quotaPollTimer) { clearInterval(quotaPollTimer); quotaPollTimer = null; }
}
const tagTone = state => ['active', 'success', 'bound', 'accepted'].includes(state) ? 'good'
  : ['failed', 'expired', 'blocked', 'degraded'].includes(state) ? 'bad'
  : ['paused', 'waiting', 'queued', 'pending', 'unknown'].includes(state) ? 'warn' : '';
const tags = state => el('span', 'tag ' + tagTone(state), states[state] ?? state);
const option = (value, title) => Object.assign(el('option', '', title), { value });

function button(title, fn, cls) {
  const b = Object.assign(el('button', cls, title), { type: 'button' });
  b.onclick = () => working(b, fn);
  return b;
}
function anchor(title, href, cls = '') { return Object.assign(el('a', cls, title), { href }); }

function toast(text, error = false) {
  const t = $('#toast');
  t.textContent = text;
  t.classList.toggle('error', error);
  t.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { t.hidden = true; }, 4200);
}

async function copyText(text, okMsg = '已复制到剪贴板') {
  try {
    await navigator.clipboard.writeText(text);
    toast(okMsg);
  } catch {
    toast('复制失败，请手动选中复制', true);
  }
}

async function working(b, fn) {
  if (b.disabled) return;
  b.disabled = true;
  try { await fn(); } catch (err) { toast(err.message, true); }
  finally { b.disabled = false; }
}

async function api(path, method = 'GET', data) {
  const response = await fetch('/api/' + path, {
    method,
    ...(data !== undefined ? { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data) } : {})
  });
  const value = await response.json().catch(() => ({}));
  if (!response.ok) {
    const error = new Error(value.error || '请求失败，HTTP ' + response.status);
    error.status = response.status;
    error.payload = value;
    if (error.status === 401 && path !== 'login') showLogin();
    throw error;
  }
  return value;
}

function describeSchedule(s) {
  if (!s) return '未设置';
  if (s.type === 'once') return '单次 · ' + date(s.at);
  if (s.type === 'interval') {
    const m = s.minutes ?? 30;
    if (m % 1440 === 0) return '每 ' + (m / 1440) + ' 天';
    if (m % 60 === 0) return '每 ' + (m / 60) + ' 小时';
    return '每 ' + m + ' 分钟';
  }
  const parts = String(s.expression || '').trim().split(/\s+/);
  const wMap = { '0': '周日', '7': '周日', '1': '周一', '2': '周二', '3': '周三', '4': '周四', '5': '周五', '6': '周六' };
  if (parts.length === 5 && /^\d+$/.test(parts[0]) && /^\d+$/.test(parts[1])) {
    const clock = parts[1].padStart(2, '0') + ':' + parts[0].padStart(2, '0');
    if (parts[2] === '*' && parts[3] === '*' && parts[4] === '*') return '每天 ' + clock;
    if (parts[2] === '*' && parts[3] === '*' && parts[4] === '1-5') return '工作日 ' + clock;
    if (parts[2] === '*' && parts[3] === '*' && (parts[4] === '0,6' || parts[4] === '6,0')) return '每周末 ' + clock;
    if (parts[2] === '*' && parts[3] === '*' && wMap[parts[4]]) return '每' + wMap[parts[4]] + ' ' + clock;
    if (/^\d+$/.test(parts[2]) && parts[3] === '*' && parts[4] === '*') return '每月 ' + parts[2] + ' 日 ' + clock;
  }
  return 'Cron · ' + (s.expression || '');
}

function getTzOffsetString(tz, dateObj = new Date()) {
  try {
    const parts = new Intl.DateTimeFormat('en-CA', { timeZone: tz, timeZoneName: 'longOffset' }).formatToParts(dateObj);
    const raw = (parts.find(p => p.type === 'timeZoneName')?.value || '').replace(/^GMT/i, '');
    return raw && raw !== 'Z' ? raw : '+00:00';
  } catch {
    return '+08:00';
  }
}

function toDatetimeLocalValue(ts, tz) {
  const d = new Date(ts || (Date.now() + 3600_000));
  try {
    const parts = new Intl.DateTimeFormat('en-CA', {
      timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit',
      hour: '2-digit', minute: '2-digit', hourCycle: 'h23'
    }).formatToParts(d);
    const get = t => parts.find(p => p.type === t)?.value || '00';
    return `${get('year')}-${get('month')}-${get('day')}T${get('hour')}:${get('minute')}`;
  } catch {
    return d.toISOString().slice(0, 16);
  }
}

function parseCronToForm(schedule) {
  if (!schedule) return { mode: 'daily', clock: '08:00', weekday: '1', monthday: '1', cron: '0 8 * * *' };
  if (schedule.type === 'once') return { mode: 'once', clock: '08:00', weekday: '1', monthday: '1', cron: '0 8 * * *' };
  if (schedule.type === 'interval') return { mode: 'interval', clock: '08:00', weekday: '1', monthday: '1', cron: '0 8 * * *' };
  const expr = String(schedule.expression || '0 8 * * *').trim();
  const parts = expr.split(/\s+/);
  if (parts.length === 5 && /^\d+$/.test(parts[0]) && /^\d+$/.test(parts[1])) {
    const clock = parts[1].padStart(2, '0') + ':' + parts[0].padStart(2, '0');
    if (parts[2] === '*' && parts[3] === '*' && parts[4] === '*') return { mode: 'daily', clock, weekday: '1', monthday: '1', cron: expr };
    if (parts[2] === '*' && parts[3] === '*' && parts[4] === '1-5') return { mode: 'weekdays', clock, weekday: '1', monthday: '1', cron: expr };
    if (parts[2] === '*' && parts[3] === '*' && /^[0-6]$/.test(parts[4])) return { mode: 'weekly', clock, weekday: parts[4], monthday: '1', cron: expr };
    if (/^\d+$/.test(parts[2]) && parts[3] === '*' && parts[4] === '*') return { mode: 'monthly', clock, weekday: '1', monthday: parts[2], cron: expr };
  }
  return { mode: 'cron', clock: '08:00', weekday: '1', monthday: '1', cron: expr };
}

/* Safe Rich Text / Markdown Renderer (100% DOM APIs, Zero innerHTML) */
function appendInline(parent, text) {
  const pattern = /(\*\*[^*]+\*\*|`[^`]+`|https:\/\/[^\s<>'")\]]+)/g;
  let last = 0;
  for (const match of text.matchAll(pattern)) {
    const idx = match.index ?? 0;
    if (idx > last) parent.append(document.createTextNode(text.slice(last, idx)));
    const token = match[0];
    if (token.startsWith('**') && token.endsWith('**')) {
      parent.append(el('strong', '', token.slice(2, -2)));
    } else if (token.startsWith('`') && token.endsWith('`')) {
      parent.append(el('code', 'rich-code-inline', token.slice(1, -1)));
    } else if (token.startsWith('https://')) {
      const cleanUrl = token.replace(/[。，、；！？.,;!?]+$/, '');
      const trail = token.slice(cleanUrl.length);
      const a = anchor(cleanUrl, cleanUrl, 'rich-link');
      a.target = '_blank';
      a.rel = 'noopener noreferrer';
      parent.append(a);
      if (trail) parent.append(document.createTextNode(trail));
    }
    last = idx + token.length;
  }
  if (last < text.length) parent.append(document.createTextNode(text.slice(last)));
}

function renderRichMessage(rawText) {
  const root = el('div', 'rich-msg');
  const lines = String(rawText || '').replace(/\r\n/g, '\n').split('\n');
  let i = 0;
  while (i < lines.length) {
    const line = lines[i];
    const trimmed = line.trim();
    if (!trimmed) { i++; continue; }

    // Fenced code block
    if (trimmed.startsWith('```')) {
      const codeLines = [];
      i++;
      while (i < lines.length && !lines[i].trim().startsWith('```')) {
        codeLines.push(lines[i]);
        i++;
      }
      if (i < lines.length) i++;
      const pre = el('pre', 'rich-pre');
      pre.append(el('code', '', codeLines.join('\n')));
      root.append(pre);
      continue;
    }

    // Horizontal divider
    if (/^(?:─{3,}|-{3,}|={3,})$/.test(trimmed)) {
      root.append(el('hr', 'rich-divider'));
      i++;
      continue;
    }

    // Timestamp footer
    if (/^🕒\s*/.test(trimmed)) {
      root.append(el('div', 'rich-time', trimmed));
      i++;
      continue;
    }

    // Standalone URL pill
    if (/^https:\/\/[^\s<>]+$/.test(trimmed)) {
      const a = anchor('🔗 ' + trimmed, trimmed, 'rich-link-card');
      a.target = '_blank';
      a.rel = 'noopener noreferrer';
      root.append(a);
      i++;
      continue;
    }

    // Markdown headings or emoji section titles
    const hMatch = /^#{1,3}\s+(.+)$/.exec(trimmed);
    if (hMatch || /^(?:✅|✏️|📄|📋|⚠️|📎|🔍|📡|🚀|🧠|⏸️|▶️)\s+.+$/.test(trimmed) && !trimmed.includes('：')) {
      const heading = el('div', 'rich-h');
      appendInline(heading, hMatch ? hMatch[1] : trimmed);
      root.append(heading);
      i++;
      continue;
    }

    // Structured icon key-value row (e.g. 📌 任务：xxx)
    const kvMatch = /^((?:📌|🏷️|⏰|🗓️|🔔|💬|🤖|📰|📦|🔗|🌐|🟢|🔴|🚀|📊|📈|✅|⏳)\s*[^：:\n]{1,14})[：:]\s*(.+)$/.exec(trimmed);
    if (kvMatch) {
      const row = el('div', 'rich-kv');
      row.append(el('span', 'rich-kv-k', kvMatch[1]));
      const val = el('span', 'rich-kv-v');
      appendInline(val, kvMatch[2]);
      row.append(val);
      root.append(row);
      i++;
      continue;
    }

    // Bullet list
    if (/^(?:•|-|\*)\s+/.test(trimmed)) {
      const ul = el('ul', 'rich-list');
      while (i < lines.length && /^(?:•|-|\*)\s+/.test(lines[i].trim())) {
        const li = el('li');
        appendInline(li, lines[i].trim().replace(/^(?:•|-|\*)\s+/, ''));
        ul.append(li);
        i++;
      }
      root.append(ul);
      continue;
    }

    // Default paragraph
    const p = el('p', 'rich-p');
    appendInline(p, line);
    root.append(p);
    i++;
  }
  return root;
}

/* Auth & Setup Flow */
function showLogin(error = '') {
  closeSetup();
  stopQuotaPolling();
  app.hidden = true; login.hidden = false;
  updateLiveQuotaUI();
  $('#login-message').textContent = error;
  $('#password').focus();
}
function clearGeneratedKey() {
  const input = $('#setup-key-value');
  input.value = ''; input.hidden = true;
  $('#setup-copy').disabled = true;
}
function closeSetup() {
  setup.hidden = true;
  clearGeneratedKey();
}
function setupMessage(message = '') {
  const target = $('#setup-message');
  target.textContent = message;
  target.hidden = !message;
}
function showSetup(state) {
  app.hidden = true; login.hidden = true; setup.hidden = false;
  $('#setup-password').hidden = state.passwordConfigured;
  $('#setup-key').hidden = state.dataKeyConfigured;
  if (state.dataKeyConfigured) clearGeneratedKey();
  setupMessage();
}
async function readHealth() {
  const response = await fetch('/api/health', { cache: 'no-store' });
  const state = await response.json();
  if (state.service !== 'clawtask') throw new Error('暂时无法检查设置。');
  return state;
}
async function showAccessPage(error, stillCurrent = () => true) {
  if (error.status === 503) {
    const state = await readHealth().catch(() => null);
    if (!stillCurrent()) return;
    if (state?.setup) { showSetup(state.setup); return; }
  }
  if (stillCurrent()) showLogin(error.status === 401 ? '' : error.message);
}

$('#setup-generate').onclick = () => {
  const input = $('#setup-key-value');
  input.value = Array.from(crypto.getRandomValues(new Uint8Array(32)), byte => byte.toString(16).padStart(2, '0')).join('');
  input.hidden = false;
  $('#setup-copy').disabled = false;
};
$('#setup-copy').onclick = () => copyText($('#setup-key-value').value, '已复制 64 位 DATA_KEY');
$('#setup-check').onclick = () => working($('#setup-check'), async () => {
  const state = await readHealth();
  if (state.ready) { showLogin(); return; }
  if (state.setup) showSetup(state.setup);
  setupMessage(state.setup ? '仍有机密待配置。请在 Cloudflare 保存并部署后重试。' : '数据库尚未就绪，请检查 D1 迁移。');
});

function setTheme(theme) {
  document.documentElement.dataset.theme = theme;
  localStorage.setItem('theme', theme);
  $('#theme').textContent = theme === 'dark' ? '☀ 浅色模式' : '☾ 深色模式';
}
setTheme(localStorage.getItem('theme') === 'dark' ? 'dark' : 'light');
$('#theme').onclick = () => setTheme(document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark');
$('#logout').onclick = () => working($('#logout'), async () => {
  await api('logout', 'POST');
  chatMessages.length = 0;
  cachedSettings = null;
  liveQuota = null;
  stopQuotaPolling();
  updateLiveQuotaUI();
  showLogin();
});
$('#login-form').onsubmit = event => {
  event.preventDefault();
  const b = event.target.querySelector('button');
  void working(b, async () => {
    try {
      await api('login', 'POST', { password: $('#password').value });
      $('#password').value = '';
      await render();
    } catch (error) {
      if (error.status === 503) await showAccessPage(error);
      else $('#login-message').textContent = error.message;
    }
  });
};

/* Layout Helpers */
function header(target, title, subtitle, action) {
  const h = el('div', 'page-head');
  const text = el('div', 'page-head-text');
  text.append(el('h1', '', title));
  if (subtitle) text.append(el('p', 'muted subtitle', subtitle));
  h.append(text);
  if (action) h.append(action);
  target.append(h);
}
function panel(title, content, headAction) {
  const node = el('section', 'panel');
  if (title || headAction) {
    const head = el('div', 'panel-head');
    if (title) head.append(el('h2', '', title));
    if (headAction) head.append(headAction);
    node.append(head);
  }
  if (content) node.append(content);
  return node;
}
const empty = text => el('p', 'empty', text);
function setZone(value) { zone = value || zone; $('#zone').textContent = zone; }
const page = () => Object.hasOwn(names, location.hash.slice(1)) ? location.hash.slice(1) : 'overview';

function openDialog(title, content) {
  const head = el('div', 'dialog-head');
  head.append(el('h2', '', title), button('✕', () => $('#dialog').close(), 'ghost sm'));
  $('#dialog-content').replaceChildren(head, content);
  if (!$('#dialog').open) $('#dialog').showModal();
}

function field(label, key, value = '', choices, type = 'text', hint = '') {
  const wrapper = el('label');
  const titleSpan = el('span', '', label);
  wrapper.append(titleSpan);
  if (hint) wrapper.append(el('span', 'hint', hint));
  const control = el(choices ? 'select' : type === 'textarea' ? 'textarea' : 'input');
  control.name = key;
  if (choices) for (const [id, text] of Object.entries(choices)) control.append(option(id, text));
  else if (type !== 'textarea') control.type = type;
  if (type === 'checkbox') {
    wrapper.className = 'check';
    control.checked = Boolean(value);
    wrapper.prepend(control);
  } else {
    control.value = value;
    wrapper.append(control);
  }
  return wrapper;
}

function formActions(form, label, cancel = false) {
  const row = el('div', 'row end');
  if (cancel) row.append(button('取消', () => $('#dialog').close()));
  const submit = el('button', 'primary', label);
  row.append(submit);
  form.append(row);
  return submit;
}

function taskSummaryPreview(def) {
  const p = def.params || {};
  if (def.type === 'reminder') return p.text ? '💬 ' + p.text : '';
  if (def.type === 'ai') return p.text ? '🤖 ' + p.text : '';
  if (def.type === 'summary') return (p.query ? '📰 ' + p.query : '📰 默认 AI 资讯源') + (p.reminder ? ' · ⏰ 附提醒' : '');
  if (def.type === 'haobit') {
    const srcs = (p.sources || []).join('、');
    return '📢 ' + (srcs || '未选来源') + (p.keywords ? ' · 🔎 ' + p.keywords : '') + (p.aiExtract ? ' · 🤖 AI 提炼' : '');
  }
  if (def.type === 'github') return p.repo ? '📦 ' + p.repo : '';
  if (def.type === 'github-search') return p.query ? '🔍 ' + p.query : '';
  if (def.type === 'api') return (p.urls?.[0] || '') + (p.path ? ' → ' + p.path : '');
  if (p.urls?.length) return '🔗 ' + p.urls.join('、');
  return '';
}

/* Task List Component */
function taskList(rows, full, selectedIds = null, onSelectChange = null) {
  const list = el('div', 'stack-sm');
  if (!rows.length) {
    list.append(empty(full ? '没有符合条件的任务，点击右上角「创建任务」或去 AI 对话创建。' : '暂无即将执行的任务'));
    return list;
  }
  for (const task of rows) {
    const item = el('div', 'task-item');
    const main = el('div', 'task-item-main');
    if (full && selectedIds) {
      const cb = Object.assign(el('input'), { type: 'checkbox', checked: selectedIds.has(task.id) });
      cb.setAttribute('aria-label', '选择任务 ' + task.title);
      cb.onchange = () => {
        if (cb.checked) selectedIds.add(task.id);
        else selectedIds.delete(task.id);
        onSelectChange?.();
      };
      main.append(cb);
    }
    const body = el('div', 'task-item-body');
    const titleRow = el('div', 'task-title-row');
    titleRow.append(
      el('h3', '', task.title),
      tags(task.status),
      el('span', 'tag accent', types[task.definition.type] ?? task.definition.type)
    );
    if (task.definition.notify) titleRow.append(el('span', 'tag', '🔔 开启推送'));

    const meta = el('div', 'task-meta');
    meta.append(
      el('span', '', '⏰ ' + describeSchedule(task.definition.schedule)),
      el('span', '', '🗓️ 下次：' + date(task.next_at))
    );
    body.append(titleRow, meta);

    const preview = taskSummaryPreview(task.definition);
    if (preview) body.append(el('div', 'task-preview', preview.slice(0, 140)));

    main.append(body);
    const right = el('div', 'task-actions');
    const action = (label, op, message, cls = 'sm') => button(label, async () => {
      await api('tasks/' + task.id + '/' + op, 'POST', {});
      toast(message);
      await render();
    }, cls);

    if (full) {
      right.append(
        button('编辑', () => editor(task), 'sm'),
        action('立即执行', 'run', '已加入执行队列', 'sm soft-primary'),
        task.status === 'active' ? action('暂停', 'pause', '已暂停', 'sm') : action('恢复', 'resume', '已恢复', 'sm'),
        button('删除', () => deleteTasks([task]), 'sm danger')
      );
    } else {
      right.append(
        action('执行', 'run', '已加入执行队列', 'sm'),
        button('编辑', () => editor(task), 'sm')
      );
    }
    item.append(main, right);
    list.append(item);
  }
  return list;
}

/* Execution Run List Component */
function runList(rows, full) {
  const list = el('div', 'stack-sm');
  if (!rows.length) {
    list.append(empty('暂无执行记录'));
    return list;
  }
  for (const run of rows) {
    const tone = run.status === 'success' ? 'ok' : run.status === 'failed' ? 'fail' : ['running', 'queued'].includes(run.status) ? 'active' : '';
    const row = el('details', 'run-card ' + tone);
    row.open = false;
    const summary = el('summary');
    const left = el('div', 'run-summary-left');
    left.append(el('strong', '', run.title), el('span', 'muted small', date(run.scheduled_at)));
    const right = el('div', 'run-summary-right');
    right.append(tags(run.status));
    if (run.delivery !== 'none') right.append(el('span', 'tag ' + tagTone(run.delivery), '推送：' + (states[run.delivery] ?? run.delivery)));
    if (run.duration_ms != null) right.append(el('span', 'tag', (run.duration_ms / 1000).toFixed(2) + 's'));
    summary.append(left, right);
    row.append(summary);

    const body = el('div', 'run-body');
    const metaRow = el('div', 'row spaced');
    metaRow.append(el('span', 'muted small', '尝试 ' + run.attempts + ' 次' + (run.duration_ms == null ? '' : ' · 耗时 ' + (run.duration_ms / 1000).toFixed(2) + ' 秒')));
    const bodyActions = el('div', 'row');
    if (run.result || run.error) {
      bodyActions.append(button('复制结果', () => copyText(run.result ?? run.error, '已复制执行结果'), 'sm'));
    }
    if (full && ['blocked', 'failed', 'unknown'].includes(run.delivery)) {
      bodyActions.append(button('重试推送', async () => {
        if (!window.confirm('重新发送可能产生一条重复推送消息。确认重试？')) return;
        await api('runs/' + run.id + '/redeliver', 'POST', {});
        toast('已加入发送队列');
        await render();
      }, 'sm soft-primary'));
    }
    metaRow.append(bodyActions);
    body.append(metaRow);

    if (run.result) body.append(renderRichMessage(run.result));
    else if (run.error) body.append(el('div', 'notice error', '❌ ' + run.error));
    if (run.delivery_error) body.append(el('div', 'notice warn', '⚠️ 推送提示：' + run.delivery_error));

    row.append(body);
    list.append(row);
  }
  return list;
}

/* Overview Page */
async function overview(target) {
  const data = await api('overview');
  setZone(data.timezone);
  const headActions = el('div', 'row');
  headActions.append(
    anchor('✦ AI 对话', '#chat', 'btn-link soft-primary'),
    button('+ 创建任务', () => editor(), 'primary')
  );
  header(target, '概览', '通过自然语言或可视化表单管理你的 AI 定时任务与微信 / Telegram 推送', headActions);

  // Quick NL Command Hero
  const hero = el('section', 'hero-command');
  const heroHead = el('div', 'hero-command-head');
  heroHead.append(
    el('div', 'hero-command-title', '✦ 一句话创建任意定时任务'),
    el('span', 'muted small', '支持提醒、AI 生成/分析、热点简报、网站/RSS/GitHub/API 监控')
  );
  const heroForm = el('form', 'hero-command-form');
  const heroInput = Object.assign(el('input'), {
    type: 'text',
    placeholder: '试试输入：每天早上 8 点给我总结最新 AI 新闻，或者 15 分钟后提醒我喝水…',
    maxLength: 500
  });
  heroInput.setAttribute('aria-label', '快速创建任务指令');
  const heroBtn = el('button', 'primary', 'AI 创建 →');
  heroForm.append(heroInput, heroBtn);
  heroForm.onsubmit = event => {
    event.preventDefault();
    const text = heroInput.value.trim();
    if (!text) { location.hash = '#chat'; return; }
    pendingChatPrompt = text;
    location.hash = '#chat';
  };
  const chips = el('div', 'chip-row');
  for (const item of chatStarters.slice(0, 4)) {
    const c = el('button', 'chip', item.title);
    c.type = 'button';
    c.onclick = () => { pendingChatPrompt = item.prompt; location.hash = '#chat'; };
    chips.append(c);
  }
  hero.append(heroHead, heroForm, chips);
  target.append(hero);

  // Status Cards
  const cards = el('div', 'cards');
  const active = data.upcoming.filter(t => t.status === 'active');
  const modelState = data.modelStatus?.ok ? 'good' : data.modelStatus ? 'bad' : 'warn';
  const modelLabel = data.modelStatus?.ok ? '连接正常' : data.modelStatus ? '测试失败' : '待测试';
  const ch = data.notifyChannel || 'wechat';
  const tg = data.tg || { state: 'unbound', bound: false };
  const channelCard = ch === 'telegram'
    ? {
      label: 'Telegram 推送',
      badge: tags(tg.state),
      value: tg.bound ? '@' + tg.botUsername : (states[tg.state] ?? '未绑定'),
      sub: tg.deliveryError || (tg.bound ? '永久在线无需续期 · 最近推送：' + date(tg.lastDelivery) : '点击配置 Bot Token 并完成一键绑定'),
      href: '#telegram'
    }
    : ch === 'both'
      ? {
        label: '双通道推送（微信 + TG）',
        badge: el('span', 'tag ' + (tg.bound || data.wx.state === 'bound' ? 'good' : 'warn'), tg.bound && data.wx.state === 'bound' ? '双通道就绪' : tg.bound ? 'TG 就绪' : '待配置'),
        value: '微信 + Telegram',
        sub: `TG：${tg.bound ? '@' + tg.botUsername : '未绑定'} · 微信：${states[data.wx.state] ?? '未绑定'}`,
        href: '#telegram'
      }
      : {
        label: '微信连接',
        badge: tags(data.wx.state),
        value: states[data.wx.state] ?? '暂不可用',
        sub: data.wx.pushBlock || data.wx.deliveryError || (data.wx.keepaliveSent ? '🔔 已发保活提醒，微信回 1 续期' : '最近轮询：' + date(data.wx.lastPoll)),
        href: '#wechat'
      };
  const statusItems = [
    channelCard,
    { label: 'AI 模型服务', badge: el('span', 'tag ' + modelState, modelLabel), value: data.model.split('/').pop() || data.model, sub: data.model, href: '#settings' },
    { label: '启用中任务', badge: el('span', 'tag accent', '共 ' + data.upcoming.length + ' 项'), value: active.length + ' 个运行中', sub: active.length ? '最近下次：' + date(active.slice().sort((a, b) => a.next_at - b.next_at)[0]?.next_at) : '暂无计划中任务', href: '#tasks' }
  ];
  for (const item of statusItems) {
    const card = el('div', 'card');
    const top = el('div', 'card-top');
    top.append(anchor(item.label + ' →', item.href, 'card-link'), item.badge);
    card.append(top, el('strong', 'card-value', item.value), el('p', 'muted small', item.sub));
    cards.append(card);
  }
  target.append(cards);

  // Usage Meters (Live Updatable)
  const estimatedDailyRuns = active.reduce((sum, t) => {
    const s = t.definition?.schedule;
    if (s?.type === 'interval' && s.minutes) return sum + Math.ceil(1440 / s.minutes);
    if (s?.type === 'cron') return sum + 1;
    return sum;
  }, 0);
  if (estimatedDailyRuns > (data.limits?.run ?? 0)) {
    const warn = el('div', 'notice warn');
    warn.append(
      el('strong', '', `⚠️ 每日任务执行上限偏低：当前启用任务预计每天需执行约 ${estimatedDailyRuns} 次，已超过上限 ${data.limits.run} 次`),
      el('span', 'small', '额度用尽后任务会积压排队，直到次日北京时间 08:00（UTC 00:00）重置时扎堆补发。请前往「模型与设置 → 配额与时区」调高「每日任务执行上限」（建议 300–600）。')
    );
    target.append(warn);
  }
  const usageWrap = el('div');
  usageWrap.id = 'overview-usage';
  applyQuota({ usage: data.usage, limits: data.limits, resetAt: data.resetAt, updatedAt: data.updatedAt });
  renderUsagePanelBody(usageWrap, liveQuota);
  const usageHeadActions = el('div', 'row');
  usageHeadActions.append(button('↻ 刷新', () => refreshQuota(true), 'sm'), anchor('调整上限 →', '#settings', 'btn-link sm'));

  target.append(
    panel('每日应用额度（每 30 秒自动刷新）', usageWrap, usageHeadActions),
    panel('即将执行', taskList(active.sort((a, b) => a.next_at - b.next_at).slice(0, 5), false), anchor('全部任务 →', '#tasks', 'btn-link sm')),
    panel('最近执行记录', runList(data.runs, false), anchor('全部记录 →', '#runs', 'btn-link sm'))
  );
}

/* AI Chat Page */
function conversation(target) {
  header(target, 'AI 对话', '用自然语言创建、修改、查询或执行任意定时任务，支持连续多轮追问');
  const panelNode = el('section', 'panel chat-panel');
  const chatHead = el('div', 'chat-head');
  const chatLeft = el('div', 'row');
  const chatQuotaPill = el('span', 'tag');
  chatQuotaPill.id = 'chat-quota';
  chatLeft.append(el('span', 'badge-pill', '✦ 多轮对话'), chatQuotaPill, el('span', 'muted small', 'Enter 发送 · Shift+Enter 换行'));
  chatHead.append(
    chatLeft,
    button('清空对话', () => { chatMessages.length = 0; display(); toast('已清空当前会话'); }, 'sm ghost')
  );

  const box = el('div', 'chatbox');
  let loading = false;

  const renderInteractiveCards = msg => {
    const wrap = el('div', 'chat-cards');
    if (msg.pendingDelete) {
      const card = el('div', 'chat-confirm-card');
      card.append(el('strong', '', '⚠️ 待确认删除（' + msg.pendingDelete.titles.length + ' 项）'));
      card.append(el('div', 'small', msg.pendingDelete.titles.join('、')));
      const row = el('div', 'row');
      row.append(button('确认删除（' + msg.pendingDelete.code + '）', async () => {
        const res = await api('tasks/confirm', 'POST', { code: msg.pendingDelete.code });
        msg.pendingDelete = null;
        chatMessages.push({ role: 'assistant', text: '🗑️ 已成功删除 ' + res.deleted + ' 个任务。', time: Date.now() });
        display();
      }, 'sm danger'));
      card.append(row);
      wrap.append(card);
    }
    if (Array.isArray(msg.tasks) && msg.tasks.length && msg.tasks.length <= 5) {
      for (const task of msg.tasks) {
        const card = el('div', 'chat-task-card');
        const top = el('div', 'chat-task-head');
        const left = el('div', 'row');
        left.append(el('strong', '', task.title), el('span', 'tag accent', task.typeLabel), tags(task.status));
        top.append(left);
        const meta = el('div', 'muted small', '⏰ ' + task.scheduleText + ' · 🗓️ 下次：' + task.nextText);
        const actions = el('div', 'row');
        actions.append(
          button('立即执行', async () => {
            await api('tasks/' + task.id + '/run', 'POST', {});
            toast('已加入执行队列');
          }, 'sm soft-primary'),
          button('编辑任务', () => editor({ id: task.id, status: task.status, next_at: task.next_at, definition: task.definition }), 'sm'),
          anchor('在任务管理查看', '#tasks', 'btn-link sm')
        );
        card.append(top, meta, actions);
        wrap.append(card);
      }
    }
    return wrap.childNodes.length ? wrap : null;
  };

  const display = () => {
    box.replaceChildren();
    if (!chatMessages.length && !loading) {
      const welcome = el('div', 'chat-welcome');
      welcome.append(
        el('h2', '', '告诉我你想自动完成什么任务？'),
        el('p', 'muted', '无论是提醒、AI 每日生成、热点资讯总结，还是网站/RSS/GitHub/API 监控，一句话就能搞定。')
      );
      const grid = el('div', 'starter-grid');
      for (const item of chatStarters) {
        const b = el('button', 'starter-btn');
        b.type = 'button';
        b.append(el('strong', '', item.title), el('span', '', item.desc));
        b.onclick = () => void sendPrompt(item.prompt);
        grid.append(b);
      }
      welcome.append(grid);
      box.append(welcome);
      return;
    }

    for (const msg of chatMessages) {
      const isOwn = msg.role === 'user';
      const row = el('div', 'msg-row' + (isOwn ? ' own' : '') + (msg.error ? ' error-msg' : ''));
      row.append(el('div', 'avatar', isOwn ? '我' : 'AI'));
      const col = el('div', 'msg-col');
      const bubble = el('div', 'message');
      if (isOwn) {
        bubble.textContent = msg.text;
      } else {
        bubble.append(renderRichMessage(msg.text));
        const cardsNode = renderInteractiveCards(msg);
        if (cardsNode) bubble.append(cardsNode);
      }
      const meta = el('div', 'msg-meta');
      meta.append(el('span', '', clockOnly(msg.time)));
      if (!isOwn) meta.append(button('复制', () => copyText(msg.text, '已复制回复'), 'ghost msg-copy'));
      col.append(bubble, meta);
      row.append(col);
      box.append(row);
    }

    if (loading) {
      const row = el('div', 'msg-row');
      row.append(el('div', 'avatar', 'AI'));
      const bubble = el('div', 'message');
      const typing = el('div', 'typing');
      typing.append(el('span'), el('span'), el('span'));
      bubble.append(typing);
      row.append(bubble);
      box.append(row);
    }
    box.scrollTop = box.scrollHeight;
  };

  const form = el('form', 'compose');
  const message = el('textarea');
  message.required = true;
  message.maxLength = 2000;
  message.placeholder = '描述任何定时或单次任务，例如：「每个工作日 9 点提醒我写日报，同时每天晚上 10 点总结当天 AI 和科技热点」…';
  message.setAttribute('aria-label', '输入对话指令');
  const submit = el('button', 'primary', '发送指令');
  const foot = el('div', 'compose-foot');
  foot.append(el('span', 'muted small', '提示：直接粘贴 HTTPS 网址即可监控，系统会自动将你输入的域名加入白名单'), submit);
  form.append(message, foot);

  const sendPrompt = async text => {
    const clean = text.trim();
    if (!clean || loading) return;
    const historyPayload = chatMessages.slice(-16).map(m => ({ role: m.role, text: m.text }));
    chatMessages.push({ role: 'user', text: clean, time: Date.now() });
    if (chatMessages.length > 60) chatMessages.splice(0, chatMessages.length - 60);
    message.value = '';
    loading = true;
    submit.disabled = true;
    display();
    try {
      const res = await api('chat', 'POST', { message: clean, history: historyPayload });
      if (res.quota) applyQuota(res.quota);
      chatMessages.push({
        role: 'assistant',
        text: res.reply,
        time: Date.now(),
        tasks: res.tasks,
        pendingDelete: res.pendingDelete,
        autoApprovedHosts: res.autoApprovedHosts
      });
    } catch (error) {
      void refreshQuota(false);
      chatMessages.push({ role: 'assistant', text: '❌ ' + error.message, time: Date.now(), error: true });
    } finally {
      loading = false;
      submit.disabled = false;
      display();
      message.focus();
    }
  };

  form.onsubmit = event => {
    event.preventDefault();
    void sendPrompt(message.value);
  };
  message.addEventListener('keydown', event => {
    if (event.key === 'Enter' && !event.shiftKey && !event.isComposing) {
      event.preventDefault();
      void sendPrompt(message.value);
    }
  });

  panelNode.append(chatHead, box, form);
  target.append(panelNode);
  display();

  if (pendingChatPrompt) {
    const queued = pendingChatPrompt;
    pendingChatPrompt = '';
    void sendPrompt(queued);
  }
}

/* Tasks Management Page */
async function tasksPage(target) {
  const allRows = await api('tasks');
  const headActions = el('div', 'row');
  headActions.append(
    anchor('✦ AI 对话创建', '#chat', 'btn-link soft-primary'),
    button('+ 创建任务', () => editor(), 'primary')
  );
  header(target, '任务管理', '共 ' + allRows.length + ' 个任务 · 支持筛选、批量删除与可视化编辑', headActions);

  const selectedIds = new Set();
  const contentWrap = el('div');

  const renderList = () => {
    const filtered = allRows.filter(t => {
      if (taskFilter.status !== 'all' && t.status !== taskFilter.status) return false;
      if (taskFilter.type !== 'all' && t.definition.type !== taskFilter.type) return false;
      if (taskFilter.query) {
        const q = taskFilter.query.toLowerCase();
        const hay = (t.title + ' ' + taskSummaryPreview(t.definition) + ' ' + (types[t.definition.type] || '')).toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });

    const parts = [];
    if (selectedIds.size > 0) {
      const bar = el('div', 'batch-bar');
      bar.append(el('strong', 'small', '已选择 ' + selectedIds.size + ' 个任务'));
      const barActions = el('div', 'row');
      barActions.append(
        button('取消选择', () => { selectedIds.clear(); renderList(); }, 'sm'),
        button('批量删除所选', () => {
          const picked = allRows.filter(r => selectedIds.has(r.id));
          void deleteTasks(picked);
        }, 'sm danger')
      );
      bar.append(barActions);
      parts.push(bar);
    }
    parts.push(taskList(filtered, true, selectedIds, renderList));
    contentWrap.replaceChildren(...parts);
  };

  const toolbar = el('div', 'toolbar');
  const statusChips = el('div', 'chip-row');
  for (const [id, label] of [['all', '全部'], ['active', '启用'], ['paused', '暂停'], ['finished', '已完成']]) {
    const c = el('button', 'chip' + (taskFilter.status === id ? ' active' : ''), label);
    c.type = 'button';
    c.onclick = () => {
      taskFilter.status = id;
      for (const btn of statusChips.children) btn.classList.remove('active');
      c.classList.add('active');
      renderList();
    };
    statusChips.append(c);
  }
  const rightTools = el('div', 'toolbar-group');
  const typeSelect = el('select', 'filter-select');
  typeSelect.append(option('all', '全部类型'));
  for (const [id, label] of Object.entries(types)) typeSelect.append(option(id, label));
  typeSelect.value = taskFilter.type;
  typeSelect.onchange = () => { taskFilter.type = typeSelect.value; renderList(); };

  const searchInput = Object.assign(el('input', 'search-input'), { type: 'search', placeholder: '搜索任务名称或内容…', value: taskFilter.query });
  searchInput.oninput = () => { taskFilter.query = searchInput.value.trim(); renderList(); };
  rightTools.append(typeSelect, searchInput);
  toolbar.append(statusChips, rightTools);

  const panelBody = el('div');
  panelBody.append(toolbar, contentWrap);
  target.append(panel(null, panelBody));
  renderList();
}

/* Task Editor Modal (AI Natural Language + Visual Form) */
async function editor(task) {
  if (!cachedSettings) cachedSettings = await api('settings').catch(() => null);
  const approvedHosts = new Set([...(cachedSettings?.hosts || []), ...(cachedSettings?.builtinHosts || [])]);
  const isEdit = Boolean(task?.id);
  const def = task?.definition;
  const schedule = def?.schedule ?? {};
  const p = def?.params ?? {};
  const parsedSchedule = parseCronToForm(schedule);

  const wrap = el('div', 'stack');

  // Mode Tabs (Only for Create)
  let activeTab = 'form';
  const aiPane = el('div', 'stack');
  const form = el('form', 'stack');

  const tabs = el('div', 'tabs');
  const btnTabAi = el('button', 'tab-btn', '✦ AI 一句话创建');
  const btnTabForm = el('button', 'tab-btn active', '⚙ 可视化表单');
  btnTabAi.type = 'button'; btnTabForm.type = 'button';
  const switchTab = mode => {
    activeTab = mode;
    btnTabAi.classList.toggle('active', mode === 'ai');
    btnTabForm.classList.toggle('active', mode === 'form');
    aiPane.hidden = mode !== 'ai';
    form.hidden = mode !== 'form';
  };
  btnTabAi.onclick = () => switchTab('ai');
  btnTabForm.onclick = () => switchTab('form');
  tabs.append(btnTabAi, btnTabForm);
  if (!isEdit) wrap.append(tabs);

  // --- AI Natural Language Pane ---
  const nlInput = Object.assign(el('textarea'), {
    placeholder: '用自然语言描述你想创建的任务，例如：\n• 每天早上 8:30 帮我生成一份英语每日三句并推送\n• 每周日晚上 8 点提醒我复盘本周工作\n• 每 15 分钟检查 https://example.com 是否在线',
    maxLength: 2000
  });
  const nlStatus = el('div', 'notice info', '输入任意想法后，可选择「AI 解析并填充表单」先预览参数，或「立即对话创建」。');
  const nlExamples = el('div', 'chip-row');
  for (const s of chatStarters.slice(0, 4)) {
    const c = el('button', 'chip', s.title);
    c.type = 'button';
    c.onclick = () => { nlInput.value = s.prompt; };
    nlExamples.append(c);
  }
  const nlActions = el('div', 'row end');
  const parseBtn = button('AI 解析并填充表单', async () => {
    const text = nlInput.value.trim();
    if (!text) throw new Error('请先描述你想创建的任务');
    const res = await api('tasks/parse', 'POST', { prompt: text });
    if (res.task) applyDraftToForm(res.task);
    if (!res.ok && res.reply) {
      nlStatus.className = 'notice warn';
      nlStatus.textContent = '⚠️ ' + res.reply + '（已尽量为你预填表单，请在表单中补齐）';
    } else {
      toast('已解析并填充到表单，请确认后保存');
    }
    switchTab('form');
  }, 'soft-primary');
  const directCreateBtn = button('✦ 直接创建任务', async () => {
    const text = nlInput.value.trim();
    if (!text) throw new Error('请先描述你想创建的任务');
    const res = await api('chat', 'POST', { message: text });
    if (res.action === 'create') {
      $('#dialog').close();
      toast('任务已通过 AI 对话创建');
      await render();
    } else {
      nlStatus.className = 'notice warn';
      nlStatus.textContent = res.reply;
    }
  }, 'primary');
  nlActions.append(button('取消', () => $('#dialog').close()), parseBtn, directCreateBtn);
  aiPane.append(el('label', '', '任务描述'), nlInput, nlExamples, nlStatus, nlActions);
  aiPane.hidden = true;

  // --- Visual Form Pane ---
  if (!isEdit) {
    const tplWrap = el('div', 'stack-sm');
    tplWrap.append(el('span', 'muted small', '快捷模板（点击一键填充）'));
    const tplRow = el('div', 'chip-row');
    for (const tpl of taskTemplates) {
      const c = el('button', 'chip', tpl.label);
      c.type = 'button';
      c.onclick = () => { applyDraftToForm(tpl.def); toast('已应用模板：' + tpl.label); };
      tplRow.append(c);
    }
    tplWrap.append(tplRow);
    form.append(tplWrap);
  }

  // Visual Task Type Grid
  const typeSection = el('div', 'stack-sm');
  typeSection.append(el('span', 'muted small', '任务类型'));
  const typeGrid = el('div', 'type-grid');
  const typeHidden = Object.assign(el('input'), { type: 'hidden', name: 'type', value: def?.type || 'reminder' });
  const typeButtons = new Map();
  for (const item of typeCards) {
    const b = el('button', 'type-card' + (typeHidden.value === item.id ? ' selected' : ''));
    b.type = 'button';
    b.append(el('strong', '', item.icon + ' ' + item.label), el('small', '', item.hint));
    b.onclick = () => {
      typeHidden.value = item.id;
      for (const [id, btn] of typeButtons) btn.classList.toggle('selected', id === item.id);
      if (item.id === 'haobit' && !isEdit && form.elements.mode) {
        form.elements.mode.value = 'interval';
        form.elements.minutes.value = '10';
        if (!form.elements.title.value.trim()) form.elements.title.value = 'HaoBIT 校园通知监控';
      }
      sync();
    };
    typeButtons.set(item.id, b);
    typeGrid.append(b);
  }
  typeSection.append(typeGrid, typeHidden);
  form.append(typeSection);

  // Basic Info & Schedule
  const grid = el('div', 'split');
  const scheduleModeChoices = {
    daily: '每日固定时间',
    weekdays: '每个工作日',
    weekly: '每周指定星期',
    monthly: '每月指定日期',
    once: '单次执行',
    interval: '固定间隔',
    cron: '高级 Cron'
  };
  grid.append(
    field('任务名称', 'title', def?.title || '', null, 'text', '简洁易懂，展示在列表和通知标题中'),
    field('时间计划', 'mode', parsedSchedule.mode, scheduleModeChoices),
    field('执行时间', 'clock', parsedSchedule.clock, null, 'time'),
    field('星期', 'weekday', parsedSchedule.weekday, { 1: '周一', 2: '周二', 3: '周三', 4: '周四', 5: '周五', 6: '周六', 0: '周日' }),
    field('日期（1–31）', 'monthday', parsedSchedule.monthday, null, 'number'),
    field('间隔分钟（最小 5）', 'minutes', schedule.minutes || 30, null, 'number'),
    field('单次执行时间', 'atLocal', toDatetimeLocalValue(schedule.at, schedule.timezone || zone), null, 'datetime-local'),
    field('五字段 Cron 表达式', 'cron', parsedSchedule.cron, null, 'text', '分 时 日 月 星期，如 0 8 * * *'),
    field('时区', 'timezone', schedule.timezone || zone),
    field('失败最大重试次数（0–3）', 'retries', def?.retries ?? 2, null, 'number')
  );
  form.append(grid);

  // Quick Schedule Presets & Live Preview
  const schedQuick = el('div', 'chip-row');
  for (const [label, fn] of [
    ['每天 08:00', () => { f.mode.value = 'daily'; f.clock.value = '08:00'; }],
    ['工作日 09:00', () => { f.mode.value = 'weekdays'; f.clock.value = '09:00'; }],
    ['每 30 分钟', () => { f.mode.value = 'interval'; f.minutes.value = '30'; }],
    ['15 分钟后', () => { f.mode.value = 'once'; f.atLocal.value = toDatetimeLocalValue(Date.now() + 15 * 60_000, f.timezone.value || zone); }],
    ['每周一 09:00', () => { f.mode.value = 'weekly'; f.weekday.value = '1'; f.clock.value = '09:00'; }]
  ]) {
    const c = el('button', 'chip', label);
    c.type = 'button';
    c.onclick = () => { fn(); sync(); };
    schedQuick.append(c);
  }
  const previewBanner = el('div', 'schedule-preview');
  form.append(schedQuick, previewBanner);

  // Task-type Specific Params
  const paramGrid = el('div', 'split');
  paramGrid.append(
    field('GitHub 仓库（owner/repo）', 'repo', p.repo || ''),
    field('搜索关键词 / 总结主题', 'query', p.query || ''),
    field('JSON 字段路径（点分）', 'path', p.path || '', null, 'text', '如 data.price 或 status'),
    field('触发条件', 'operator', p.operator || 'change', { change: '值变化时', eq: '等于', ne: '不等于', gt: '大于', gte: '大于等于', lt: '小于', lte: '小于等于' }),
    field('比较目标值', 'value', p.value || '')
  );
  const urlsField = field('来源 HTTPS 地址（每行一条，最多 3 条）', 'urls', (p.urls || []).join('\n'), null, 'textarea', '请填写无需重定向的最终 HTTPS 地址');
  const hostNotice = el('div', 'notice warn');
  hostNotice.hidden = true;
  const approveHostsField = field('保存时自动将上述新域名加入白名单', 'approveHosts', true, null, 'checkbox');
  approveHostsField.hidden = true;

  // HaoBIT 66-source Multi-Select Picker
  const selectedHaobit = new Set(Array.isArray(p.sources) ? p.sources : []);
  const haobitBox = el('div', 'haobit-picker');
  const haobitTop = el('div', 'row spaced');
  haobitTop.append(el('strong', 'small', '📢 选择要监控的 HaoBIT 通知来源（已支持增量去重，仅推送新增）'));
  const haobitClearBtn = button('清空已选', () => { selectedHaobit.clear(); renderHaobitPicker(); }, 'sm ghost');
  haobitTop.append(haobitClearBtn);
  const haobitSelectedRow = el('div', 'host-tags');
  const haobitSearch = Object.assign(el('input'), { type: 'search', placeholder: '搜索 66 个书院/学院/部门，如 通用、教务、研究生、机械、计算机…' });
  const haobitGrid = el('div', 'haobit-grid');
  const haobitKeywordsField = field('关键词过滤（可选）', 'haobitKeywords', p.keywords || '', null, 'text', '多个词用 | 分隔，如 奖学金|选课|保研；留空则推送所选来源全部新通知');
  const haobitAiExtractField = field('🤖 发现新通知时自动抓取正文并用 AI 提炼要点（面向对象 / 截止时间 / 核心要求）', 'haobitAiExtract', Boolean(p.aiExtract), null, 'checkbox');
  haobitBox.append(haobitTop, haobitSelectedRow, haobitSearch, haobitGrid, haobitKeywordsField, haobitAiExtractField);

  let haobitLoaded = false;
  const renderHaobitPicker = () => {
    haobitSelectedRow.replaceChildren();
    if (!selectedHaobit.size) {
      haobitSelectedRow.append(el('span', 'muted small', '尚未选择来源，请从下方点选至少一个来源'));
    } else {
      for (const name of selectedHaobit) {
        const tag = el('span', 'host-tag');
        tag.append(el('span', '', name));
        const rm = el('button', '', '×');
        rm.type = 'button';
        rm.onclick = () => { selectedHaobit.delete(name); renderHaobitPicker(); };
        tag.append(rm);
        haobitSelectedRow.append(tag);
      }
    }
    const q = haobitSearch.value.trim().toLowerCase();
    const list = (cachedHaobitSources || []).filter(item =>
      !q || item.name.toLowerCase().includes(q) || item.fullName.toLowerCase().includes(q)
    );
    haobitGrid.replaceChildren();
    if (!cachedHaobitSources) {
      haobitGrid.append(el('span', 'muted small', '正在加载 HaoBIT 来源列表…'));
      return;
    }
    if (!list.length) {
      haobitGrid.append(el('span', 'muted small', '没有匹配的来源'));
      return;
    }
    for (const item of list) {
      const label = item.fullName && item.fullName !== item.name ? `${item.name} · ${item.fullName}` : item.name;
      const chip = el('button', 'chip' + (selectedHaobit.has(item.name) ? ' active' : ''), label);
      chip.type = 'button';
      chip.onclick = () => {
        if (selectedHaobit.has(item.name)) selectedHaobit.delete(item.name);
        else {
          if (selectedHaobit.size >= 30) { toast('最多选择 30 个来源', true); return; }
          selectedHaobit.add(item.name);
        }
        renderHaobitPicker();
      };
      haobitGrid.append(chip);
    }
  };
  const ensureHaobitSources = async () => {
    if (haobitLoaded && cachedHaobitSources) { renderHaobitPicker(); return; }
    haobitLoaded = true;
    renderHaobitPicker();
    try {
      const res = await api('haobit/sources');
      cachedHaobitSources = res.sources || [];
    } catch (err) {
      haobitGrid.replaceChildren(el('span', 'error small', '加载来源失败：' + err.message));
      return;
    }
    renderHaobitPicker();
  };
  haobitSearch.oninput = renderHaobitPicker;

  const textField = field('提醒内容 / AI 执行指令', 'text', p.text || '', null, 'textarea');
  const reminderField = field('附加提醒（单独推送，可留空）', 'reminder', def?.type === 'reminder' ? p.text || def.title : p.reminder || '', null, 'textarea');
  const notifyField = field('执行完成后推送到微信', 'notify', def?.notify ?? true, null, 'checkbox');

  form.append(paramGrid, haobitBox, urlsField, hostNotice, approveHostsField, textField, reminderField, notifyField);

  const f = form.elements;
  f.title.required = true;

  const buildScheduleObject = () => {
    const m = f.mode.value;
    const tz = f.timezone.value.trim() || zone;
    if (m === 'once') {
      const localVal = f.atLocal.value;
      const offset = getTzOffsetString(tz);
      const iso = localVal ? localVal + ':00' + offset : '';
      return { type: 'once', timezone: tz, at: iso };
    }
    if (m === 'interval') return { type: 'interval', timezone: tz, minutes: Number(f.minutes.value) };
    const [h, n] = (f.clock.value || '08:00').split(':').map(Number);
    const expression = m === 'cron' ? f.cron.value.trim()
      : m === 'weekdays' ? `${n} ${h} * * 1-5`
      : [n, h, m === 'monthly' ? f.monthday.value : '*', '*', m === 'weekly' ? f.weekday.value : '*'].join(' ');
    return { type: 'cron', timezone: tz, expression };
  };

  const checkHosts = () => {
    if (urlsField.hidden) { hostNotice.hidden = true; approveHostsField.hidden = true; return; }
    const lines = f.urls.value.split('\n').map(l => l.trim()).filter(Boolean);
    const unapproved = [];
    for (const line of lines) {
      try {
        const u = new URL(line);
        if (u.protocol === 'https:' && !approvedHosts.has(u.hostname.toLowerCase())) unapproved.push(u.hostname.toLowerCase());
      } catch { /* ignore partial input */ }
    }
    const unique = [...new Set(unapproved)];
    if (unique.length) {
      hostNotice.textContent = '🌐 检测到未在白名单中的域名：' + unique.join('、');
      hostNotice.hidden = false;
      approveHostsField.hidden = false;
    } else {
      hostNotice.hidden = true;
      approveHostsField.hidden = true;
    }
  };

  const sync = () => {
    const m = f.mode.value;
    const t = f.type.value;
    const visibility = {
      clock: ['daily', 'weekdays', 'weekly', 'monthly'].includes(m),
      weekday: m === 'weekly',
      monthday: m === 'monthly',
      minutes: m === 'interval',
      atLocal: m === 'once',
      cron: m === 'cron',
      repo: t === 'github',
      query: ['github-search', 'summary', 'ai'].includes(t),
      path: t === 'api',
      operator: t === 'api',
      value: t === 'api' && f.operator.value !== 'change',
      urls: ['website', 'rss', 'api', 'summary', 'ai'].includes(t),
      text: ['reminder', 'ai'].includes(t),
      reminder: t === 'summary'
    };
    for (const [key, show] of Object.entries(visibility)) {
      if (f[key]) f[key].closest('label').hidden = !show;
    }
    haobitBox.hidden = t !== 'haobit';
    if (t === 'haobit') void ensureHaobitSources();
    const textLabel = textField.querySelector('span');
    if (textLabel) {
      textLabel.textContent = t === 'ai' ? 'AI 执行指令（任意自然语言要求）' : '提醒内容';
    }
    f.text.placeholder = t === 'ai'
      ? '例如：给我生成 5 个实用英语表达及例句，或结合上方来源地址提炼核心要点…'
      : '输入到点时要发送给你的提醒文案…';
    const sched = buildScheduleObject();
    const previewText = sched.type === 'once'
      ? '单次执行 · ' + (f.atLocal.value ? f.atLocal.value.replace('T', ' ') : '请选择日期时间')
      : describeSchedule(sched);
    previewBanner.replaceChildren(
      el('span', '', '⏰ 计划预览：' + previewText + '（' + sched.timezone + '）'),
      sched.type === 'cron' ? el('code', 'small', sched.expression) : el('span', 'small', '')
    );
    checkHosts();
  };

  function applyDraftToForm(draft) {
    if (draft.title) f.title.value = draft.title;
    if (draft.type && Object.hasOwn(types, draft.type)) {
      f.type.value = draft.type;
      for (const [id, btn] of typeButtons) btn.classList.toggle('selected', id === draft.type);
    }
    if (draft.schedule) {
      const s = draft.schedule;
      const parsed = parseCronToForm(s);
      f.mode.value = parsed.mode;
      f.clock.value = parsed.clock;
      f.weekday.value = parsed.weekday;
      f.monthday.value = parsed.monthday;
      f.cron.value = parsed.cron;
      if (s.minutes) f.minutes.value = String(s.minutes);
      if (s.timezone) f.timezone.value = s.timezone;
      if (s.type === 'once') {
        const ts = typeof s.delayMinutes === 'number' ? Date.now() + s.delayMinutes * 60_000
          : typeof s.at === 'number' ? s.at : Date.parse(String(s.at || ''));
        if (Number.isFinite(ts)) f.atLocal.value = toDatetimeLocalValue(ts, f.timezone.value || zone);
      }
    }
    const dp = draft.params || {};
    if (dp.text !== undefined) f.text.value = dp.text;
    if (dp.reminder !== undefined) f.reminder.value = dp.reminder;
    if (Array.isArray(dp.urls)) f.urls.value = dp.urls.join('\n');
    if (dp.repo !== undefined) f.repo.value = dp.repo;
    if (dp.query !== undefined) f.query.value = dp.query;
    if (dp.path !== undefined) f.path.value = dp.path;
    if (dp.operator) f.operator.value = dp.operator;
    if (dp.value !== undefined) f.value.value = dp.value;
    if (Array.isArray(dp.sources)) {
      selectedHaobit.clear();
      for (const s of dp.sources) if (s) selectedHaobit.add(s);
      renderHaobitPicker();
    }
    if (dp.keywords !== undefined) f.haobitKeywords.value = dp.keywords;
    if (dp.aiExtract !== undefined) f.haobitAiExtract.checked = Boolean(dp.aiExtract);
    if (draft.notify !== undefined) f.notify.checked = Boolean(draft.notify);
    sync();
  }

  form.onchange = sync;
  form.oninput = sync;
  sync();

  const submit = formActions(form, isEdit ? '保存修改' : '创建任务', true);
  form.onsubmit = event => {
    event.preventDefault();
    void working(submit, async () => {
      const m = f.mode.value;
      if (m === 'monthly' && (!Number.isInteger(Number(f.monthday.value)) || Number(f.monthday.value) < 1 || Number(f.monthday.value) > 31)) {
        throw new Error('日期必须在 1 到 31 之间');
      }
      const sched = buildScheduleObject();
      if (sched.type === 'once' && !sched.at) throw new Error('请选择单次执行的日期与时间');
      const t = f.type.value;
      if (t === 'haobit' && !selectedHaobit.size) throw new Error('请至少选择一个 HaoBIT 通知来源');
      const urls = urlsField.hidden ? [] : f.urls.value.split('\n').map(line => line.trim()).filter(Boolean);
      await api(isEdit ? 'tasks/' + task.id : 'tasks', isEdit ? 'PUT' : 'POST', {
        title: f.title.value.trim(),
        type: t,
        notify: f.notify.checked,
        retries: Number(f.retries.value),
        approveHosts: !approveHostsField.hidden && f.approveHosts.checked,
        schedule: sched,
        params: {
          text: f.text.value,
          reminder: t === 'summary' ? f.reminder.value : '',
          urls,
          repo: f.repo.value.trim(),
          query: f.query.value.trim(),
          path: f.path.value.trim(),
          operator: f.operator.value,
          value: f.value.value,
          ...(t === 'haobit' ? {
            sources: [...selectedHaobit],
            keywords: f.haobitKeywords.value.trim(),
            aiExtract: f.haobitAiExtract.checked
          } : {})
        }
      });
      cachedSettings = null;
      $('#dialog').close();
      toast(isEdit ? '任务已更新' : '任务已创建');
      await render();
    });
  };

  wrap.append(aiPane, form);
  openDialog(isEdit ? '编辑任务' : '创建新任务', wrap);
}

async function deleteTasks(taskRows) {
  if (!taskRows.length) return;
  const result = await api('tasks/delete', 'POST', { ids: taskRows.map(t => t.id) });
  const group = el('div', 'stack');
  const actions = el('div', 'row end');
  const listText = result.titles.length === 1
    ? '确认删除任务「' + result.titles[0] + '」？此操作不可撤销。'
    : '确认批量删除以下 ' + result.titles.length + ' 个任务？\n• ' + result.titles.join('\n• ');
  group.append(el('div', 'notice error', listText));
  actions.append(
    button('取消', () => $('#dialog').close()),
    button('确认删除', async () => {
      await api('tasks/confirm', 'POST', { code: result.code });
      $('#dialog').close();
      toast('已删除 ' + result.titles.length + ' 个任务');
      await render();
    }, 'danger')
  );
  group.append(actions);
  openDialog(result.titles.length > 1 ? '批量删除任务' : '删除任务', group);
}

/* Execution Records Page */
async function runsPage(target) {
  const allRuns = await api('runs');
  const queuedCount = allRuns.filter(r => r.status === 'queued').length;
  const runActions = el('div', 'row');
  if (queuedCount > 0) {
    runActions.append(button(`🛑 取消排队中的执行 (${queuedCount})`, async () => {
      if (!window.confirm(`确认取消当前排队中的 ${queuedCount} 个任务执行？`)) return;
      const res = await api('runs/cancel', 'POST', {});
      toast(`已取消 ${res.cancelled} 个排队中的执行`);
      await render();
    }, 'danger'));
  }
  runActions.append(button('刷新记录', render));
  header(target, '执行记录', '查看定时任务的历史输出、执行耗时与微信送达状态', runActions);

  const listWrap = el('div');
  const draw = () => {
    const rows = runFilter.status === 'all' ? allRuns : allRuns.filter(r => r.status === runFilter.status);
    listWrap.replaceChildren(runList(rows, true));
  };

  const chips = el('div', 'chip-row');
  for (const [id, label] of [['all', '全部 (' + allRuns.length + ')'], ['success', '成功'], ['failed', '失败'], ['running', '运行中'], ['queued', '排队中']]) {
    const c = el('button', 'chip' + (runFilter.status === id ? ' active' : ''), label);
    c.type = 'button';
    c.onclick = () => {
      runFilter.status = id;
      for (const btn of chips.children) btn.classList.remove('active');
      c.classList.add('active');
      draw();
    };
    chips.append(c);
  }
  const wrap = el('div', 'stack');
  wrap.append(chips, listWrap);
  target.append(panel(null, wrap));
  draw();
}

/* Shared Delivery Channel Switcher */
function channelSwitcherPanel(activeChannel, extraNotice = '') {
  const wrap = el('div', 'stack-sm');
  const grid = el('div', 'preset-grid');
  for (const ch of channelOptions) {
    const selected = (activeChannel || 'wechat') === ch.id;
    const card = el('button', 'preset-card' + (selected ? ' selected' : ''));
    card.type = 'button';
    const top = el('div', 'preset-card-head');
    top.append(el('strong', '', ch.name), el('span', 'tag' + (selected ? ' good' : ''), selected ? '当前启用' : ch.tag));
    card.append(top, el('small', '', ch.desc));
    card.onclick = () => working(card, async () => {
      if (selected) return;
      await api('settings', 'PUT', { notifyChannel: ch.id });
      cachedSettings = null;
      toast('定时任务推送通道已切换为：' + ch.name);
      await render();
    });
    grid.append(card);
  }
  wrap.append(grid);
  if (extraNotice) wrap.append(el('div', 'notice warn', extraNotice));
  return panel('定时任务推送通道（可随时切换）', wrap);
}

/* WeChat Page */
async function wechatPage(target) {
  const data = await api('wechat/status');
  header(target, '微信连接', '绑定个人微信 ClawBot，在微信里直接对话创建任务并接收推送', button('刷新状态', render));
  target.append(channelSwitcherPanel(data.notifyChannel));

  const steps = el('div', 'wx-steps');
  const stepData = [
    { done: data.bound, title: '1. 扫码登录绑定', desc: data.bound ? '已于 ' + date(data.boundAt) + ' 绑定' : '点击下方生成二维码并扫码确认' },
    { done: Boolean(data.lastMessage), title: '2. 主动发送消息', desc: data.lastMessage ? '最近消息：' + date(data.lastMessage) : '在微信向 ClawBot 发任意消息建立会话' },
    { done: data.state === 'bound' && !data.pushBlock, title: '3. 验证推送连通', desc: !data.pushBlock && data.bound ? '通道就绪，可点击发送测试消息' : '完成前两步后即可发送测试消息' }
  ];
  for (const s of stepData) {
    const card = el('div', 'wx-step' + (s.done ? ' done' : ''));
    card.append(el('strong', '', (s.done ? '✅ ' : '○ ') + s.title), el('span', 'muted small', s.desc));
    steps.append(card);
  }

  const info = el('div', 'stack'), qr = el('div', 'stack'), actions = el('div', 'row');
  const statusRow = el('div', 'row');
  statusRow.append(tags(data.state), el('span', 'muted small', '最近轮询：' + date(data.lastPoll) + ' · 最近消息：' + date(data.lastMessage)));
  info.append(steps, statusRow);
  if (!data.keepaliveHours) {
    info.append(el('div', 'notice', '🔕 微信通道自动保活提醒已关闭（可在「模型与设置 → 配额与时区」中开启，推荐 48 小时）。'));
  } else if (data.bound && data.lastMessage) {
    info.append(el('div', data.keepaliveSent ? 'notice warn' : 'notice info',
      data.keepaliveSent
        ? '🔔 已发送微信保活提醒：请在微信中直接回个 1 即可续期，并自动重新推送最近 24 小时因断联失败的消息。'
        : `🔔 自动保活提醒已开启（每 ${data.keepaliveHours} 小时）· 预计下次提醒：${date(data.keepaliveDueAt)}（08:00–22:59 发送，微信回 1 即可零额度续期）`
    ));
  } else {
    info.append(el('div', 'notice info', `🔔 自动保活提醒已开启（每 ${data.keepaliveHours} 小时）：建立微信会话后，到期前会自动发送极简提醒，微信回个 1 即可续期不断联。`));
  }
  for (const warning of [data.pushBlock, data.pollError, data.deliveryError]) {
    if (warning) info.append(el('div', 'notice warn', '⚠️ ' + warning));
  }

  const begin = button(data.bound ? '重新生成绑定码' : '生成登录二维码', async () => {
    const marker = ++qrGeneration;
    const code = await api('wechat/qr/start', 'POST', {});
    const img = Object.assign(el('img', 'qr'), { alt: '请用微信扫描此登录二维码', width: 214, height: 214 });
    img.src = /^data:image\/(?:png|jpeg);base64,[\w+/=]+$/.test(code.image) ? code.image : await QRCode.toDataURL(code.image, { width: 214, margin: 2 });
    const note = el('div', 'notice info', '请使用本人微信扫描二维码并在手机端点击确认。');
    qr.replaceChildren(img, note);
    const poll = async (pin = '') => {
      if (marker !== qrGeneration || page() !== 'wechat' || Date.now() >= code.expires) return;
      const status = (await api('wechat/qr/status', 'POST', { pin })).state;
      if (marker !== qrGeneration || page() !== 'wechat') return;
      if (status === 'confirmed') { toast('已绑定成功，请在微信中给机器人发一条消息'); await render(); return; }
      if (['expired', 'verify_code_blocked', 'binded_redirect'].includes(status)) {
        note.className = 'notice error';
        note.textContent = status === 'binded_redirect' ? '该微信已绑定，若需更换请先在微信端解除原绑定后重新扫码。' : '二维码已失效，请重新生成。';
        return;
      }
      if (status.includes('need_verifycode')) {
        const form = el('form', 'stack'), submit = el('button', 'primary', '提交验证码');
        form.append(field('微信显示的数字验证码', 'pin'), submit);
        form.onsubmit = event => {
          event.preventDefault();
          form.remove();
          void poll(form.elements.pin.value).catch(error => { note.className = 'notice error'; note.textContent = error.message; });
        };
        note.textContent = '手机端需要验证，请输入微信显示的数字验证码。';
        qr.querySelector('form')?.remove();
        qr.append(form);
        return;
      }
      note.textContent = status === 'scaned' ? '✅ 已扫码，请在手机微信端点击确认。' : '等待微信扫码或确认…';
      if (Date.now() < code.expires) setTimeout(() => { void poll().catch(error => { note.className = 'notice error'; note.textContent = error.message; }); }, 1200);
      else { note.className = 'notice error'; note.textContent = '二维码已过期，请重新生成。'; }
    };
    void poll().catch(error => { note.className = 'notice error'; note.textContent = error.message; });
  }, 'primary');

  actions.append(begin);
  if (data.bound) {
    actions.append(
      button('发送测试消息', async () => {
        await api('wechat/test', 'POST', {});
        toast('iLink 已接受测试消息，请在微信查收');
      }, 'soft-primary'),
      button('解除绑定', async () => {
        if (!window.confirm('确认解除微信绑定？')) return;
        await api('wechat/unbind', 'POST', {});
        toast('已解除微信绑定');
        await render();
      }, 'danger')
    );
  }
  info.append(actions, qr);
  target.append(panel('个人微信 ClawBot 连接', info));
}

/* Telegram Page */
async function telegramPage(target) {
  const data = await api('telegram/status');
  header(target, 'Telegram 连接', '绑定个人 Telegram Bot：Webhook 秒回对话、定时任务永久推送，无需任何手动续期', button('刷新状态', render));

  const switchTip = data.bound && data.notifyChannel === 'wechat'
    ? '💡 Telegram 已绑定成功，但当前推送通道仍为「仅微信」——点击上方「仅 Telegram」或「微信 + Telegram 双推」即可立即生效。'
    : '';
  target.append(channelSwitcherPanel(data.notifyChannel, switchTip));

  const steps = el('div', 'wx-steps');
  const stepData = [
    { done: data.configured, title: '1. 配置 Bot Token', desc: data.configured ? '@' + data.botUsername + ' · Webhook 已注册' : '在 @BotFather 创建 Bot 后粘贴 Token' },
    { done: data.bound, title: '2. 绑定所有者账号', desc: data.bound ? '已绑定 ' + (data.ownerName || '本人账号') : '点击一键绑定链接或在 TG 发送绑定码' },
    { done: data.bound && !data.deliveryError, title: '3. 永久稳定推送', desc: data.bound ? '无需手动续期，随时可测试连通性' : '完成前两步后即可测试推送' }
  ];
  for (const s of stepData) {
    const card = el('div', 'wx-step' + (s.done ? ' done' : ''));
    card.append(el('strong', '', (s.done ? '✅ ' : '○ ') + s.title), el('span', 'muted small', s.desc));
    steps.append(card);
  }

  const info = el('div', 'stack');
  const statusRow = el('div', 'row');
  statusRow.append(
    tags(data.state),
    el('span', 'muted small',
      (data.botUsername ? 'Bot：@' + data.botUsername + ' · ' : '') +
      (data.ownerName ? '所有者：' + data.ownerName + ' · ' : '') +
      '最近消息：' + date(data.lastMessage) + ' · 最近推送：' + date(data.lastDelivery))
  );
  info.append(steps, statusRow);
  if (data.deliveryError) info.append(el('div', 'notice warn', '⚠️ ' + data.deliveryError));

  // Token Setup Form
  const setupForm = el('form', 'stack-sm');
  const tokenLabel = el('label');
  tokenLabel.append(
    el('span', '', data.configured ? 'Telegram Bot Token（已加密保存，留空可直接重新注册 Webhook）' : 'Telegram Bot Token（从 @BotFather 获取）'),
    el('span', 'hint', 'Token 经 AES-GCM 加密存放在 D1 中，系统会自动向 Telegram 注册带密钥验签的 Webhook')
  );
  const tokenRow = el('div', 'input-action');
  const tokenInput = Object.assign(el('input'), {
    type: 'password',
    name: 'token',
    autocomplete: 'off',
    placeholder: data.configured ? '留空保持原 Token，或粘贴新 Token 替换' : '粘贴类似 123456789:AAEC... 的 Bot Token'
  });
  const saveBtn = el('button', 'primary', data.configured ? '更新 / 重注册 Webhook' : '保存并注册 Webhook');
  tokenRow.append(tokenInput, saveBtn);
  tokenLabel.append(tokenRow);
  setupForm.append(tokenLabel);
  setupForm.onsubmit = event => {
    event.preventDefault();
    void working(saveBtn, async () => {
      const res = await api('telegram/setup', 'POST', { token: tokenInput.value.trim() });
      tokenInput.value = '';
      toast(res.bound ? '已更新 Telegram Webhook 配置' : 'Bot 已连接，请完成下方一键绑定');
      await render();
    });
  };
  info.append(setupForm);

  // One-click Owner Binding Box
  if (data.configured && (!data.bound || data.bindCode)) {
    const bindBox = el('div', 'notice info stack-sm');
    bindBox.append(el('strong', '', data.bound ? '🔐 重新绑定 Telegram 所有者（仅绑定后的本人账号可对话）' : '🔐 第二步：在 Telegram 中完成所有者绑定（防止他人误用）'));
    if (data.bindCode) {
      const cmd = '/bind ' + data.bindCode;
      bindBox.append(el('span', 'small', '有效期至 ' + date(data.bindCodeExpires) + '：点击下方按钮在 Telegram 中点一下「Start / 开始」，或手动给 @' + data.botUsername + ' 发送：' + cmd));
      const bindBtns = el('div', 'row');
      if (data.deepLink) {
        const link = anchor('✈ 打开 Telegram 一键绑定 ↗', data.deepLink, 'btn-link primary');
        link.target = '_blank';
        link.rel = 'noopener noreferrer';
        bindBtns.append(link);
      }
      bindBtns.append(
        button('复制 ' + cmd, () => copyText(cmd, '已复制绑定指令：' + cmd), 'sm'),
        button('我已绑定，刷新状态', render, 'sm soft-primary'),
        button('重新生成绑定码', async () => {
          await api('telegram/bind-code', 'POST', {});
          toast('已生成新的绑定码');
          await render();
        }, 'sm')
      );
      bindBox.append(bindBtns);
    } else {
      bindBox.append(
        el('span', 'small', '绑定码已过期，点击下方按钮重新生成一键绑定链接。'),
        button('生成绑定码', async () => {
          await api('telegram/bind-code', 'POST', {});
          toast('已生成新的绑定码');
          await render();
        }, 'soft-primary sm')
      );
    }
    info.append(bindBox);
  }

  // Test / Rebind / Unbind Actions
  if (data.configured) {
    const actions = el('div', 'row');
    if (data.bound) {
      actions.append(
        button('发送测试消息', async () => {
          await api('telegram/test', 'POST', {});
          toast('Telegram 测试消息已发送，请在客户端查收');
          await render();
        }, 'soft-primary'),
        button('更换绑定账号', async () => {
          await api('telegram/bind-code', 'POST', {});
          toast('已生成新绑定码，请在目标 Telegram 账号中打开链接');
          await render();
        })
      );
    }
    actions.append(
      button('解除 Telegram 绑定', async () => {
        if (!window.confirm('确认移除 Telegram Bot 配置并删除 Webhook？')) return;
        await api('telegram/unbind', 'POST', {});
        toast('已解除 Telegram 绑定');
        await render();
      }, 'danger')
    );
    info.append(actions);
    if (data.webhookUrl) {
      info.append(el('span', 'muted small', 'Webhook 地址：' + data.webhookUrl + '（启用 Secret Token 验签，零轮询额度消耗）'));
    }
  }

  target.append(panel('Telegram Bot 配置与所有者绑定', info));
}

/* Settings & Revamped API Onboarding Page */
async function settingsPage(target) {
  const config = await api('settings');
  cachedSettings = config;
  setZone(config.timezone);
  header(target, '模型与设置', '一键接入主流大模型 API，支持免保存即时测通与自动拉取模型列表');

  const form = el('form', 'stack');

  // --- Section 1: Guided AI Model API Onboarding ---
  const aiPanel = el('div', 'stack');

  // 4-Step Progress Strip
  const stepper = el('div', 'stepper');
  const stepEls = ['选择服务商', '填写凭证与模型', '测试连接', '保存生效'].map((label, idx) => {
    const pill = el('div', 'step-pill');
    pill.append(el('span', 'step-num', String(idx + 1)), el('span', '', label));
    stepper.append(pill);
    return pill;
  });

  // Detect active preset
  const detectPreset = () => {
    if (config.provider === 'workers') return 'workers';
    const norm = (config.baseUrl || '').replace(/\/+$/, '');
    const hit = providerPresets.find(p => p.provider === 'custom' && p.baseUrl && norm.startsWith(p.baseUrl));
    return hit ? hit.id : 'custom';
  };
  let selectedPresetId = detectPreset();
  let lastTestOk = Boolean(config.modelStatus?.ok);

  // Provider Preset Grid
  const presetWrap = el('div', 'stack-sm');
  presetWrap.append(el('span', 'muted small', '第一步：选择 AI 模型服务商（点击自动填充 Base URL 与推荐模型）'));
  const presetGrid = el('div', 'preset-grid');
  const presetBtns = new Map();

  // Hidden / Controlled Inputs
  const providerSelect = field('接入模式', 'provider', config.provider, {
    workers: 'Cloudflare Workers AI（内置免 Key）',
    custom: 'OpenAI Compatible（自定义 / 第三方 API）'
  });
  const baseUrlField = field('API Base URL', 'baseUrl', config.baseUrl, null, 'text', '例如 https://api.deepseek.com/v1（程序会自动补全 /chat/completions）');
  const modelKeyField = field(
    config.modelKeySet ? 'API Key（已加密保存，留空保持不变）' : 'API Key',
    'modelKey', '', null, 'password', '使用 AES-GCM 加密存储于 D1，不会明文回显'
  );
  const clearModelField = field('清除已保存的模型 API Key', 'clearModel', false, null, 'checkbox');

  // Model Input + Fetch Models Button + Quick Chips
  const modelWrap = el('div', 'stack-sm');
  const modelLabel = el('label');
  modelLabel.append(el('span', '', '模型名称'), el('span', 'hint', '可直接输入，或点击推荐模型 / 拉取服务商模型列表'));
  const modelRow = el('div', 'input-action');
  const modelInput = Object.assign(el('input'), {
    name: 'model', value: config.model, required: true, placeholder: '输入模型名称'
  });
  modelInput.setAttribute('list', 'model-datalist');
  const dataList = el('datalist');
  dataList.id = 'model-datalist';
  const fetchModelsBtn = button('拉取模型列表', async () => {
    const f = form.elements;
    const res = await api('model/models', 'POST', { baseUrl: f.baseUrl.value.trim(), modelKey: f.modelKey.value.trim() });
    if (!res.models.length) { toast('该服务商返回了空模型列表', true); return; }
    if (!f.model.value.trim() || !res.models.includes(f.model.value.trim())) {
      f.model.value = res.models[0];
      syncApiUi();
    }
    updateModelSuggestions(res.models, false);
    toast('已拉取 ' + res.models.length + ' 个对话模型（已按新版本优先排序）');
  }, 'soft-primary');
  modelRow.append(modelInput, fetchModelsBtn);
  modelLabel.append(modelRow, dataList);
  const modelChips = el('div', 'chip-row');
  modelWrap.append(modelLabel, modelChips);

  let currentModelList = [];
  let expandModels = false;
  const updateModelSuggestions = (list, expanded = false) => {
    currentModelList = list;
    expandModels = expanded;
    dataList.replaceChildren(...list.map(id => option(id, id)));
    modelChips.replaceChildren();
    const visible = expanded ? list : list.slice(0, 10);
    for (const id of visible) {
      const c = el('button', 'chip' + (modelInput.value === id ? ' active' : ''), id);
      c.type = 'button';
      c.onclick = () => {
        modelInput.value = id;
        for (const btn of modelChips.children) btn.classList.toggle('active', btn.textContent === id);
        syncApiUi();
      };
      modelChips.append(c);
    }
    if (list.length > 10) {
      const toggle = el('button', 'chip soft-primary', expanded ? '收起列表' : '展开全部（共 ' + list.length + ' 个）');
      toggle.type = 'button';
      toggle.onclick = () => updateModelSuggestions(currentModelList, !expandModels);
      modelChips.append(toggle);
    }
  };

  // Live Test Diagnostic Banner
  const diagBox = el('div', 'notice ' + (config.modelStatus?.ok ? 'good' : config.modelStatus ? 'error' : 'info'));
  const renderDiag = (status, note = '') => {
    if (!status) {
      diagBox.className = 'notice info';
      diagBox.textContent = '💡 填写上方信息后，点击「测试当前配置」即可在不保存的情况下验证连通性与 JSON 结构化输出。';
      return;
    }
    if (status.ok) {
      diagBox.className = 'notice good';
      const ms = status.durationMs ? ' · 延迟 ' + status.durationMs + ' ms' : '';
      const suffix = status.draft ? '（当前草稿测试通过，请点击底部「保存设置」生效）' : '（已保存配置运行正常）';
      diagBox.textContent = '✅ 连接测试通过 · 结构化输出正常' + ms + ' ' + suffix;
    } else {
      diagBox.className = 'notice error';
      diagBox.textContent = '❌ 测试失败：' + (status.error || note || '请检查 Base URL、模型名称与 API Key');
    }
  };
  renderDiag(config.modelStatus);

  const testModelBtn = button('⚡ 测试当前配置（免保存）', async () => {
    const f = form.elements;
    const payload = {
      provider: f.provider.value,
      model: f.model.value.trim(),
      baseUrl: f.baseUrl.value.trim(),
      modelKey: f.modelKey.value.trim()
    };
    try {
      const res = await api('model/test', 'POST', payload);
      if (res.quota) applyQuota(res.quota);
      lastTestOk = true;
      renderDiag(res);
      syncApiUi();
      toast('连接与结构化输出测试通过（' + res.durationMs + ' ms）');
    } catch (err) {
      if (err.payload?.quota) applyQuota(err.payload.quota);
      lastTestOk = false;
      renderDiag(err.payload || { ok: false, error: err.message });
      syncApiUi();
      throw err;
    }
  }, 'soft-primary');

  const webSearchField = field('🌐 启用模型自带联网搜索（对话实时查资料 & 定时资讯/AI 任务自动联网）', 'webSearch', config.webSearch ?? true, null, 'checkbox');
  const webSearchStatus = el('div', 'notice info');

  const describeNativeSearch = (provider, baseUrl, modelName, enabled) => {
    if (!enabled) return { cls: 'notice', text: '⚪ 模型自带联网搜索已关闭（将仅使用 RSS / 白名单网址或外部搜索接口）。' };
    if (provider !== 'custom') return { cls: 'notice', text: '⚪ Cloudflare Workers AI 不提供内置网页搜索；切换为 GroqCloud / Gemini / 通义千问 / 智谱 / OpenRouter 即可开启原生联网。' };
    let host = '';
    try { host = new URL(baseUrl).hostname.toLowerCase(); } catch { host = ''; }
    if (host === 'generativelanguage.googleapis.com') {
      return { cls: 'notice good', text: '✅ 已就绪：将自动通过 Google Gemini 原生 Google Search 进行实时联网并附带参考链接。' };
    }
    if (host === 'api.groq.com') {
      if (/(?:gpt-oss|compound)/i.test(modelName)) {
        return { cls: 'notice good', text: '✅ 已就绪：' + modelName + ' 支持 Groq 内置 browser_search 实时网页搜索。' };
      }
      return { cls: 'notice warn', text: 'ℹ️ 当前 Groq 模型（' + (modelName || '未填') + '）不含内置网页搜索；切换为 openai/gpt-oss-120b 或 openai/gpt-oss-20b 即可启用 Groq 免费内置联网！' };
    }
    if (host === 'dashscope.aliyuncs.com') return { cls: 'notice good', text: '✅ 已就绪：将自动启用通义千问原生联网搜索（enable_search）。' };
    if (host === 'open.bigmodel.cn') return { cls: 'notice good', text: '✅ 已就绪：将自动启用智谱 GLM 原生联网搜索（web_search）。' };
    if (host === 'openrouter.ai') return { cls: 'notice good', text: '✅ 已就绪：将自动启用 OpenRouter 联网插件（web）。' };
    return { cls: 'notice', text: '⚪ 当前接口未识别到原生联网参数；如需全网搜索可切换上述支持联网的模型，或在下方填写外部搜索接口。' };
  };

  const syncApiUi = () => {
    const f = form.elements;
    const isCustom = f.provider.value === 'custom';
    baseUrlField.hidden = !isCustom;
    modelKeyField.hidden = !isCustom;
    clearModelField.hidden = !isCustom || !config.modelKeySet;
    fetchModelsBtn.hidden = !isCustom;

    const ns = describeNativeSearch(f.provider.value, f.baseUrl.value.trim(), f.model.value.trim(), f.webSearch.checked);
    webSearchStatus.className = ns.cls;
    webSearchStatus.textContent = ns.text;

    const hasCreds = !isCustom || (Boolean(f.baseUrl.value.trim()) && (Boolean(f.modelKey.value.trim()) || config.modelKeySet));
    const hasModel = Boolean(f.model.value.trim());
    stepEls[0].className = 'step-pill done';
    stepEls[1].className = 'step-pill ' + (hasCreds && hasModel ? 'done' : 'active');
    stepEls[2].className = 'step-pill ' + (lastTestOk ? 'done' : hasCreds && hasModel ? 'active' : '');
    stepEls[3].className = 'step-pill ' + (lastTestOk ? 'active' : '');
  };

  for (const preset of providerPresets) {
    const b = el('button', 'preset-card' + (selectedPresetId === preset.id ? ' selected' : ''));
    b.type = 'button';
    const top = el('div', 'preset-card-head');
    top.append(el('strong', '', preset.name), el('span', 'tag' + (preset.id === 'workers' ? ' good' : ''), preset.tag));
    b.append(top, el('small', '', preset.desc));
    b.onclick = () => {
      selectedPresetId = preset.id;
      for (const [id, btn] of presetBtns) btn.classList.toggle('selected', id === preset.id);
      const f = form.elements;
      f.provider.value = preset.provider;
      if (preset.provider === 'workers') {
        f.baseUrl.value = '';
        f.model.value = preset.defaultModel;
      } else {
        if (preset.baseUrl) f.baseUrl.value = preset.baseUrl;
        if (preset.defaultModel) f.model.value = preset.defaultModel;
      }
      lastTestOk = false;
      updateModelSuggestions(preset.models);
      renderDiag(null);
      syncApiUi();
    };
    presetBtns.set(preset.id, b);
    presetGrid.append(b);
  }
  presetWrap.append(presetGrid);

  const credGrid = el('div', 'split');
  credGrid.append(providerSelect, baseUrlField);
  const keyGrid = el('div', 'split');
  keyGrid.append(modelKeyField, clearModelField);

  const testActionRow = el('div', 'row spaced');
  testActionRow.append(testModelBtn, el('span', 'muted small', '测试会校验对话接口及 JSON 任务解析能力'));

  // Collapsible Advanced Model Params
  const advanced = el('details', 'advanced-box');
  advanced.append(el('summary', '', '高级模型参数（最大输出 Token / Temperature / 系统提示词）'));
  const advStack = el('div', 'stack');
  const advGrid = el('div', 'split');
  advGrid.append(
    field('最大输出 Token（128–4096）', 'maxTokens', config.maxTokens, null, 'number'),
    field('Temperature（0–2）', 'temperature', config.temperature, null, 'number')
  );
  advGrid.querySelector('[name=temperature]').step = '0.1';
  advStack.append(advGrid, field('自定义系统提示词（补充回答风格与偏好）', 'system', config.system, null, 'textarea'));
  advanced.append(advStack);

  aiPanel.append(stepper, presetWrap, credGrid, keyGrid, modelWrap, webSearchField, webSearchStatus, testActionRow, diagBox, advanced);
  form.append(panel('AI 模型接入向导', aiPanel));

  // --- Section 2: Network, Approved Hosts & Search API ---
  const network = el('div', 'stack');
  const hostsList = [...config.hosts];
  const hostBox = el('div', 'stack-sm');
  hostBox.append(
    el('span', 'small', '已批准的任务来源域名（最多 30 个）'),
    el('span', 'muted small', '内置免审批域名：' + (config.builtinHosts || []).join(' · '))
  );
  const hostTagsWrap = el('div', 'host-tags');
  const renderHostTags = () => {
    hostTagsWrap.replaceChildren();
    if (!hostsList.length) {
      hostTagsWrap.append(el('span', 'muted small', '暂无自定义域名，在下方输入域名或粘贴任意 HTTPS 链接即可添加'));
      return;
    }
    hostsList.forEach((host, idx) => {
      const chip = el('span', 'host-tag');
      chip.append(el('span', '', host));
      const rm = el('button', '', '×');
      rm.type = 'button';
      rm.setAttribute('aria-label', '移除域名 ' + host);
      rm.onclick = () => { hostsList.splice(idx, 1); renderHostTags(); };
      chip.append(rm);
      hostTagsWrap.append(chip);
    });
  };
  const addHostRow = el('div', 'input-action');
  const hostInput = Object.assign(el('input'), { type: 'text', placeholder: '输入域名或粘贴完整链接（如 https://example.com/rss），自动提取域名' });
  const addHost = () => {
    const raw = hostInput.value.trim();
    if (!raw) return;
    let hostname = raw;
    try {
      const parsed = new URL(/^https?:\/\//i.test(raw) ? raw : 'https://' + raw);
      hostname = parsed.hostname.toLowerCase();
    } catch {
      toast('请输入有效的公开域名或 HTTPS 链接', true);
      return;
    }
    if (!hostsList.includes(hostname)) {
      if (hostsList.length >= 30) { toast('最多批准 30 个域名', true); return; }
      hostsList.push(hostname);
      renderHostTags();
    }
    hostInput.value = '';
  };
  hostInput.addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); addHost(); } });
  const addHostBtn = el('button', '', '添加域名');
  addHostBtn.type = 'button';
  addHostBtn.onclick = addHost;
  addHostRow.append(hostInput, addHostBtn);
  hostBox.append(hostTagsWrap, addHostRow);
  renderHostTags();

  const searchPresetWrap = el('div', 'stack-sm');
  searchPresetWrap.append(el('span', 'muted small', '外部搜索服务商（点击一键填充，填好 API Key 后可直接测试；配置后对话与定时任务优先使用）'));
  const searchPresetGrid = el('div', 'preset-grid');
  const searchPresetBtns = new Map();
  const detectSearchPreset = urlStr => {
    const clean = (urlStr || '').trim();
    if (!clean) return '';
    const hit = searchPresets.find(p => p.url && clean.startsWith(p.url));
    return hit ? hit.id : 'custom';
  };
  let selectedSearchId = detectSearchPreset(config.searchUrl);

  const searchGrid = el('div', 'split');
  searchGrid.append(
    field('搜索接口地址（可选）', 'searchUrl', config.searchUrl, null, 'text', '支持 Exa / Tavily / Brave 或返回 results 数组的自定义 GET 接口'),
    field(config.searchKeySet ? '搜索 API Key（已加密保存，留空保留）' : '搜索 API Key（可选）', 'searchKey', '', null, 'password', '使用 AES-GCM 加密存储；Exa 自动使用 x-api-key 请求头')
  );
  const searchDiag = el('div', 'notice info');
  searchDiag.hidden = !config.searchUrl;
  searchDiag.textContent = config.searchUrl ? '💡 已配置外部搜索接口，可点击「⚡ 测试搜索接口（免保存）」验证连通性。' : '';

  for (const sp of searchPresets) {
    const b = el('button', 'preset-card' + (selectedSearchId === sp.id ? ' selected' : ''));
    b.type = 'button';
    const top = el('div', 'preset-card-head');
    top.append(el('strong', '', sp.name), el('span', 'tag' + (sp.id === 'exa' ? ' good' : ''), sp.tag));
    b.append(top, el('small', '', sp.desc));
    b.onclick = () => {
      selectedSearchId = sp.id;
      for (const [id, btn] of searchPresetBtns) btn.classList.toggle('selected', id === sp.id);
      if (sp.url) form.elements.searchUrl.value = sp.url;
      else form.elements.searchUrl.focus();
      searchDiag.hidden = false;
      searchDiag.className = 'notice info';
      searchDiag.textContent = sp.id === 'exa'
        ? '💡 已选中 Exa Search（POST https://api.exa.ai/search），粘贴 Exa API Key 后点击下方测试并保存即可生效。'
        : '💡 已填充 ' + sp.name + ' 接口地址，填入 API Key 后点击下方测试并保存即可生效。';
    };
    searchPresetBtns.set(sp.id, b);
    searchPresetGrid.append(b);
  }
  searchPresetWrap.append(searchPresetGrid);

  const searchFoot = el('div', 'row spaced');
  const searchTestBtn = button('⚡ 测试搜索接口（免保存）', async () => {
    const f = form.elements;
    try {
      const res = await api('search/test', 'POST', { searchUrl: f.searchUrl.value.trim(), searchKey: f.searchKey.value.trim() });
      searchDiag.hidden = false;
      searchDiag.className = 'notice good';
      searchDiag.textContent = `✅ 搜索测试通过 · 返回 ${res.count} 条结果 · 耗时 ${res.durationMs} ms` + (res.sampleTitle ? `（示例：${res.sampleTitle}）` : '');
      toast('搜索接口测试通过（' + res.durationMs + ' ms）');
    } catch (err) {
      searchDiag.hidden = false;
      searchDiag.className = 'notice error';
      searchDiag.textContent = '❌ 搜索测试失败：' + err.message;
      throw err;
    }
  }, 'soft-primary sm');
  searchFoot.append(field('清除已保存的搜索 API Key', 'clearSearch', false, null, 'checkbox'), searchTestBtn);
  network.append(hostBox, searchPresetWrap, searchGrid, searchFoot, searchDiag);
  form.append(panel('联网白名单与搜索接口', network));

  // --- Section 3: Quota, Timezone & Memory ---
  const quotaWrap = el('div', 'stack');
  const resources = el('div', 'split');
  resources.append(
    field('默认时区（IANA）', 'timezone', config.timezone),
    field('每日任务执行上限（0–1440）', 'runs', config.runs, null, 'number', '每 10 分钟高频监控每天消耗 144 次，建议设为 300–600 以免晚间任务积压到次日 08:00'),
    field('每日 AI 调用上限（0–5000）', 'calls', config.calls, null, 'number', 'Workers AI 免费额度建议 25–50；自有第三方 API 可设 500–5000（0=禁用）'),
    field('每日微信轮询上限（0–1440）', 'polls', config.polls, null, 'number'),
    field('定时任务推送通道', 'notifyChannel', config.notifyChannel || 'wechat', {
      wechat: '仅微信 ClawBot',
      telegram: '仅 Telegram（无需续期）',
      both: '微信 + Telegram 双推'
    }),
    field('微信上下文时限（小时，0 由 iLink 决定）', 'contextHours', config.contextHours, null, 'number'),
    field('微信保活提醒间隔（小时，0=关闭，默认 48）', 'keepaliveHours', config.keepaliveHours ?? 48, null, 'number', '满设定小时且处于 08:00–22:59 时主动喊你回个 1 续期，防止错误 -2 断联'),
    field('启用微信每分钟轮询', 'poll', config.poll, null, 'checkbox')
  );
  const runQuotaPresets = el('div', 'chip-row');
  runQuotaPresets.append(el('span', 'muted small', '任务执行上限快捷填入：'));
  for (const [label, value] of [
    ['常规推荐 (300)', 300],
    ['高频监控 (600)', 600],
    ['全天候放开 (1440)', 1440]
  ]) {
    const c = el('button', 'chip', label);
    c.type = 'button';
    c.onclick = () => { form.elements.runs.value = String(value); toast('已填入每日任务执行上限：' + value + '，请点击底部保存'); };
    runQuotaPresets.append(c);
  }
  const quotaPresets = el('div', 'chip-row');
  quotaPresets.append(el('span', 'muted small', 'AI 调用上限快捷填入：'));
  for (const [label, value] of [
    ['Workers AI 免费推荐 (25)', 25],
    ['日常使用 (200)', 200],
    ['自有 API 高额度 (2000)', 2000]
  ]) {
    const c = el('button', 'chip', label);
    c.type = 'button';
    c.onclick = () => { form.elements.calls.value = String(value); toast('已填入每日 AI 调用上限：' + value + '，请点击底部保存'); };
    quotaPresets.append(c);
  }
  const keepalivePresets = el('div', 'chip-row');
  keepalivePresets.append(el('span', 'muted small', '微信保活提醒快捷填入：'));
  for (const [label, value] of [
    ['关闭 (0h)', 0],
    ['稳妥推荐 (48h)', 48],
    ['宽松 (72h)', 72]
  ]) {
    const c = el('button', 'chip', label);
    c.type = 'button';
    c.onclick = () => { form.elements.keepaliveHours.value = String(value); toast('已填入微信保活提醒间隔：' + (value ? value + ' 小时' : '关闭') + '，请点击底部保存'); };
    keepalivePresets.append(c);
  }
  quotaWrap.append(resources, runQuotaPresets, quotaPresets, keepalivePresets);
  form.append(
    panel('配额与时区', quotaWrap),
    panel('长期记忆开关', field('启用 AI 长期记忆（对话中可记住你的偏好与习惯）', 'memory', config.memory, null, 'checkbox'))
  );

  const submit = formActions(form, '保存全部设置');
  form.onsubmit = event => {
    event.preventDefault();
    void working(submit, async () => {
      const f = form.elements;
      const data = {};
      for (const key of ['provider', 'model', 'baseUrl', 'system', 'searchUrl', 'timezone', 'notifyChannel']) data[key] = f[key].value;
      for (const key of ['maxTokens', 'temperature', 'runs', 'calls', 'polls', 'contextHours', 'keepaliveHours']) data[key] = Number(f[key].value);
      for (const key of ['poll', 'memory', 'webSearch']) data[key] = f[key].checked;
      data.hosts = hostsList;
      data.modelKey = f.clearModel.checked ? null : f.modelKey.value;
      data.searchKey = f.clearSearch.checked ? null : f.searchKey.value;
      await api('settings', 'PUT', data);
      cachedSettings = null;
      toast('设置已保存生效');
      await render();
    });
  };

  target.append(form);

  // Initialize preset suggestions & dynamic field visibility
  const activePreset = providerPresets.find(p => p.id === selectedPresetId);
  updateModelSuggestions(activePreset?.models || []);
  form.addEventListener('change', syncApiUi);
  form.addEventListener('input', syncApiUi);
  syncApiUi();

  // --- Section 4: Memory Rows ---
  const rows = await api('memory');
  const memory = el('div', 'stack-sm');
  if (!rows.length) memory.append(empty('暂无已保存的长期记忆'));
  for (const record of rows) {
    const item = el('div', 'task-item');
    const body = el('div', 'task-item-body');
    body.append(el('h3', '', record.key), renderRichMessage(record.value));
    const actions = el('div', 'task-actions');
    actions.append(
      button('编辑', () => memoryEditor(record), 'sm'),
      button('删除', async () => {
        if (!window.confirm('确认删除这条记忆？')) return;
        await api('memory', 'DELETE', { key: record.key });
        await render();
      }, 'sm danger')
    );
    item.append(body, actions);
    memory.append(item);
  }
  const memHeadActions = el('div', 'row');
  memHeadActions.append(
    button('+ 添加记忆', () => memoryEditor(), 'sm'),
    button('清空全部', async () => {
      if (!window.confirm('确认清空全部长期记忆？')) return;
      await api('memory', 'DELETE', { confirm: '清空记忆' });
      await render();
    }, 'sm danger')
  );
  target.append(panel(`已保存的长期记忆（共 ${rows.length} 条 · 对话每次自动载入最近 25 条）`, memory, memHeadActions));
}

function memoryEditor(record) {
  const form = el('form', 'stack');
  form.append(
    field('记忆名称（最多 100 字）', 'key', record?.key ?? ''),
    field('记忆内容（最多 4000 字）', 'value', record?.value ?? '', null, 'textarea')
  );
  form.elements.key.readOnly = !!record;
  form.elements.key.required = true;
  form.elements.value.required = true;
  form.elements.key.maxLength = 100;
  form.elements.value.maxLength = 4000;
  const submit = formActions(form, '保存记忆', true);
  form.onsubmit = event => {
    event.preventDefault();
    void working(submit, async () => {
      await api('memory', 'PUT', { key: form.elements.key.value, value: form.elements.value.value });
      $('#dialog').close();
      toast('记忆已保存');
      await render();
    });
  };
  openDialog(record ? '编辑记忆' : '添加记忆', form);
}

/* Router */
async function render() {
  const current = page(), marker = ++generation;
  qrGeneration++;
  const content = el('div');
  try {
    if (app.hidden && current !== 'overview') {
      const cfg = await api('settings');
      cachedSettings = cfg;
      setZone(cfg.timezone);
    }
    if (current === 'overview') await overview(content);
    if (current === 'chat') conversation(content);
    if (current === 'tasks') await tasksPage(content);
    if (current === 'runs') await runsPage(content);
    if (current === 'wechat') await wechatPage(content);
    if (current === 'telegram') await telegramPage(content);
    if (current === 'settings') await settingsPage(content);
  } catch (error) {
    if (marker !== generation) return;
    if (error.status === 401 || error.status === 503 && app.hidden) {
      await showAccessPage(error, () => marker === generation);
      return;
    }
    content.append(el('div', 'notice error', '❌ ' + error.message));
  }
  if (marker !== generation) return;
  closeSetup();
  login.hidden = true;
  app.hidden = false;
  $('#breadcrumb').textContent = names[current];
  for (const a of document.querySelectorAll('[data-page]')) {
    a.setAttribute('aria-current', a.dataset.page === current ? 'page' : 'false');
  }
  workspace.replaceChildren(...content.childNodes);
  startQuotaPolling();
  if (current === 'overview') updateLiveQuotaUI();
  else {
    updateLiveQuotaUI();
    void refreshQuota(false);
  }
}

document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible' && !app.hidden) void refreshQuota(false);
});
window.addEventListener('hashchange', render);
void render();
