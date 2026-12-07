import { parseThreadCommand } from '@opencraft/appserver-protocol/thread-command';
/** Self-contained launcher; the Host materializes it without a second client library. */
export async function threadCli(argv: string[], parse: typeof parseThreadCommand = parseThreadCommand): Promise<void> {
  const { readFile, lstat } = await import('node:fs/promises');
  const { dirname, join } = await import('node:path');
  const help = `opencraft thread <command> [options]
opencraft automation <command> [options]
  automation create-new <prompt> (--cwd <absolute-path> | --project <id>)
    [--server <id>] [--model <model>] [--reasoning-effort <effort>] --key <key>
    (--at <RFC3339> | --cron <expression> --timezone <IANA-zone>)
  automation create <current-conversation-ref> <prompt> --key <key>
    (--at <RFC3339> | --cron <expression> --timezone <IANA-zone>)
  automation list [--project <id>] [--cursor <cursor>] [--limit <1..100>]
  automation show <id>
  automation edit <id> --revision <number> --key <key>
    [--prompt <text>] [--at <RFC3339> | --cron <expression> --timezone <IANA-zone>]
  automation pause|resume|delete|run-now <id> --key <key>
  automation runs <id> [--cursor <cursor>] [--limit <1..100>]
Example: opencraft automation create-new 'Summarize recent changes' --cwd "$PWD" --cron '0 9 * * *' --timezone Asia/Shanghai --key daily-summary
New conversations use Codex in read-only mode and are authorized by the initiating human in a direct turn.
Each mutation needs a distinct key. Retry an uncertain response with exactly the same arguments and key.
Legacy grant-based create, update and run retain their previous options.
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
    const scheduleFields = ['at','cron','timezone'];
    const allowed:Record<string,string[]>={
      list:['projectId','cursor','limit'],show:[],create:['grantId','schedule',...scheduleFields],
      'create-new':['projectId','cwd','model','reasoningEffort','serverId','initialPermissionMode',...scheduleFields],
      edit:['revision','prompt',...scheduleFields],update:['revision','schedule'],
      pause:[],resume:[],delete:[],run:['occurrenceId','runKey'],'run-now':[],runs:['cursor','limit'],
    };
    if(!action || !Object.hasOwn(allowed,action))throw Error('Unknown automation command; use --help');
    const options:Record<string,string>={
      '--project-id':'projectId','--project':'projectId','--cursor':'cursor','--limit':'limit','--grant-id':'grantId',
      '--schedule':'schedule','--revision':'revision','--run-key':'runKey','--occurrence-id':'occurrenceId',
      '--at':'at','--cron':'cron','--timezone':'timezone','--cwd':'cwd','--server':'serverId','--model':'model',
      '--reasoning-effort':'reasoningEffort','--permission-mode':'initialPermissionMode','--prompt':'prompt',
    };
    const positions:string[]=[],seen=new Set<string>();
    while(argv.length) {
      const option=argv.shift()!;
      if(!option.startsWith('--')){positions.push(option);continue;}
      if(option==='--json')continue;
      const field=option==='--key'||option==='--idempotency-key'?'key':options[option];
      if(!field || field!=='key' && !allowed[action]!.includes(field))throw Error('Invalid automation option');
      if(seen.has(field))throw Error('Duplicate option');seen.add(field);
      const value=argv.shift();if(value===undefined)throw Error('Missing option value');
      if(field==='key'){key=value;continue;}
      args[field!]=field==='schedule'?JSON.parse(value):['limit','revision'].includes(field!)?Number(value):value;
    }
    if(!['list','show','runs'].includes(action) && !key)throw Error('An explicit --key is required');
    const { at,cron,timezone,...other } = args;
    args = other;
    if(at!==undefined || cron!==undefined || timezone!==undefined) {
      if (args.schedule !== undefined) throw Error('Choose one schedule');
      if(typeof at==='string' && /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{1,3})?(?:Z|[+-]\d\d:\d\d)$/u.test(at)
        && Number.isFinite(Date.parse(at)) && cron===undefined && timezone===undefined) args.schedule={kind:'once',at:Date.parse(at)};
      else if(at===undefined && typeof cron==='string' && cron.trim() && typeof timezone==='string' && timezone.trim())
        args.schedule={kind:'cron',expression:cron,timezone};
      else throw Error('Choose --at with an explicit offset or --cron and --timezone');
    }
    if(action==='create-new') {
      const { serverId,schedule,...target } = args;
      if(positions.length!==1 || !schedule || !target.projectId && !target.cwd) throw Error('Give a prompt, destination and schedule');
      if(target.initialPermissionMode!==undefined && target.initialPermissionMode!=='read-only') throw Error('New conversations require read-only');
      args={...(serverId===undefined?{}:{serverId}),target:{kind:'new-conversation',prompt:positions[0],...target},schedule};
    } else if(action==='create' && positions.length) {
      if(positions.length!==2 || args.grantId!==undefined || args.schedule===undefined) throw Error('Give a conversation, prompt and schedule');
      args={reference:positions[0],target:{kind:'existing-conversation',prompt:positions[1]},schedule:args.schedule};
    } else if(action==='list'||action==='create') {
      if(positions.length)throw Error('Unexpected positional argument');
    } else {
      if(positions.length!==1)throw Error('One automation identifier required');
      args.id=positions[0];
    }
    command='automation.'+(action==='create-new'?'create':action==='edit'?'update':action==='run-now'?'run':action);
  } else {
  ({command,arguments:args,idempotencyKey:key}=parse(argv));
  }
  const launcher = process.argv[1]!;
  const adjacent = join(dirname(launcher), 'connection.json');
  const path = process.env.OPENCRAFT_THREAD_CLI_CONNECTION ?? adjacent, info = await lstat(path);
  const uid = process.getuid?.();
  if (!info.isFile() || info.mode & 0o077 || info.size > 16_384) throw Error('Invalid private CLI connection');
  if (info.uid !== uid) {
    // Root Hands can run the Gateway-owned launcher from the shared execution
    // mount. Accept only its adjacent connection under the same private owner.
    if (uid !== 0 || path !== adjacent) throw Error('Invalid private CLI connection');
    const executable = await lstat(launcher);
    const directory = await lstat(dirname(launcher));
    if (!executable.isFile() || !directory.isDirectory() || executable.uid !== info.uid
      || directory.uid !== info.uid || executable.mode & 0o077 || directory.mode & 0o077)
      throw Error('Invalid private CLI connection');
  }
  const config = JSON.parse(await readFile(path, 'utf8')), url = new URL(config.url);
  if (url.protocol !== 'http:' || url.hostname !== '127.0.0.1' || url.pathname !== '/thread-cli' || url.username || url.password || url.search || url.hash || typeof config.token !== 'string') throw Error('Invalid local CLI endpoint');
  const response = await fetch(url, {method:'POST',headers:{authorization:'Bearer '+config.token,'content-type':'application/json'},
    body:JSON.stringify({command,arguments:args,...(key ? {idempotencyKey:key} : {})}),redirect:'error',signal:AbortSignal.timeout(30_000)});
  const reply = await response.json() as {result?:unknown;error?:string};
  if (!response.ok || reply.error) { process.stdout.write(JSON.stringify({error:reply.error??'thread_cli_outcome_unknown'})+'\n');process.exitCode=1;return; }
  process.stdout.write(JSON.stringify(reply.result)+'\n');
}
