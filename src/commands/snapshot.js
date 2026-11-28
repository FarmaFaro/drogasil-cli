import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { collectSnapshot, readSnapshot } from '../snapshots/index.js';
export const actions = ['collect', 'read', 'export'];
export const usage = 'Usage: drogasil snapshot collect [query...] [--limit 20] | read <run-id> [--offset 0 --limit 20] [--format json|csv|xlsx] | export <run-id> --format json|csv|xlsx';
export const options = { limit: { type: 'string' }, offset: { type: 'string' }, format: { type: 'string' } };
export async function run([action, ...args], opts, collect = collectSnapshot) {
  if (!actions.includes(action)) { console.error(usage); return 1; }
  const limit = Number(opts.limit ?? 20), offset = Number(opts.offset ?? 0);
  if (action === 'collect') {
    const result = await collect(args.length ? args : undefined, { maxItems: limit });
    console.log(JSON.stringify(result)); return result.state === 'failed' ? 2 : 0;
  }
  if (args.length !== 1 || !['read','export'].includes(action)) { console.error(usage); return 1; }
  const format = opts.format ?? 'json';
  if (!['json','csv','xlsx'].includes(format)) { console.error(usage); return 1; }
  const data = await readSnapshot(args[0], { limit: action === 'export' ? 1000 : limit, offset: action === 'export' ? 0 : offset });
  if (action === 'export' && data.state !== 'succeeded') {
    console.error('Cannot export an incomplete run. Use read to inspect partial rows.');
    return 2;
  }
  if (format === 'json') {
    console.log(JSON.stringify(action === 'read' ? data : data.records));
    return 0;
  }
  const result = spawnSync('python3', [fileURLToPath(new URL('../snapshots/export.py', import.meta.url)), format],
    { input: JSON.stringify(data.records), stdio: ['pipe','inherit','inherit'] });
  if (result.error) throw result.error;
  if (action === 'read' && result.status === 0) {
    const {state, error, offset, nextOffset, count} = data;
    console.error(JSON.stringify({state, error, offset, nextOffset, count, returned:data.records.length}));
  }
  return result.status ?? 2;
}
