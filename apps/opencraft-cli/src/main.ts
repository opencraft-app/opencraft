#!/usr/bin/env node
import { parseArgs, promisify } from 'node:util';
import { execFile } from 'node:child_process';
import { threadCli } from '@opencraft/session-capabilities/thread-cli';
import { readFile, writeFile, mkdir, rename } from 'node:fs/promises';
import { dirname, join, isAbsolute } from 'node:path';
import { homedir } from 'node:os';
import { randomUUID } from 'node:crypto';
import { pathToFileURL } from 'node:url';
import { CollaborationClient } from '@opencraft/appserver-client/collaboration';
import { parseConversationRef, conversationLink, encodeConversationRef, isConversationInitialPermissionMode, CONVERSATION_TAIL_MAX_TURNS, type ConversationRef, type ConversationMetadata } from '@opencraft/appserver-protocol/collaboration';
import { CliSshTransport } from './ssh';
import { CliError, classify } from './errors';
import { prepareSend, sendMessage, type SendInput } from './send';
import { automationCommands, automationHelp, automationRequest } from './automation';
export { CliError, classify } from './errors';

interface Profile { sshAlias: string; instanceId: string; defaultServer?: string; sshConfig?: string; webUrl?: string }
interface Connections { schemaVersion: 1; defaultConnection?: string; connections: Record<string, Profile> }
const help = `Usage: opencraft <command> [options]
For Agent parent/child orchestration, use opencraft context in the admitted execution.
Its private launcher uses this CLI's execution mode (OPENCRAFT_THREAD_CLI_CONNECTION).
  connection add <name> --ssh <alias> [--instance <id>] [--default]
  status
  server list
  server models [--cursor <cursor>]
  project list [--cursor <cursor>]
  thread create <message> (--project <id> | --cwd <absolute-path>) [--model <model>] [--permission-mode read-only|accept-edits|full] [--key <key>]
  thread list [--project <id>] [--cwd <absolute-path>] [--cursor <cursor>] [--include-title]
  thread list --space <id> --engine <id> [--limit <count>] [--cursor <cursor>] [--include-title]
  thread show <ref-or-link>
  thread archive <ref-or-link>
  thread unarchive <ref-or-link>
  thread options <ref-or-link>
  thread log <ref-or-link> [--cursor <cursor> | --tail <turns>]
  thread send <ref-or-link> [text] [--mode queue] --key <key>
    [--message-file <file|->] [--wait delivered --timeout 30s]
    [--mode steer --expected-turn <exact-turn-id>]
  thread show <ref-or-link> --delivery <request-id>
  thread lookup [ref-or-link] --key <key>
${automationHelp}
Options: --connection <name> --server <id> --json --help
SSH uses your SSH config, agent/key and known_hosts.
show/list return metadata. log reads one bounded page.
Non-interactive sends need --key. Pipe stdin or pass --message-file -.
Accepted is not completed. After a disconnected send, use lookup.
After a disconnected create, use thread lookup --key with no reference on a supporting Server.
Attention means open the UI. Configure --web-url during connection add for links.
`;
const configPath = () => process.env.OPENCRAFT_CONFIG ?? join(homedir(), '.config/opencraft/connections.json');
async function load(): Promise<Connections> {
  let raw: string;
  try { raw = await readFile(configPath(), 'utf8'); }
  catch (error) { if ((error as NodeJS.ErrnoException).code === 'ENOENT') return { schemaVersion: 1, connections: {} }; throw new CliError(2, 'INVALID_CONFIG', 'Cannot read connections.'); }
  try {
    const data = JSON.parse(raw) as Connections;
    if (data.schemaVersion !== 1 || !data.connections || typeof data.connections !== 'object' || Array.isArray(data.connections)) throw Error();
    for (const [name, profile] of Object.entries(data.connections)) {
      if (!/^[a-zA-Z0-9][\w.-]{0,63}$/u.test(name) || !profile || typeof profile.sshAlias !== 'string'
        || typeof profile.instanceId !== 'string' || !profile.instanceId || Object.keys(profile).some(key => !['sshAlias','instanceId','defaultServer','sshConfig','webUrl'].includes(key))
        || profile.sshConfig !== undefined && (typeof profile.sshConfig !== 'string' || !isAbsolute(profile.sshConfig))) throw Error();
      if (profile.webUrl !== undefined) webUrl(profile.webUrl);
    }
    return data;
  } catch { throw new CliError(2, 'INVALID_CONFIG', 'Invalid connections file.'); }
}
function webUrl(value: string): string {
  try {
    const url = new URL(value);
    if (!['https:', 'http:'].includes(url.protocol) || url.username || url.password || url.search || url.hash) throw Error();
    return url.href;
  } catch { throw new CliError(2, 'INVALID_ARGUMENTS', 'Use a public UI URL without credentials.'); }
}
function withAttentionLink(row: ConversationMetadata, profile: Profile) {
  return row.attention ? { ...row, attention: { ...row.attention, uiLink: profile.webUrl ? conversationLink(profile.webUrl, row.ref) : null } } : row;
}
export async function sendWithAttention(client: CollaborationClient, ref: ConversationRef, input: SendInput,
  scope: Parameters<typeof sendMessage>[3], profile: Profile) {
  if (input.execution?.mode === 'steer') return sendMessage(client, ref, input, scope);
  const receipt = await sendMessage(client, ref, input, scope);
  if (['submitted','injected'].includes(receipt.deliveryState)) return receipt;
  let metadata: ReturnType<typeof withAttentionLink> | undefined;
  try { metadata = withAttentionLink(await client.metadata(ref, 2000), profile); }
  catch { /* Auxiliary metadata is not execution authority or a send prerequisite. */ }
  if (!metadata) return { ...receipt, attention: { kind: 'unknown', interactionId: null,
    uiLink: profile.webUrl ? conversationLink(profile.webUrl, ref) : null, observedAt: null } };
  return metadata.attention ? { ...receipt, attention: { ...metadata.attention, observedAt: metadata.observedAt } } : receipt;
}
async function save(config: Connections) {
  const path = configPath(), temp = path + '.' + randomUUID();
  await mkdir(dirname(path), { recursive: true });
  await writeFile(temp, JSON.stringify(config, null, 2) + '\n', { mode: 0o600, flag: 'wx' });
  await rename(temp, path);
}
function reference(value: string | undefined, serverId: string | undefined): ConversationRef {
  if (!value) throw new CliError(2, 'INVALID_REFERENCE', 'Give a conversation ref.');
  const ref = parseConversationRef(value);
  if (ref) {
    if (serverId && serverId !== ref.serverId) throw new CliError(5, 'TARGET_CONFLICT', '--server conflicts with the ref.');
    return ref;
  }
  if (/^https?:/u.test(value)) throw new CliError(6, 'UNSUPPORTED_LINK', 'Copy the conversation link from the UI.');
  if (value.includes('://') || !serverId || !value.trim() || /[\s\x00-\x1f]/u.test(value)) throw new CliError(2, 'INVALID_REFERENCE', 'Give a canonical ref or --server.');
  return { serverId, threadId: value };
}
export async function run(argv: string[]) {
  let parsed;
  try {
    parsed = parseArgs({ args: argv, allowPositionals: true, tokens: true, options: {
      json: { type: 'boolean' }, help: { type: 'boolean', short: 'h' }, connection: { type: 'string' }, server: { type: 'string' },
      cursor: { type: 'string' }, tail: { type: 'string' }, 'permission-mode': {type:'string'}, 'include-title': { type: 'boolean' }, 'metadata-only': { type: 'boolean' },
      ssh: { type: 'string' }, instance: { type: 'string' }, default: { type: 'boolean' }, 'default-server': { type: 'string' },
      'ssh-config': { type: 'string' },
      mode: { type: 'string' }, key: { type: 'string' }, 'message-file': { type: 'string' },
      wait: { type: 'string' }, timeout: { type: 'string' }, delivery: { type: 'string' }, 'delivery-key': { type: 'string' },
      project: { type: 'string' }, cwd: { type: 'string' }, 'expected-turn': { type: 'string' }, 'web-url': { type: 'string' },
      model: { type: 'string' }, 'reasoning-effort': { type: 'string' },
      'host-id': { type: 'string' }, environment: { type: 'string' }, argv: { type: 'string' },
      'empty-workspace': { type: 'boolean' },
      at: { type: 'string' }, cron: { type: 'string' }, timezone: { type: 'string' },
      revision: { type: 'string' }, conversation: { type: 'string' }, prompt: { type: 'string' },
      space: { type: 'string' }, engine: { type: 'string' }, limit: { type: 'string' },
    } });
  } catch { throw new CliError(2, 'INVALID_ARGUMENTS', 'Check --help.'); }
  const optionNames = parsed.tokens.filter(token => token.kind === 'option').map(token => token.name);
  if (new Set(optionNames).size !== optionNames.length) throw new CliError(2, 'INVALID_ARGUMENTS', 'Do not repeat options.');
  const options = parsed.values, args = parsed.positionals;
  if (options.help || args.length === 0) return { help };
  const command = args.slice(0, args[0] === 'status' ? 1 : 2).join(' ');
  const counts: Record<string, number> = { status: 1, 'server list': 2, 'server models': 2, 'project list': 2, 'connection add': 3, 'thread create': 3, 'thread list': 2, 'thread show': 3, 'thread options': 3, 'thread log': 3,
    'thread archive': 3, 'thread unarchive': 3, 'thread send': args.length === 4 ? 4 : 3, 'thread lookup': args.length === 2 ? 2 : 3 };
  const automation = args[0] === 'automation' && Object.hasOwn(automationCommands, args[1] ?? '') ? automationCommands[args[1]!] : undefined;
  if ((automation?.count ?? counts[command]) !== args.length) throw new CliError(2, 'INVALID_ARGUMENTS', 'Check --help.');
  const allowed = automation ? ['json', 'connection', ...automation.flags] : ['json', 'connection', 'server', ...(command === 'thread create' ? ['key','project','cwd','model','permission-mode'] : []), ...(command === 'connection add' ? ['ssh','ssh-config','instance','default','default-server','web-url'] : []),
    ...(['thread list','thread log','project list','server models'].includes(command) ? ['cursor'] : []), ...(command === 'thread log' ? ['tail'] : []), ...(command === 'thread list' ? ['include-title','metadata-only','project','cwd','space','engine','limit'] : []),
    ...(command === 'thread send' ? ['mode','key','message-file','wait','timeout','expected-turn'] : []),
    ...(command === 'thread lookup' ? ['key'] : []), ...(command === 'thread show' ? ['delivery','delivery-key'] : [])];
  if (Object.keys(options).some(key => !allowed.includes(key))) throw new CliError(2, 'INVALID_ARGUMENTS', 'Option is not valid for this command.');
  const automationCall = automation && automationRequest(args, options, value =>
    reference(value, options.server ?? (parseConversationRef(value) ? undefined : profile.defaultServer)), servers => {
      const selected = options.server ?? profile.defaultServer;
      const eligible = selected ? servers.filter(server => server.serverId === selected)
        : servers.filter(server => server.engine === 'codex' && server.capabilities.create);
      if (eligible.length === 0) throw new CliError(3, 'UNKNOWN_SERVER', 'Server unavailable.');
      if (eligible.length > 1) throw new CliError(5, 'AMBIGUOUS_SERVER', 'Choose --server.');
      return eligible[0]!.serverId;
    });
  const scopedList = !automation && (options.space !== undefined || options.engine !== undefined || options.limit !== undefined);
  const listLimit = options.limit === undefined ? undefined : Number(options.limit);
  if (scopedList && (!options.space?.trim() || !options.engine?.trim() || options.server !== undefined
    || options.project !== undefined || options.cwd !== undefined || options['metadata-only'] !== undefined
    || (listLimit !== undefined && (!/^\d+$/u.test(options.limit!) || listLimit < 1 || listLimit > 100))))
    throw new CliError(2, 'INVALID_ARGUMENTS', 'Give both --space and --engine. Use --limit 1 through 100.');
  if (options.delivery !== undefined && options['delivery-key'] !== undefined) throw new CliError(2, 'INVALID_ARGUMENTS', 'Choose --delivery or --delivery-key.');
  if (command === 'thread lookup' && (!options.key?.trim() || options.key.length > 128 || /[\x00-\x1f\x7f]/u.test(options.key)))
    throw new CliError(2, 'INVALID_ARGUMENTS', 'Lookup needs a valid --key.');
  if (options.cwd !== undefined && !options.cwd.startsWith('/')) throw new CliError(2, 'INVALID_ARGUMENTS', '--cwd must be absolute on the Server.');
  const initialPermissionMode = options['permission-mode'];
  if (command === 'thread create') {
    if ((!options.project && !options.cwd) || options.project === '' || options.cwd === '')
      throw new CliError(2, 'INVALID_ARGUMENTS', 'thread create needs --project or --cwd.');
    if (!args[2]?.trim() || args[2].length > 16384 || (options.key !== undefined && (!options.key.trim() || options.key.length > 128 || /[\x00-\x1f\x7f]/u.test(options.key))))
      throw new CliError(2, 'INVALID_ARGUMENTS', 'Check message and operation key.');
    if (initialPermissionMode !== undefined && !isConversationInitialPermissionMode(initialPermissionMode))
      throw new CliError(2, 'INVALID_ARGUMENTS', '--permission-mode must be read-only, accept-edits or full.');
    if (options.model !== undefined && (!options.model.trim() || options.model.length > 2048 || /[\x00-\x1f\x7f]/u.test(options.model)))
      throw new CliError(2, 'INVALID_ARGUMENTS', 'Give a valid --model.');
  }
  const tail = options.tail === undefined ? undefined : Number(options.tail);
  if (tail !== undefined && (options.cursor !== undefined || !/^\d+$/u.test(options.tail!) || !Number.isInteger(tail) || tail < 1 || tail > CONVERSATION_TAIL_MAX_TURNS))
    throw new CliError(2, 'INVALID_ARGUMENTS', `--tail needs 1 to ${CONVERSATION_TAIL_MAX_TURNS} turns and cannot be combined with --cursor.`);
  const sendInput = command === 'thread send' ? await prepareSend(args[3], options['message-file'], options.key, options.mode, options.wait, options.timeout, options['expected-turn']) : null;
  const config = await load();
  let profile: Profile, selected: string, selectionSource: string;
  const adding = args[0] === 'connection' && args[1] === 'add';
  if (adding) {
    selected = args[2] ?? '';
    if (args.length !== 3 || !/^[a-zA-Z0-9][\w.-]{0,63}$/u.test(selected) || !options.ssh) throw new CliError(2, 'INVALID_ARGUMENTS', 'Use connection add <name> --ssh <alias>.');
    if (Object.hasOwn(config.connections, selected)) throw new CliError(5, 'CONNECTION_EXISTS', 'Connection already exists.');
    if (options['ssh-config'] && !isAbsolute(options['ssh-config'])) throw new CliError(2, 'INVALID_ARGUMENTS', 'SSH config path must be absolute.');
    profile = { sshAlias: options.ssh, instanceId: options.instance ?? '',
      ...(options['default-server'] ? { defaultServer: options['default-server'] } : {}), ...(options['ssh-config'] ? { sshConfig: options['ssh-config'] } : {}),
      ...(options['web-url'] ? { webUrl: webUrl(options['web-url']) } : {}) };
    selectionSource = 'argument';
  } else {
    selected = options.connection ?? process.env.OPENCRAFT_CONNECTION ?? config.defaultConnection ?? '';
    selectionSource = options.connection ? 'argument' : process.env.OPENCRAFT_CONNECTION ? 'environment' : 'default';
    if (!selected) throw new CliError(Object.keys(config.connections).length ? 5 : 3, 'CONNECTION_REQUIRED', 'Choose --connection.', false, { connections: Object.keys(config.connections) });
    const found = Object.hasOwn(config.connections, selected) ? config.connections[selected] : undefined;
    if (!found) throw new CliError(3, 'UNKNOWN_CONNECTION', 'Connection not registered.');
    profile = found;
  }
  let transport: CliSshTransport;
  try { transport = new CliSshTransport(profile.sshAlias, profile.sshConfig); }
  catch { throw new CliError(2, 'INVALID_ARGUMENTS', 'Invalid SSH alias.'); }
  const client = new CollaborationClient(transport);
  try {
    await client.connect();
    const directory = await client.servers();
    if (profile.instanceId && profile.instanceId !== directory.instanceId) throw new CliError(3, 'INSTANCE_MISMATCH', 'Instance identity changed.');
    if (adding) {
      if (profile.defaultServer && !directory.servers.some(server => server.serverId === profile.defaultServer)) throw new CliError(3, 'UNKNOWN_SERVER', 'Default Server unavailable.');
      config.connections[selected] = { ...profile, instanceId: directory.instanceId };
      if (options.default) config.defaultConnection = selected;
      await save(config);
      return { connection: selected, instanceId: directory.instanceId, actor: directory.actor };
    }
    if (automationCall) return await automationCall(client, directory.servers);
    if (args[0] === 'server' && args[1] === 'list' && args.length === 2) return directory;
    if (scopedList) return await client.activeThreads({
      spaceId: options.space!, engine: options.engine!, limit: listLimit, cursor: options.cursor,
      includeTitle: options['include-title'],
    });
    const uriRef = args[0] === 'thread' && !['list','create'].includes(args[1]!) && args[2] !== undefined ? reference(args[2], options.server ?? (parseConversationRef(args[2] ?? '') ? undefined : profile.defaultServer)) : null;
    const serverId = options.server ?? uriRef?.serverId ?? profile.defaultServer;
    const candidates = directory.servers.filter(server => !serverId || server.serverId === serverId);
    if (candidates.length === 0) throw new CliError(3, 'UNKNOWN_SERVER', 'Server unavailable.');
    if (candidates.length !== 1) throw new CliError(5, 'AMBIGUOUS_SERVER', 'Choose --server.', false, { servers: candidates.map(server => server.serverId) });
    const server = candidates[0]!;
    if (args[0] === 'status' && args.length === 1) return { connection: selected, selectionSource, instanceId: directory.instanceId,
      actor: directory.actor, server, connectionState: server.connectionState };
    if (command === 'server models') {
      if (server.capabilities.modelDiscovery !== true) throw new CliError(6, 'UNSUPPORTED_CAPABILITY', 'Host lacks model discovery.');
      return await client.models(server.serverId, options.cursor);
    }
    if (command === 'thread options') {
      if (server.capabilities.executionOptions !== true) throw new CliError(6, 'UNSUPPORTED_CAPABILITY', 'Host lacks execution options.');
      return await client.options(uriRef!);
    }
    if (command === 'project list') {
      if (server.capabilities.projectDiscovery !== true) throw new CliError(6, 'UNSUPPORTED_CAPABILITY', 'Host lacks project discovery.');
      return await client.projects(server.serverId, options.cursor);
    }
    if (args[0] !== 'thread') throw new CliError(2, 'INVALID_ARGUMENTS', 'Check --help.');
    if (args[1] === 'list' && args.length === 2) {
      if ((options.project !== undefined || options.cwd !== undefined) && server.capabilities.discoverFilters !== true) throw new CliError(6, 'UNSUPPORTED_CAPABILITY', 'Host lacks discovery filters.');
      const result = await client.discover(server.serverId, options.cursor, options['include-title'], { projectId: options.project, cwd: options.cwd });
      return { ...result, conversations: result.conversations.map(row => withAttentionLink(row, profile)) };
    }
    if (command === 'thread create') {
      if (!server.capabilities.create || (initialPermissionMode !== undefined && !server.capabilities.initialPermissionMode))
        throw new CliError(6, 'UNSUPPORTED_CAPABILITY', 'Host lacks thread creation or the requested initial permission control.');
      if (options.model !== undefined && server.capabilities.createModel !== true)
        throw new CliError(6, 'UNSUPPORTED_CAPABILITY', 'Host lacks model selection at thread creation.');
      if (server.engine === 'pi' && initialPermissionMode !== 'full')
        throw new CliError(2, 'INVALID_ARGUMENTS', 'Pi thread creation requires --permission-mode full.');
      client.require('create');
      if (initialPermissionMode !== undefined) client.require('initialPermissionMode');
      if (options.model !== undefined) client.require('createModel');
      const operationKey = options.key ?? randomUUID();
      const lookupSupported = server.capabilities.createLookup === true;
      if (lookupSupported && options.key === undefined) {
        client.require('createLookup');
        const operations = join(dirname(configPath()), 'operations');
        try {
          await mkdir(operations, { recursive: true, mode: 0o700 });
          await writeFile(join(operations, 'create-' + operationKey + '.json'), JSON.stringify({
            schemaVersion: 1, command: 'create', operationKey, instanceId: directory.instanceId,
            actorId: directory.actor.id, serverId: server.serverId, createdAt: Date.now(),
          }) + '\n', { flag: 'wx', mode: 0o600 });
        } catch { throw new CliError(2, 'OPERATION_RECORD_FAILED', 'Cannot save operation key.'); }
      }
      const target = { serverId: server.serverId, projectId: options.project, cwd: options.cwd,
        ...(options.model === undefined ? {} : { model: options.model }),
        initialPermissionMode: isConversationInitialPermissionMode(initialPermissionMode) ? initialPermissionMode : undefined };
      const unknown = (details: object) => new CliError(7, 'CREATE_OUTCOME_UNKNOWN',
        lookupSupported ? 'Creation or first input could not be confirmed. Use thread lookup --key without a reference.'
          : 'Creation or first input could not be confirmed. Inspect the server before retrying.',
        false, { operationKey, serverId: server.serverId, ...details });
      let creation;
      try { creation = await client.create(target, args[2]!, operationKey); }
      catch (cause) {
        if (classify(cause).exitCode === 7) throw unknown({});
        throw cause;
      }
      const result = { ...creation, reference: creation.ref && encodeConversationRef(creation.ref) };
      if (creation.firstMessageState === 'unknown') throw unknown(result);
      if (creation.firstMessageState === 'rejected')
        throw new CliError(8, 'FIRST_MESSAGE_REJECTED', 'Thread created; the engine rejected its first message.', false, result);
      return result;
    }
    if (args[1] === 'show' && args.length === 3) {
      if (options.delivery !== undefined) return await client.delivery(uriRef!, options.delivery);
      if (options['delivery-key'] !== undefined) return await client.lookup(uriRef!, options['delivery-key']);
      return withAttentionLink(await client.metadata(uriRef!), profile);
    }
    if (args[1] === 'lookup') {
      if (uriRef) return await client.lookup(uriRef, options.key!);
      if (server.capabilities.createLookup !== true) throw new CliError(6, 'UNSUPPORTED_CAPABILITY', 'Host lacks creation lookup.');
      const result = await client.lookupCreation(server.serverId, options.key!);
      if (!result.found) return result;
      const ref = result.receipt.ref;
      return { ...result, receipt: { ...result.receipt, reference: ref && encodeConversationRef(ref) } };
    }
    if (args[1] === 'archive' || args[1] === 'unarchive') {
      if (server.capabilities[args[1]] !== true) throw new CliError(6, 'UNSUPPORTED_CAPABILITY', 'Host lacks thread ' + args[1] + '.');
      try { return await client.setArchived(uriRef!, args[1]); }
      catch (error) {
        const fault = classify(error);
        if (fault.code === 'TIMEOUT' || fault.code === 'CONNECTION_UNAVAILABLE')
          throw new CliError(7, 'ARCHIVE_OUTCOME_UNKNOWN', 'Inspect the thread before retrying.');
        throw fault;
      }
    }
    if (args[1] === 'send' && sendInput) {
      if (server.capabilities[sendInput.execution?.mode ?? 'queue'] !== true) throw new CliError(6, 'UNSUPPORTED_CAPABILITY', 'Host lacks this input mode.');
      return await sendWithAttention(client, uriRef!, sendInput, { instanceId: directory.instanceId, actorId: directory.actor.id,
        recordsDirectory: join(dirname(configPath()), 'operations') }, profile);
    }
    if (args[1] === 'log' && args.length === 3) {
      if (server.capabilities.boundedRead !== true) throw new CliError(6, 'UNSUPPORTED_CAPABILITY', 'Host lacks bounded history for this engine.');
      if (tail !== undefined) {
        if (server.capabilities.tailRead !== true) throw new CliError(6, 'UNSUPPORTED_CAPABILITY', 'Host lacks tail history.');
        return await client.tail(uriRef!, tail);
      }
      return await client.read(uriRef!, options.cursor);
    }
    throw new CliError(2, 'INVALID_ARGUMENTS', 'Check --help.');
  } finally { await client.close(); }
}
export async function main(argv = process.argv.slice(2)) {
  if (process.env.OPENCRAFT_THREAD_CLI) {
    try {
      const {stdout,stderr}=await promisify(execFile)(process.env.OPENCRAFT_THREAD_CLI,argv,{maxBuffer:1024*1024});
      process.stdout.write(stdout);process.stderr.write(stderr);
    } catch (cause) {
      const error=cause as {stdout?:string;stderr?:string};
      if(error.stdout)process.stdout.write(error.stdout);
      if(error.stderr)process.stderr.write(error.stderr);
      process.exitCode=1;
    }
    return;
  }
  if (process.env.OPENCRAFT_THREAD_CLI_CONNECTION) {
    try { await threadCli(argv); }
    catch { process.stderr.write('Execution CLI failed; inspect state before retrying an uncertain write\n'); process.exitCode=1; }
    return;
  }
  try {
    const data = await run(argv);
    if ('help' in data && !argv.includes('--json')) process.stdout.write(data.help as string);
    else process.stdout.write(JSON.stringify({ schemaVersion: 1, ok: true, data }) + '\n');
  } catch (error) {
    const fault = classify(error);
    process.stdout.write(JSON.stringify({ schemaVersion: 1, ok: false, error: { code: fault.code, message: fault.message, retryable: fault.retryable,
      ...(fault.details === undefined ? {} : { details: fault.details }) } }) + '\n');
    process.exitCode = fault.exitCode;
  }
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await main();
