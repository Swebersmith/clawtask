import { spawnSync } from 'node:child_process';
import { resolve } from 'node:path';
import { readFileSync } from 'node:fs';

const packageInfo = JSON.parse(readFileSync('node_modules/cf/package.json', 'utf8'));
const cli = resolve('node_modules/cf', packageInfo.bin.cf);
const environment = { ...process.env };
function run(args, capture = false) {
  const result = spawnSync(process.execPath, [cli, ...args], {
    env: environment, encoding: 'utf8', stdio: capture ? ['ignore','pipe','inherit'] : 'inherit'
  });
  if (result.error) throw result.error;
  if (result.status !== 0) process.exit(result.status ?? 1);
  return result.stdout;
}
function jsonOutput(args) {
  const data = JSON.parse(run(args, true));
  return data.result ?? data;
}

if (!environment.CLAWTASK_DATABASE_ID) {
  const name = environment.CLAWTASK_DATABASE || 'clawtask-db';
  const data = jsonOutput(['d1','list','--name',name]);
  const existing = (Array.isArray(data) ? data : data.databases ?? []).find(db => db.name === name);
  const database = existing ?? jsonOutput(['d1','create','--name',name]);
  environment.CLAWTASK_DATABASE_ID = database.uuid ?? database.database_id ?? database.id;
  if (!environment.CLAWTASK_DATABASE_ID) throw new Error('无法确定 D1 数据库 UUID');
}

run(['d1','migrations','apply',environment.CLAWTASK_DATABASE_ID,'--dir','migrations']);
const flags = process.argv.slice(2);
run(['deploy', ...flags]);
