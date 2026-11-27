import { day, dict, Problem, publicUrl, readText, remote, reserve, str, unseal } from './core.ts';
import type { Env, Settings } from './core.ts';

export async function model(env: Env, config: Settings, system: string, input: string, structured = false) {
  if (!await reserve(env.DB, 'ai', config.calls)) throw new Problem('今日 AI 调用额度已用完，UTC 00:00 恢复', 429);
  const payload = {
    messages: [{ role: 'system', content: system + (config.system ? '\n用户偏好（受以上规则约束）：' + config.system : '') },
      { role: 'user', content: input }],
    max_tokens: config.maxTokens,
    temperature: structured ? 0 : config.temperature,
    ...(structured ? { response_format: { type: 'json_object' } } : {})
  };
  let data: Record<string, unknown>;
  try {
    if (config.provider === 'custom') {
      const secret = await env.DB.prepare("SELECT value FROM settings WHERE key='model_key'").first<string>('value');
      if (!secret) throw new Problem('请在设置中保存模型 API Key');
      const base = config.baseUrl.replace(/\/+$/, '');
      const url = publicUrl(base.endsWith('/chat/completions') ? base : base + '/chat/completions');
      const response = await remote(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + await unseal<string>(env, 'model_key', secret) },
        body: JSON.stringify({ ...payload, model: config.model, stream: false })
      }, 22_000);
      if (!response.ok) throw new Problem('兼容模型接口返回 HTTP ' + response.status, 502);
      data = dict(JSON.parse(await readText(response.body, 65_536)));
    } else {
      data = dict(await env.AI.run(config.model as Parameters<Ai['run']>[0], payload, { signal: AbortSignal.timeout(22_000) } as AiOptions));
    }
  } catch (error) {
    if (error instanceof Problem) throw error;
    throw new Problem('模型请求失败、超时或结构化输出不可用', 502);
  }
  const message = Array.isArray(data.choices) ? dict(dict(data.choices[0]).message) : {};
  const output = message.content ?? data.response;
  const tokens = dict(data.usage);
  const rows = ['prompt_tokens', 'completion_tokens'].flatMap(key =>
    typeof tokens[key] === 'number' && Number.isSafeInteger(tokens[key]) && tokens[key] > 0 ?
      [env.DB.prepare('INSERT INTO usage VALUES(?,?,?) ON CONFLICT(day,kind) DO UPDATE SET count=count+excluded.count')
        .bind(day(), key, tokens[key])] : []);
  if (rows.length) await env.DB.batch(rows);
  if (structured && output && typeof output === 'object' && !Array.isArray(output)) return dict(output);
  const text = str(output, 9000);
  if (!text) throw new Problem('模型返回空内容', 502);
  if (!structured) return text;
  try { return dict(JSON.parse(text.replace(/^```(?:json)?\s*|\s*```$/gi, ''))); }
  catch { throw new Problem('模型未返回可验证的任务指令', 502); }
}
