import { day, dict, Problem, publicUrl, readText, remote, reserve, str, unseal } from './core.ts';
import type { Env, Settings } from './core.ts';

export interface ModelOptions {
  apiKey?: string;
  skipQuota?: boolean;
  allowTextFallback?: boolean;
  noFallback?: boolean;
}

function apiErrorHint(status: number, rawBody: string): string {
  let detail = '';
  try {
    const raw = JSON.parse(rawBody);
    const parsed = dict(Array.isArray(raw) ? raw[0] : raw);
    const err = dict(parsed.error);
    detail = str(err.message ?? parsed.message ?? parsed.detail, 220);
  } catch {
    detail = str(rawBody.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' '), 120);
  }
  const hint = status === 401 ? 'API Key 无效或已过期'
    : status === 403 ? '权限不足或区域受限'
    : status === 404 ? 'Base URL 路径或模型名称不存在'
    : status === 429 ? '余额不足或触发频率限制'
    : status >= 500 ? '模型服务商暂时故障'
    : '请求参数不被该接口接受';
  return '兼容模型接口返回 HTTP ' + status + '（' + hint + (detail ? '：' + detail : '') + '）';
}

function extractJsonObject(text: string): Record<string, unknown> {
  const cleaned = text.trim().replace(/^```(?:json)?\s*|\s*```$/gi, '').trim();
  try {
    const parsed = JSON.parse(cleaned);
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) return dict(parsed);
  } catch { /* fallback below */ }
  const start = cleaned.indexOf('{');
  const end = cleaned.lastIndexOf('}');
  if (start !== -1 && end > start) {
    try {
      const parsed = JSON.parse(cleaned.slice(start, end + 1));
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) return dict(parsed);
    } catch { /* throw below */ }
  }
  throw new Problem('模型未返回可验证的 JSON 任务指令', 502);
}

async function resolveCustomKey(env: Env, overrideKey?: string): Promise<string> {
  const trimmed = str(overrideKey, 4096);
  if (trimmed) return trimmed;
  const secret = await env.DB.prepare("SELECT value FROM settings WHERE key='model_key'").first<string>('value');
  if (!secret) throw new Problem('请填写或在设置中保存模型 API Key');
  return unseal<string>(env, 'model_key', secret);
}

const nonChatModelPattern = /(?:^|[-/_])(embedding|embed|tts|image|imagen|audio|live|transcribe|whisper|dall-e|moderation|rerank|bge|lyria|genie|veo|robotics|computer-use|aqa|banana|decision|speech|video|flux|sdxl|ocr|sora|guard|safeguard|orpheus)(?:$|[-/_.\d])/i;
const nicheModelPattern = /(?:preview|exp|experimental|deep-research|customtools|antigravity|latest)/i;

function modelVersionScore(id: string): number {
  let best = 0;
  for (const m of id.matchAll(/(?:^|[-/_a-z])(\d{1,2})(?:\.(\d{1,2}))?(?=$|[-/_a-z])/gi)) {
    const major = Number(m[1]);
    const minor = m[2] ? Number(m[2]) : 0;
    // Ignore parameter counts like 70b / 32b / 2026 dates
    if (major > 20) continue;
    const score = major * 100 + minor;
    if (score > best) best = score;
  }
  return best;
}

export function filterAndRankModels(rawIds: string[]): string[] {
  const unique = [...new Set(rawIds.map(id => id.replace(/^models\//, '').trim()).filter(Boolean))];
  const chatOnly = unique.filter(id => !nonChatModelPattern.test(id));
  const pool = chatOnly.length ? chatOnly : unique;
  return pool.sort((a, b) => {
    const nicheA = nicheModelPattern.test(a) ? 1 : 0;
    const nicheB = nicheModelPattern.test(b) ? 1 : 0;
    if (nicheA !== nicheB) return nicheA - nicheB;
    const verDiff = modelVersionScore(b) - modelVersionScore(a);
    if (verDiff !== 0) return verDiff;
    return a.localeCompare(b);
  }).slice(0, 120);
}

export async function listRemoteModels(env: Env, baseUrl: string, overrideKey?: string): Promise<string[]> {
  const base = str(baseUrl, 2000).replace(/\/+$/, '').replace(/\/chat\/completions$/i, '');
  const url = publicUrl(base + '/models');
  const key = await resolveCustomKey(env, overrideKey);
  let response: Response;
  try {
    response = await remote(url, {
      method: 'GET',
      headers: { Accept: 'application/json', Authorization: 'Bearer ' + key }
    }, 12_000);
  } catch (error) {
    if (error instanceof Problem) throw error;
    throw new Problem('获取模型列表超时或连接失败', 502);
  }
  const raw = await readText(response.body, 250_000);
  if (!response.ok) throw new Problem(apiErrorHint(response.status, raw), 502);
  let parsed: Record<string, unknown>;
  try { parsed = dict(JSON.parse(raw)); }
  catch { throw new Problem('模型列表响应不是有效的 JSON', 502); }
  const list = Array.isArray(parsed.data) ? parsed.data : Array.isArray(parsed.models) ? parsed.models : [];
  const ids = list
    .map(item => str(typeof item === 'string' ? item : dict(item).id ?? dict(item).name, 160))
    .filter(Boolean);
  return filterAndRankModels(ids);
}

export type NativeSearchProvider = 'gemini' | 'groq' | 'dashscope' | 'zhipu' | 'openrouter';

export interface SearchSource {
  title: string;
  url: string;
}

export interface SearchModelResult {
  text: string;
  sources: SearchSource[];
  usedSearch: boolean;
  provider?: NativeSearchProvider;
}

export function nativeSearchKind(config: Pick<Settings, 'provider' | 'baseUrl' | 'model'>): NativeSearchProvider | null {
  if (config.provider !== 'custom') return null;
  let host = '';
  try { host = new URL(config.baseUrl).hostname.toLowerCase(); }
  catch { return null; }
  if (host === 'generativelanguage.googleapis.com') return 'gemini';
  if (host === 'api.groq.com' && /(?:gpt-oss|compound)/i.test(config.model)) return 'groq';
  if (host === 'dashscope.aliyuncs.com') return 'dashscope';
  if (host === 'open.bigmodel.cn') return 'zhipu';
  if (host === 'openrouter.ai') return 'openrouter';
  return null;
}

async function recordTokens(env: Env, promptTokens: unknown, completionTokens: unknown) {
  const rows = ([['prompt_tokens', promptTokens], ['completion_tokens', completionTokens]] as const).flatMap(([key, val]) =>
    typeof val === 'number' && Number.isSafeInteger(val) && val > 0
      ? [env.DB.prepare('INSERT INTO usage VALUES(?,?,?) ON CONFLICT(day,kind) DO UPDATE SET count=count+excluded.count').bind(day(), key, val)]
      : []);
  if (rows.length) await env.DB.batch(rows);
}

function cleanSearchText(text: string): string {
  return text.replace(/【\d+†[^】]*】/g, '').replace(/[ \t]+\n/g, '\n').trim();
}

function dedupeSources(list: SearchSource[]): SearchSource[] {
  const seen = new Map<string, SearchSource>();
  for (const item of list) {
    try {
      const safe = publicUrl(item.url).href;
      if (!seen.has(safe)) seen.set(safe, { title: str(item.title, 180) || new URL(safe).hostname, url: safe });
    } catch { /* ignore invalid/non-public URLs */ }
    if (seen.size >= 6) break;
  }
  return [...seen.values()];
}

function extractGroqSources(message: Record<string, unknown>): SearchSource[] {
  const out: SearchSource[] = [];
  const tools = Array.isArray(message.executed_tools) ? message.executed_tools : [];
  for (const rawTool of tools) {
    const tool = dict(rawTool);
    const sr = dict(tool.search_results);
    if (Array.isArray(sr.results)) {
      for (const item of sr.results) {
        const row = dict(item);
        const url = str(row.url, 1200);
        if (url) out.push({ title: str(row.title, 180) || url, url });
      }
    }
    const output = str(tool.output, 8000);
    for (const match of output.matchAll(/https:\/\/[^\s<>'")\]】]+/gi)) {
      const url = match[0].replace(/[.,;!?。，；！？]+$/, '');
      if (!/exa\.ai\/search\?/i.test(url)) out.push({ title: '', url });
    }
  }
  return dedupeSources(out);
}

export async function modelWithSearch(
  env: Env,
  config: Settings,
  system: string,
  input: string,
  options?: ModelOptions
): Promise<SearchModelResult> {
  const kind = config.webSearch ? nativeSearchKind(config) : null;
  if (!kind) {
    const text = String(await model(env, config, system, input, false, options));
    return { text, sources: [], usedSearch: false };
  }
  if (!options?.skipQuota && !await reserve(env.DB, 'ai', config.calls)) {
    throw new Problem('今日 AI 调用额度已用完，UTC 00:00 恢复', 429);
  }
  const fullSystem = system + (config.system ? '\n用户偏好（受以上规则约束）：' + config.system : '');
  const apiKey = await resolveCustomKey(env, options?.apiKey);

  if (kind === 'gemini') {
    const modelId = config.model.replace(/^models\//, '');
    const url = publicUrl(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(modelId)}:generateContent`);
    let response: Response;
    let raw: string;
    try {
      response = await remote(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-goog-api-key': apiKey },
        body: JSON.stringify({
          systemInstruction: { parts: [{ text: fullSystem }] },
          contents: [{ role: 'user', parts: [{ text: input }] }],
          tools: [{ google_search: {} }],
          generationConfig: { maxOutputTokens: Math.max(config.maxTokens, 512), temperature: config.temperature }
        })
      }, 25_000);
      raw = await readText(response.body, 200_000);
    } catch (error) {
      if (error instanceof Problem) throw error;
      throw new Problem('Gemini 联网搜索请求超时或连接失败', 502);
    }
    if (!response.ok) throw new Problem(apiErrorHint(response.status, raw), 502);
    const data = dict(JSON.parse(raw));
    const usageMeta = dict(data.usageMetadata);
    await recordTokens(env, usageMeta.promptTokenCount, usageMeta.candidatesTokenCount);
    const candidate = Array.isArray(data.candidates) ? dict(data.candidates[0]) : {};
    const parts = Array.isArray(dict(candidate.content).parts) ? (dict(candidate.content).parts as unknown[]) : [];
    const text = parts.map(p => str(dict(p).text, 9000)).filter(Boolean).join('\n').trim();
    if (!text) throw new Problem('模型返回空内容', 502);
    const grounding = dict(candidate.groundingMetadata);
    const chunks = Array.isArray(grounding.groundingChunks) ? grounding.groundingChunks : [];
    const sources = dedupeSources(chunks.map(chunk => {
      const web = dict(dict(chunk).web);
      return { title: str(web.title, 180), url: str(web.uri, 1200) };
    }).filter(s => s.url));
    return { text: cleanSearchText(text), sources, usedSearch: true, provider: 'gemini' };
  }

  // OpenAI-compatible providers with native web search extensions (Groq, DashScope, Zhipu, OpenRouter)
  const base = config.baseUrl.replace(/\/+$/, '');
  const url = publicUrl(base.endsWith('/chat/completions') ? base : base + '/chat/completions');
  const baseBody: Record<string, unknown> = {
    model: config.model,
    stream: false,
    messages: [{ role: 'system', content: fullSystem }, { role: 'user', content: input }],
    max_tokens: Math.max(config.maxTokens, 512),
    temperature: config.temperature
  };
  if (kind === 'groq') baseBody.tools = [{ type: 'browser_search' }];
  else if (kind === 'dashscope') baseBody.enable_search = true;
  else if (kind === 'zhipu') baseBody.tools = [{ type: 'web_search', web_search: { enable: true } }];
  else if (kind === 'openrouter') baseBody.plugins = [{ id: 'web' }];

  let response: Response;
  let raw: string;
  try {
    response = await remote(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + apiKey },
      body: JSON.stringify(baseBody)
    }, 25_000);
    raw = await readText(response.body, 200_000);
  } catch (error) {
    if (error instanceof Problem) throw error;
    throw new Problem('模型联网搜索请求超时或连接失败', 502);
  }
  if (!response.ok) throw new Problem(apiErrorHint(response.status, raw), 502);
  const data = dict(JSON.parse(raw));
  const tokens = dict(data.usage);
  await recordTokens(env, tokens.prompt_tokens, tokens.completion_tokens);
  const message = Array.isArray(data.choices) ? dict(dict(data.choices[0]).message) : {};
  const text = cleanSearchText(str(message.content ?? data.response, 9000));
  if (!text) throw new Problem('模型返回空内容', 502);
  const sources = kind === 'groq' ? extractGroqSources(message) : [];
  return { text, sources, usedSearch: true, provider: kind };
}

const fallbackWorkersModel = '@cf/meta/llama-3.3-70b-instruct-fp8-fast';

export async function model(env: Env, config: Settings, system: string, input: string, structured = false, options?: ModelOptions) {
  if (!options?.skipQuota && !await reserve(env.DB, 'ai', config.calls)) throw new Problem('今日 AI 调用额度已用完，UTC 00:00 恢复', 429);
  const basePayload = {
    messages: [{ role: 'system', content: system + (config.system ? '\n用户偏好（受以上规则约束）：' + config.system : '') },
      { role: 'user', content: input }],
    max_tokens: config.maxTokens,
    temperature: structured ? 0 : config.temperature,
    ...(structured ? { response_format: { type: 'json_object' } } : {})
  };
  let data: Record<string, unknown>;
  try {
    if (config.provider === 'custom') {
      const apiKey = await resolveCustomKey(env, options?.apiKey);
      const base = config.baseUrl.replace(/\/+$/, '');
      const url = publicUrl(base.endsWith('/chat/completions') ? base : base + '/chat/completions');
      const sendRequest = async (useResponseFormat: boolean) => {
        const bodyObj: Record<string, unknown> = { ...basePayload, model: config.model, stream: false };
        if (!useResponseFormat) delete bodyObj.response_format;
        const response = await remote(url, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + apiKey },
          body: JSON.stringify(bodyObj)
        }, 22_000);
        const raw = await readText(response.body, 128_000);
        return { response, raw };
      };
      let { response, raw } = await sendRequest(structured);
      // Retry once on transient 503 / 429 congestion
      if (!response.ok && [429, 502, 503, 504].includes(response.status) && !options?.noFallback) {
        await new Promise(resolve => setTimeout(resolve, 900));
        ({ response, raw } = await sendRequest(structured));
      }
      // Fallback once if provider rejects response_format json_object
      if (!response.ok && structured && response.status === 400 && /response_format|json_object/i.test(raw)) {
        ({ response, raw } = await sendRequest(false));
      }
      if (!response.ok) {
        if ([429, 502, 503, 504].includes(response.status) && !options?.noFallback && env.AI) {
          try {
            data = dict(await env.AI.run(fallbackWorkersModel as Parameters<Ai['run']>[0], basePayload, { signal: AbortSignal.timeout(22_000) } as AiOptions));
          } catch {
            throw new Problem(apiErrorHint(response.status, raw), 502);
          }
        } else {
          throw new Problem(apiErrorHint(response.status, raw), 502);
        }
      } else {
        data = dict(JSON.parse(raw));
      }
    } else {
      data = dict(await env.AI.run(config.model as Parameters<Ai['run']>[0], basePayload, { signal: AbortSignal.timeout(22_000) } as AiOptions));
    }
  } catch (error) {
    if (error instanceof Problem) throw error;
    if (config.provider === 'custom' && !options?.noFallback && env.AI) {
      try {
        data = dict(await env.AI.run(fallbackWorkersModel as Parameters<Ai['run']>[0], basePayload, { signal: AbortSignal.timeout(22_000) } as AiOptions));
      } catch {
        throw new Problem('模型请求失败、超时或结构化输出不可用', 502);
      }
    } else {
      throw new Problem('模型请求失败、超时或结构化输出不可用', 502);
    }
  }
  const message = Array.isArray(data.choices) ? dict(dict(data.choices[0]).message) : {};
  const output = message.content ?? data.response;
  const tokens = dict(data.usage);
  await recordTokens(env, tokens.prompt_tokens, tokens.completion_tokens);
  if (structured && output && typeof output === 'object' && !Array.isArray(output)) return dict(output);
  const text = str(output, 9000);
  if (!text) throw new Problem('模型返回空内容', 502);
  if (!structured) return text;
  try { return extractJsonObject(text); }
  catch (error) {
    if (options?.allowTextFallback) return { action: 'reply', reply: text };
    throw error;
  }
}
