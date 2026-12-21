// Runs MrScraper on the frozen v2 scrape core with the runBenchmark settings scripts/v2-string.mjs used, alone, so it
// never touches selected-runs.json or another provider's budget. Usage: node scripts/v2-mrscraper.mjs smoke|core
// Agent mode needs ANTHROPIC_AUTH_TOKEN for the Haiku proxy; without it only the model-free raw (retrieval) mode runs.
import { z } from 'zod';
import { taskSchema } from '../src/core/schema.ts';
import { runBenchmark } from '../src/run/index.ts';
import { root, read, save, config } from './v2-common.mjs';
process.loadEnvFile(process.env.WEB_BENCH_ENV_FILE ?? '.env');
const kind = z.enum(['smoke', 'core']).parse(process.argv[2]);
const mode = process.env.ANTHROPIC_AUTH_TOKEN ? 'both' : 'raw';
const core = z.array(taskSchema).parse(await read(`${root}/core-scrape.json`));
const tasks = kind === 'smoke' ? core.slice(0, 1) : core;
const runId = `wb-v2-${kind}-scrape-mrscraper-${mode}-${process.env.WEB_BENCH_REV ?? 'v1'}`;
// About 50 tokens per call at the Standard plan rate ($0.00098/token); a default scrape reported 2 tokens in the smoke.
const providerConfig = { mrscraper: { concurrency: 1, perSecond: 1, burst: 1, maxUsd: 5, apiMaxUsd: kind === 'smoke' ? 0.25 : 2, maxCallUsd: 0.05 } };
await save(`${root}/${runId}-config.json`, providerConfig);
console.log(JSON.stringify({ runId, provider: 'mrscraper', track: 'scrape', mode, tasks: tasks.length, ...providerConfig.mrscraper }));
const result = await runBenchmark({ tasks, providers: ['mrscraper'], lane: 'default', mode, client: 'ms-a2', seed: config.seed, concurrency: 1, runId, providerConfig });
console.log(JSON.stringify(result));
