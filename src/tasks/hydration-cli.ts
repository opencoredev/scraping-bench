import { mkdir, writeFile } from 'node:fs/promises';
import { parseArgs } from 'node:util';
import { generateHydrationTasks } from './hydration-tasks.ts';
import { checkHydrationTasks } from './hydration-check.ts';
const usage = 'Usage: node --experimental-strip-types src/tasks/hydration-cli.ts --seed X --base http://spa-origin [--check]';
const { values } = parseArgs({ options: { seed: { type: 'string' }, base: { type: 'string' }, check: { type: 'boolean', default: false } } });
if (!values.seed || !values.base) throw new Error(usage);
const generated = generateHydrationTasks({ seed: values.seed, baseUrl: values.base });
await mkdir('tasks', { recursive: true });
// Matches the existing tasks/fixture-*.json ignore rule: these depend on the origin passed in --base.
const path = `tasks/fixture-hydration-${values.seed}.json`;
await writeFile(path, JSON.stringify(generated.map(g => g.task), null, 2) + '\n');
process.stdout.write(JSON.stringify({ path, total: generated.length, tasks: generated.map(g => ({ id: g.task.id, render: g.render.kind, url: g.task.input.track === 'scrape' ? g.task.input.url : null, data: g.dataUrl })) }, null, 2) + '\n');
if (values.check) {
  const checks = await checkHydrationTasks(generated);
  for (const c of checks) process.stdout.write(`PASS ${c.taskId}: ${c.render}, target absent from the ${c.initialBytes}-byte first response and the ${c.bundles.length} served bundle(s)${c.render === 'hydration' ? ' and RSC payload' : ''}, data endpoint has target. Browser presence is not checked here.\n`);
}
