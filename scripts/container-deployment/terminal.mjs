import { randomBytes } from 'node:crypto';
import { lstat, mkdir, realpath, stat, writeFile } from 'node:fs/promises';
import { basename, dirname, isAbsolute, relative, resolve } from 'node:path';
import { startTerminalPtyOwner } from '../../apps/local-agent-host/src/terminal-pty-owner.js';
import { verifyHandsCgroup } from '@opencraft/sandbox-node/hands-unix';
import { validateEnvironmentName } from '@opencraft/execution-environment/account-environment';
import { deploymentPaths, pathsOverlap, readPrivateToken } from './paths.mjs';
import { handsResources } from './resources.mjs';

const methods = new Set(['process/spawn', 'process/attach', 'process/list', 'process/writeStdin', 'process/resizePty', 'process/kill']);
const isWithinRoot = (root, candidate) => {
  const path = relative(root, candidate);
  return path === '' || path !== '..' && !path.startsWith('../') && !isAbsolute(path);
};

async function canonicalPath(target) {
  const parts = [];
  let current = resolve(target);
  for (;;) {
    try { return parts.length ? resolve(await realpath(current), ...parts.reverse()) : await realpath(current); }
    catch (error) {
      if (error?.code !== 'ENOENT') throw error;
      const parent = dirname(current);
      if (parent === current) return resolve(target);
      parts.push(basename(current));
      current = parent;
    }
  }
}

async function resolveTerminalRoots(paths) {
  const canonicalRuntime = await realpath(paths.runtimeDirectory);
  if (canonicalRuntime === '/' || !(await stat(canonicalRuntime)).isDirectory())
    throw new Error('Terminal runtime workspace must be an existing non-root directory');
  const canonicalExecution = paths.executionDirectory ? await realpath(paths.executionDirectory) : null;
  const roots = [canonicalRuntime];
  const addRoot = root => { if (!roots.includes(root)) roots.push(root); };

  const resolveProjectlessRoot = async (directory, { required }) => {
    if (!directory) return;
    const inRuntime = isWithinRoot(paths.runtimeDirectory, directory);
    const inExecution = Boolean(paths.executionDirectory && isWithinRoot(paths.executionDirectory, directory));
    if (!inRuntime && !inExecution) {
      if (!required) return;
      await mkdir(directory, { recursive: true, mode: 0o700 });
      const canonical = await realpath(directory);
      if (canonical === '/' || !(await stat(canonical)).isDirectory())
        throw new Error(`Terminal projectless directory ${directory} must resolve to a non-root directory`);
      addRoot(canonical);
      return;
    }
    const nearest = await canonicalPath(directory);
    const nearestContained = (inRuntime && isWithinRoot(canonicalRuntime, nearest))
      || (inExecution && canonicalExecution !== null && isWithinRoot(canonicalExecution, nearest));
    if (nearest === '/' || !nearestContained)
      throw new Error(`Terminal projectless directory ${directory} escapes its mount via symlink`);
    await mkdir(directory, { recursive: true, mode: 0o700 });
    const canonical = await realpath(directory);
    if (canonical === '/' || !(await stat(canonical)).isDirectory())
      throw new Error(`Terminal projectless directory ${directory} must resolve to a non-root directory`);
    const contained = (inRuntime && isWithinRoot(canonicalRuntime, canonical))
      || (inExecution && canonicalExecution !== null && isWithinRoot(canonicalExecution, canonical));
    if (!contained)
      throw new Error(`Terminal projectless directory ${directory} escapes its mount via symlink`);
    addRoot(canonical);
  };

  await resolveProjectlessRoot(paths.codexProjectlessDirectory, { required: true });
  await resolveProjectlessRoot(paths.dshProjectlessDirectory, { required: false });

  const extraRoots = paths.terminalWorkspaceRoots ?? [];
  if (extraRoots.length > 0) {
    const reservedCandidates = [
      paths.dataDirectory,
      paths.executionDirectory,
      paths.browserDirectory,
      paths.logDirectory,
      paths.agentRunDirectory,
      paths.agentLinkDirectory,
    ].filter(Boolean);
    const reserved = new Set();
    for (const candidate of reservedCandidates) {
      reserved.add(resolve(candidate));
      reserved.add(await canonicalPath(candidate));
    }
    const reservedList = [...reserved];
    for (const entry of extraRoots) {
      if (typeof entry !== 'string' || !isAbsolute(entry) || entry.includes('\0'))
        throw new Error('OPENCRAFT_TERMINAL_WORKSPACE_ROOTS entries must be absolute non-root paths');
      const canonical = await realpath(entry);
      const info = await stat(canonical);
      if (!info.isDirectory() || canonical === '/')
        throw new Error(`OPENCRAFT_TERMINAL_WORKSPACE_ROOTS entry ${entry} must resolve to an existing non-root directory`);
      if (reservedList.some(root => pathsOverlap(canonical, root)))
        throw new Error(`OPENCRAFT_TERMINAL_WORKSPACE_ROOTS entry ${entry} overlaps deployment state or control directories`);
      addRoot(canonical);
    }
  }
  return roots;
}

export async function startHandsTerminal(paths, { verify = true } = {}) {
  if (verify) await verifyHandsCgroup(handsResources());
  await mkdir(paths.terminalDirectory, { recursive: true, mode: 0o700 });
  const directory = await lstat(paths.terminalDirectory);
  if (!directory.isDirectory() || directory.isSymbolicLink() || directory.uid !== process.getuid() || directory.mode & 0o077)
    throw new Error('Terminal owner directory must be private');
  try { await writeFile(paths.terminalToken, randomBytes(32).toString('hex') + '\n', { mode: 0o600, flag: 'wx' }); }
  catch (error) { if (error.code !== 'EEXIST') throw error; }
  const token = await readPrivateToken(paths.terminalToken);
  const roots = await resolveTerminalRoots(paths);
  // A Host that pins an ENV issuer on attach launches through capsules opened
  // here under this owner's reservation; other Hosts are unchanged.
  return startTerminalPtyOwner(paths.terminalDirectory, paths.terminalEndpoint, { token, environmentLaunch: true, prepare: async (method, params, identity) => {
    if (method === 'process/threadScopes' && identity?.lifecycleAuthority === true) return identity;
    if (method === 'process/releaseThread' && identity?.lifecycleAuthority === true
      && typeof identity.scope?.hostId === 'string' && typeof identity.scope?.threadId === 'string') return identity;
    if (!methods.has(method) || !identity || typeof identity.owner !== 'string' || identity.owner.length > 512 ||
      typeof identity.quotaOwner !== 'string' || identity.quotaOwner.length > 512) throw new Error('Invalid terminal authority');
    if (method !== 'process/spawn') return identity;
    if (!params || typeof params !== 'object' || Array.isArray(params)) throw new Error('Invalid terminal workspace');
    const rawCwd = params.cwd == null ? paths.runtimeDirectory : params.cwd;
    if (typeof rawCwd !== 'string' || !isAbsolute(rawCwd) || rawCwd.includes('\0')) throw new Error('Invalid terminal workspace');
    const cwd = await realpath(rawCwd);
    if (!roots.some(root => isWithinRoot(root, cwd)))
      throw new Error('Terminal workspace is outside execution mounts');
    const env = {};
    // Only the execution owner supplies HOME/PATH. Brain's ambient credentials
    // and loader variables never become terminal process environment.
    for (const key of ['PATH', 'HOME', 'LANG', 'LC_ALL', 'LC_CTYPE', 'SHELL', 'USER', 'LOGNAME', 'TMPDIR'])
      if (process.env[key] !== undefined) env[key] = process.env[key];
    if (!identity.env || Object.keys(identity.env).length > 100) throw new Error('Invalid terminal environment');
    let bytes = 0;
    for (const [key, value] of Object.entries(identity.env)) {
      validateEnvironmentName(key);
      if (typeof value !== 'string' || value.includes('\0') || Buffer.byteLength(value) > 16384) throw new Error('Invalid terminal environment');
      bytes += Buffer.byteLength(value);
      if (bytes > 65536) throw new Error('Terminal environment exceeds its budget');
      env[key] = value;
    }
    // Without a character locale, Bash/Readline renders UTF-8 input as octal
    // escapes. Default only when neither the execution owner nor caller chose one.
    if (!env.LANG && !env.LC_ALL && !env.LC_CTYPE) env.LANG = 'C.UTF-8';
    return { ...identity, cwd, env: { ...env, TERM: 'xterm-256color' } };
  } });
}

if (process.argv[2] === '--hands-terminal-owner') {
  const stop = await startHandsTerminal(deploymentPaths());
  for (const signal of ['SIGTERM', 'SIGINT']) process.once(signal, () => { void stop().then(() => { process.exitCode = 0; }, () => { process.exitCode = 1; }); });
  console.log('OpenCraft Hands terminal owner ready');
}
