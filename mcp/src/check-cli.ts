#!/usr/bin/env node
import { readFile } from 'node:fs/promises';
import { runCheck, usage } from './check.js';
const [command, ...args] = process.argv.slice(2);
if (command !== 'check') { console.error(usage); process.exitCode = 2; }
else process.exitCode = await runCheck(args, {
  read: file => readFile(file, 'utf8'), out: text => console.log(text), error: text => console.error(text),
});
