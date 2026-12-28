#!/usr/bin/env node
import { USAGE, parseCliArgs } from './args.js';
import { describeError } from './errors.js';
import { runInspect } from './commands/inspect.js';
import { runLeaders } from './commands/leaders.js';
import { runMirror } from './commands/mirror.js';
import { runStatus } from './commands/status.js';
import { loadDotEnv } from './hyperliquid.js';

async function main(): Promise<void> {
  loadDotEnv();
  const parsed = parseCliArgs(process.argv.slice(2));
  switch (parsed.command) {
    case 'help':
      console.log(USAGE);
      return;
    case 'leaders':
      await runLeaders(parsed);
      return;
    case 'inspect':
      await runInspect(parsed);
      return;
    case 'mirror':
      await runMirror(parsed);
      return;
    case 'status':
      await runStatus(parsed);
      return;
  }
}

main().catch((error: unknown) => {
  console.error('Error: ' + describeError(error));
  process.exitCode = 1;
});
