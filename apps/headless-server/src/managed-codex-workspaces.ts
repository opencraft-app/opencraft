import { createHmac } from 'node:crypto';
import { lstat, mkdir } from 'node:fs/promises';
import { dirname, isAbsolute, join, resolve } from 'node:path';

const leafName = /^thread-[a-f0-9]{64}$/u;

/** This root is a separate deployment mount, never the legacy projectless directory. */
export async function assertManagedCodexRoot(root: string) {
  if (process.getuid?.() !== 0 || !isAbsolute(root) || root === '/' || resolve(root) !== root)
    throw new Error('Managed Codex workspaces require a dedicated root Hands directory');
  for (let path = root; ; path = dirname(path)) {
    const info = await lstat(path);
    if (!info.isDirectory() || info.uid !== 0 || info.gid !== 0 ||
        (path === root ? (info.mode & 0o7777) !== 0o711 : (info.mode & 0o122) !== 0o100))
      throw new Error('Managed Codex workspace directory has unsafe ownership or permissions');
    if (path === '/') break;
  }
}

export function isManagedCodexPath(root: string, value: unknown): value is string {
  return typeof value === 'string' && dirname(value) === root && leafName.test(value.slice(root.length + 1));
}

export async function allocateManagedCodexWorkspace(root: string, token: string, key: unknown, signal: AbortSignal) {
  if (typeof key !== 'string' || !/^[a-f0-9]{64}$/u.test(key)) throw new Error('Invalid workspace allocation key');
  // An admitted creation key identifies one directory across a lost response. The
  // private key and unwritable parent reserve the name to this owner.
  const cwd = join(root, 'thread-' + createHmac('sha256', token).update(key).digest('hex'));
  signal.throwIfAborted();
  try {
    await mkdir(cwd, { mode: 0o700 });
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
  }
  const info = await lstat(cwd);
  if (!info.isDirectory() || info.uid !== 0 || info.gid !== 0 || (info.mode & 0o7777) !== 0o700)
    throw new Error('Allocated Codex workspace is not private');
  signal.throwIfAborted();
  return cwd;
}
