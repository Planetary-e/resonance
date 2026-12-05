import { writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { stageCompiled } from './dec026-stage-compiled.mjs';
import { stageBundled } from './dec026-stage-bundled.mjs';

const target = resolve(process.argv[2]);
const stage = stageCompiled(process.cwd(), target);
const bundle = await stageBundled(target, { minify: true, includeEvaluator: true });
writeFileSync(join(target, 'fixture-launch.json'), JSON.stringify({ stage, bundle }, null, 2), { flag: 'wx' });
