import { parseThreadCommand } from '@opencraft/appserver-protocol/thread-command';
/** Self-contained launcher; the Host materializes it without a second client library. */
export async function threadCli(argv: string[], parse: typeof parseThreadCommand = parseThreadCommand): Promise<void> {
  const { readFile, lstat } = await import('node:fs/promises');
  const { dirname, join } = await import('node:path');
  const help = `opencraft thread <command> [options]
opencraft automation <list|show|create|update|pause|resume|delete|run|runs|access|set-general|add-member|set-role|remove-member|take-over> [options]
  automation list --project-id <id> [--cursor <cursor>] [--limit <1..100>]
  automation show <id>
  automation create --grant-id <human-grant-id> --schedule <JSON> --idempotency-key <key>
  automation update <id> --revision <number> --schedule <JSON> --idempotency-key <key>
  automation pause|resume|delete <id> --idempotency-key <key>
  automation run <id> --occurrence-id <id> --run-key <automationId:revision:occurrenceId> --idempotency-key <key>
  automation runs <id> [--cursor <cursor>] [--limit <1..100>]
  automation access <id>
  automation set-general <id> <added-members|viewer|editor> --idempotency-key <key>
  automation add-member <id> <actor-id> <viewer|editor|owner> --idempotency-key <key>
  automation set-role <id> <actor-id> <viewer|editor|owner> --idempotency-key <key>
  automation remove-member <id> <actor-id> --idempotency-key <key>
  automation take-over <id> --idempotency-key <key>
Every command accepts --help and --json. Schedule JSON uses kind=once with at (Unix ms), or kind=cron with expression and IANA timezone.
Create requires a human project grant from the authenticated automation grant API.
  context (also: opencraft context)
  output <reference> [--cursor <cursor>]
  operation show <operation-id>
  input status <operation-id>
  list --children [--cursor <cursor>] [--limit <1..100>]
  profiles (assistant execution only)
  start --profile <profile> --prompt <text> --idempotency-key <key> [--title <title>]
  spawn --prompt <text> --title <title> --idempotency-key <key> [--driver codex|pi|dsh|acp|claude-code] [--cwd <path>]
  show <opencraft://conversation/v1/...> [--turns <1..5>]
  tell <reference> --message <text> --idempotency-key <key> [--delivery queue|steer] [--expected-turn <id>] [--reply-expectation required|none]
  wait <reference>... [--timeout <0..5000>] [--wait-for all_settled|any_settled]
Legacy --delivery native is an alias for steer. Interrupt is unsupported and never falls back to queue.
Output is JSON. Follow nextCursor even on an empty filtered page. Reuse the same key after an uncertain write; never invent a new key to retry it.
Tool/delivery completion is not task completion. An unsettled wait remains subscribed. Respect direct human input and stops; do not automatically restart stopped work.
Use an existing conversation for follow-ups. Delegate independent work when useful; review child results and report relevant outcomes. Do not relay acknowledgments automatically.
This launcher is bound to the execution that opened it. Rediscover with opencraft context in the current execution; do not copy credentials or inspect connection.json.`;
  if (!argv.length || argv.includes('--help') || argv[0] === 'help') { process.stdout.write((argv.includes('--json')?JSON.stringify({help}):help) + '\n'); return; }
  let command: string | undefined;
  let args: Record<string,unknown> = {};
  let key: string | undefined;
  if(argv[0]==='automation') {
    argv.shift();const action=argv.shift();
    const allowed:Record<string,string[]>={list:['projectId','cursor','limit'],show:[],create:['grantId','schedule'],update:['revision','schedule'],pause:[],resume:[],delete:[],run:['occurrenceId','runKey'],runs:['cursor','limit'],access:[],'set-general':[],'add-member':[],'set-role':[],'remove-member':[],'take-over':[]};
    if(!action || !allowed[action])throw Error('Unknown automation command; use --help');
    const options:Record<string,string>={'--project-id':'projectId','--cursor':'cursor','--limit':'limit','--grant-id':'grantId','--schedule':'schedule','--revision':'revision','--run-key':'runKey','--occurrence-id':'occurrenceId'};
    const positions:string[]=[],seen=new Set<string>();
    while(argv.length) {
      const option=argv.shift()!;
      if(!option.startsWith('--')){positions.push(option);continue;}
      if(seen.has(option))throw Error('Duplicate option');seen.add(option);
      if(option==='--json')continue;
      const field=options[option];
      if(option!=='--idempotency-key' && (!field || !allowed[action]!.includes(field)))throw Error('Invalid automation option');
      const value=argv.shift();if(value===undefined)throw Error('Missing option value');
      if(option==='--idempotency-key'){key=value;continue;}
      args[field!]=field==='schedule'?JSON.parse(value):['limit','revision'].includes(field!)?Number(value):value;
    }
    const arity:Record<string,number>={list:0,create:0,update:1,pause:1,resume:1,delete:1,run:1,runs:1,show:1,access:1,'set-general':2,'add-member':3,'set-role':3,'remove-member':2,'take-over':1};
    if(positions.length!==arity[action]!)throw Error(arity[action]===1?'One automation identifier required':'Unexpected positional argument');
    if(positions.length)args.id=positions[0];
    if(action==='set-general'){
      const mode=positions[1];
      if(mode==='added-members')args.generalAccess={mode};
      else if(mode==='viewer'||mode==='editor')args.generalAccess={mode:'all-members',role:mode};
      else throw Error('General access must be added-members, viewer or editor');
    }
    if(action==='add-member'||action==='set-role'){
      if(positions[2]!=='viewer'&&positions[2]!=='editor'&&positions[2]!=='owner')throw Error('Role must be viewer, editor or owner');
      args.actorId=positions[1];args.role=positions[2];
    }
    if(action==='remove-member')args.actorId=positions[1];
    if(!['list','show','runs','access'].includes(action) && !key)throw Error('An explicit --idempotency-key is required');
    command=['access','set-general','add-member','set-role','remove-member','take-over'].includes(action)
      ?'automation.access.'+(action==='access'?'read':action):'automation.'+action;
  } else {
  ({command,arguments:args,idempotencyKey:key}=parse(argv));
  }
  const path = process.env.OPENCRAFT_THREAD_CLI_CONNECTION ?? join(dirname(process.argv[1]!), 'connection.json'), info = await lstat(path);
  if (!info.isFile() || info.isSymbolicLink() || info.mode & 0o077 || info.uid !== process.getuid?.() || info.size > 16_384) throw Error('Invalid private CLI connection');
  const config = JSON.parse(await readFile(path, 'utf8')), url = new URL(config.url);
  if (url.protocol !== 'http:' || url.hostname !== '127.0.0.1' || url.pathname !== '/thread-cli' || url.username || url.password || url.search || url.hash || typeof config.token !== 'string') throw Error('Invalid local CLI endpoint');
  const response = await fetch(url, {method:'POST',headers:{authorization:'Bearer '+config.token,'content-type':'application/json'},
    body:JSON.stringify({command,arguments:args,...(key ? {idempotencyKey:key} : {})}),redirect:'error',signal:AbortSignal.timeout(30_000)});
  const reply = await response.json() as {result?:unknown;error?:string};
  if (!response.ok || reply.error) { process.stdout.write(JSON.stringify({error:reply.error??'thread_cli_outcome_unknown'})+'\n');process.exitCode=1;return; }
  process.stdout.write(JSON.stringify(reply.result)+'\n');
}
