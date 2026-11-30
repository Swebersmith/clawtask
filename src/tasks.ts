import { audit, definition, minute, nextRun, Problem, reserve } from './core.ts';
import type { Definition, Env, Settings } from './core.ts';
import { execute } from './tools.ts';

export interface TaskRow {
  id: string; title: string; definition: string; status: string; next_at: number | null;
  created_at: number; updated_at: number; fingerprint: string | null;
}
interface RunRow {
  id: string; task_id: string; title: string; definition: string; scheduled_at: number;
  manual: number; attempts: number; fingerprint: string | null;
}

export function runMessages(run: { title: string; definition: string; result: string | null; error: string | null }) {
  const def = JSON.parse(run.definition) as Definition;
  const result = run.title + '\n' + (run.result ?? '执行失败：' + run.error);
  return def.type === 'summary' && def.params.reminder ? [def.params.reminder, result] : [result];
}

export async function tasks(db: D1Database) {
  return (await db.prepare("SELECT * FROM tasks WHERE status!='deleted' ORDER BY created_at DESC LIMIT 100").all<TaskRow>()).results
    .map(row => ({ ...row, definition: JSON.parse(row.definition) as Definition }));
}
export async function findTask(db: D1Database, id: string) {
  const task = await db.prepare("SELECT * FROM tasks WHERE id=? AND status!='deleted'").bind(id).first<TaskRow>();
  if (!task) throw new Problem('找不到任务', 404);
  return task;
}

export async function saveTask(db: D1Database, config: Settings, input: unknown, id?: string) {
  const task = definition(input, config);
  const now = Date.now();
  const old = id ? await findTask(db, id) : null;
  if (!old && (await db.prepare("SELECT count(*) AS count FROM tasks WHERE status!='deleted'").first<number>('count') ?? 0) >= 100)
    throw new Problem('已达到 100 个任务上限', 409);
  const unchanged = Boolean(old && JSON.stringify(task.schedule) === JSON.stringify((JSON.parse(old.definition) as Definition).schedule));
  const next = unchanged && old ? old.next_at : nextRun(task.schedule, now);
  if (next === null && !unchanged) throw new Problem('请选择未来的执行时间');
  const key = old?.id ?? crypto.randomUUID();
  const content = JSON.stringify(task);
  const status = old?.status === 'paused' ? 'paused' : unchanged && old?.status === 'finished' ? 'finished' : 'active';
  const operation = old
    ? db.prepare("UPDATE tasks SET title=?,definition=?,status=?,next_at=?,updated_at=?,fingerprint=NULL,last_check=NULL WHERE id=? AND updated_at=? AND status!='deleted'")
      .bind(task.title, content, status, status === 'active' ? next : null, now, key, old.updated_at)
    : db.prepare("INSERT INTO tasks(id,title,definition,status,next_at,created_at,updated_at) VALUES(?,?,?,?,?,?,?)")
      .bind(key, task.title, content, status, next, now, now);
  const statements = [operation];
  if (old) statements.push(db.prepare("UPDATE runs SET status='cancelled',finished_at=? WHERE task_id=? AND status='queued' AND EXISTS(SELECT 1 FROM tasks WHERE id=? AND updated_at=?)").bind(now, key, key, now));
  statements.push(audit(db, old ? 'task.edit' : 'task.create', key));
  const [result] = await db.batch(statements);
  if (!result.meta.changes) throw new Problem('任务已变更，请刷新后再试', 409);
  return { id: key, next_at: status === 'active' ? next : null, definition: task, status };
}

export async function changeTask(db: D1Database, id: string, operation: 'pause' | 'resume' | 'run') {
  const task = await findTask(db, id);
  const now = Date.now();
  const parsed: Definition = JSON.parse(task.definition);
  if (operation === 'run') {
    const runId = crypto.randomUUID();
    const [insert] = await db.batch([
      db.prepare("INSERT INTO runs(id,task_id,title,definition,scheduled_at,manual,ready_at) SELECT ?,id,title,definition,?,1,? FROM tasks WHERE id=? AND status!='deleted' AND NOT EXISTS(SELECT 1 FROM runs WHERE task_id=? AND manual=1 AND status IN ('queued','running'))").bind(runId, now, now, id, id),
      audit(db, 'task.run', id)
    ]);
    if (!insert.meta.changes) throw new Problem('已有手动执行排队或正在运行', 409);
    return { runId };
  }
  const next = operation === 'pause' ? null : nextRun(parsed.schedule, now);
  if (operation === 'resume' && task.status === 'active') return { next_at: task.next_at };
  if (operation === 'resume' && next === null) throw new Problem('单次任务时间已过，请编辑执行时间');
  const statements = [db.prepare("UPDATE tasks SET status=?,next_at=?,updated_at=? WHERE id=? AND status!='deleted'")
    .bind(operation === 'pause' ? 'paused' : 'active', next, now, id)];
  if (operation === 'pause') statements.push(db.prepare("UPDATE runs SET status='cancelled',finished_at=? WHERE task_id=? AND status='queued' AND manual=0").bind(now, id));
  await db.batch([...statements, audit(db, 'task.' + operation, id)]);
  return { next_at: next };
}

interface PendingAction { kind: 'delete'; tasks: { id: string; updated: number; title: string }[] }
export async function proposeDeletion(db: D1Database, channel: string, ids: string[]) {
  if (!ids.length || ids.length > 20) throw new Problem('每次可删除 1 至 20 个任务');
  const found = await Promise.all([...new Set(ids)].map(id => findTask(db, id)));
  const action: PendingAction = { kind: 'delete', tasks: found.map(row => ({ id: row.id, updated: row.updated_at, title: row.title })) };
  const code = crypto.randomUUID().slice(0, 8).toUpperCase();
  await db.prepare('INSERT INTO confirmations VALUES(?,?,?,?)').bind(code, channel, JSON.stringify(action), Date.now() + 10 * minute).run();
  return { code, titles: action.tasks.map(task => task.title) };
}

export async function confirm(db: D1Database, channel: string, code: string) {
  const now = Date.now();
  const row = await db.prepare('SELECT action FROM confirmations WHERE id=? AND channel=? AND expires_at>?').bind(code, channel, now).first<string>('action');
  if (!row) throw new Problem('确认码无效或已过期');
  const action: PendingAction = JSON.parse(row);
  const ids = action.tasks.map(task => task.id);
  const match = action.tasks.map(() => '(id=? AND updated_at=? AND status!=\'deleted\')').join(' OR ');
  const values = action.tasks.flatMap(task => [task.id, task.updated]);
  const [result] = await db.batch([
    db.prepare("UPDATE tasks SET status='deleted',next_at=NULL,updated_at=? WHERE (" + match + ") AND EXISTS(SELECT 1 FROM confirmations WHERE id=? AND channel=? AND expires_at>?) AND (SELECT count(*) FROM tasks WHERE " + match + ")=?")
      .bind(now, ...values, code, channel, now, ...values, ids.length),
    db.prepare("UPDATE runs SET status='cancelled',finished_at=? WHERE status='queued' AND task_id IN (SELECT id FROM tasks WHERE status='deleted' AND updated_at=?)").bind(now, now),
    db.prepare('DELETE FROM confirmations WHERE id=? AND channel=?').bind(code, channel),
    audit(db, 'task.confirm_delete', ids.join(','))
  ]);
  if (result.meta.changes !== ids.length) throw new Problem('任务有变更，请重新发起删除', 409);
  return result.meta.changes;
}

export async function cancelQueuedRuns(db: D1Database, options?: { taskId?: string; keepTaskId?: string }) {
  const now = Date.now();
  let result: D1Result;
  if (options?.taskId) {
    [result] = await db.batch([
      db.prepare("UPDATE runs SET status='cancelled',finished_at=? WHERE status='queued' AND task_id=?").bind(now, options.taskId),
      audit(db, 'runs.cancel', options.taskId)
    ]);
  } else if (options?.keepTaskId) {
    [result] = await db.batch([
      db.prepare("UPDATE runs SET status='cancelled',finished_at=? WHERE status='queued' AND task_id!=?").bind(now, options.keepTaskId),
      audit(db, 'runs.cancel_except', options.keepTaskId)
    ]);
  } else {
    [result] = await db.batch([
      db.prepare("UPDATE runs SET status='cancelled',finished_at=? WHERE status='queued'").bind(now),
      audit(db, 'runs.cancel_all', '')
    ]);
  }
  return result.meta.changes ?? 0;
}

export async function history(db: D1Database, id?: string, limit = 30) {
  const columns = 'id,task_id,title,scheduled_at,started_at,finished_at,duration_ms,status,attempts,result,error,delivery,delivery_error,delivery_part';
  return (await (id ? db.prepare('SELECT ' + columns + ' FROM runs WHERE task_id=? ORDER BY scheduled_at DESC LIMIT ?').bind(id, limit)
    : db.prepare('SELECT ' + columns + ' FROM runs ORDER BY scheduled_at DESC LIMIT ?').bind(limit)).all()).results;
}

export async function tick(env: Env, config: Settings) {
  const now = Date.now();
  const rows = (await env.DB.prepare("SELECT * FROM tasks WHERE status='active' AND next_at<=? ORDER BY next_at LIMIT 3").bind(now).all<TaskRow>()).results;
  for (const row of rows) {
    const task: Definition = JSON.parse(row.definition);
    // Recurring tasks skip missed occurrences instead of replaying a backlog.
    const period = (task.schedule.minutes ?? 0) * minute;
    const next = task.schedule.type === 'interval' ? row.next_at! + (Math.floor((now - row.next_at!) / period) + 1) * period : nextRun(task.schedule, now);
    await env.DB.batch([
      env.DB.prepare("INSERT OR IGNORE INTO runs(id,task_id,title,definition,scheduled_at,manual,ready_at) SELECT ?,id,title,definition,next_at,0,? FROM tasks WHERE id=? AND status='active' AND next_at=? AND updated_at=? AND NOT EXISTS(SELECT 1 FROM runs WHERE task_id=? AND manual=0 AND status IN ('queued','running'))")
        .bind(row.id + ':' + row.next_at, now, row.id, row.next_at, row.updated_at, row.id),
      env.DB.prepare("UPDATE tasks SET next_at=?,status=? WHERE id=? AND status='active' AND next_at=? AND updated_at=?")
        .bind(next, next === null ? 'finished' : 'active', row.id, row.next_at, row.updated_at)
    ]);
  }
  const run = await env.DB.prepare("SELECT r.id,r.task_id,r.title,r.definition,r.scheduled_at,r.manual,r.attempts,t.fingerprint FROM runs r JOIN tasks t ON t.id=r.task_id WHERE r.status IN ('queued','running') AND r.ready_at<=? AND NOT EXISTS(SELECT 1 FROM runs live WHERE live.task_id=r.task_id AND live.status='running' AND live.id!=r.id AND live.ready_at>?) ORDER BY r.ready_at LIMIT 1")
    .bind(now, now).first<RunRow>();
  if (!run || !await reserve(env.DB, 'run', config.runs)) return;
  const lease = crypto.randomUUID();
  const claim = await env.DB.prepare("UPDATE runs SET status='running',lease=?,attempts=attempts+1,started_at=?,ready_at=? WHERE id=? AND status IN ('queued','running') AND ready_at<=? AND NOT EXISTS(SELECT 1 FROM runs live WHERE live.task_id=? AND live.status='running' AND live.id!=? AND live.ready_at>?)")
    .bind(lease, now, now + 2 * minute, run.id, now, run.task_id, run.id, now).run();
  if (!claim.meta.changes) return;
  const def: Definition = JSON.parse(run.definition);
  try {
    if (run.attempts > def.retries) throw new Problem('先前的执行超时，已用完重试次数');
    const value = await execute(env, config, def, run.fingerprint);
    const finish = Date.now();
    await env.DB.batch([
      env.DB.prepare("UPDATE runs SET status='success',result=?,error=NULL,finished_at=?,duration_ms=?,delivery=? WHERE id=? AND lease=? AND status='running'")
        .bind(value.text.slice(0, 9000), finish, finish - now, def.notify && (value.notify || run.manual || def.type === 'summary' && def.params.reminder) ? 'pending' : 'none', run.id, lease),
      env.DB.prepare("UPDATE tasks SET fingerprint=?,last_check=? WHERE id=? AND definition=? AND status!='deleted' AND (last_check IS NULL OR last_check<=?) AND EXISTS(SELECT 1 FROM runs WHERE id=? AND lease=? AND status='success')")
        .bind(value.fingerprint, now, run.task_id, run.definition, now, run.id, lease)
    ]);
  } catch (error) {
    const retry = run.attempts < def.retries;
    const finished = Date.now();
    await env.DB.prepare("UPDATE runs SET status=?,ready_at=?,finished_at=?,duration_ms=?,error=?,delivery=? WHERE id=? AND lease=? AND status='running'")
      .bind(retry ? 'queued' : 'failed', finished + (2 ** run.attempts) * minute, retry ? null : finished, finished - now,
        error instanceof Problem ? error.message : '任务执行失败，来源格式异常或超时', !retry && def.notify ? 'pending' : 'none', run.id, lease).run();
  }
}

export async function prune(db: D1Database) {
  const now = Date.now();
  await db.batch([
    db.prepare('DELETE FROM confirmations WHERE expires_at<?').bind(now),
    db.prepare('DELETE FROM inbox WHERE time<?').bind(now - 7 * 1440 * minute),
    db.prepare('DELETE FROM usage WHERE day<?').bind(new Date(now - 30 * 1440 * minute).toISOString().slice(0, 10))
  ]);
}
