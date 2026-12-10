import { createHmac } from "node:crypto";
import type { Stats } from "node:fs";
import { lstat, mkdir, realpath, writeFile } from "node:fs/promises";
import { dirname, isAbsolute, join, resolve } from "node:path";

const leafName = /^thread-[a-f0-9]{64}$/u;
const registrationDirectory = (root: string) => join(root, ".allocations");
const registration = (root: string, cwd: string) => join(registrationDirectory(root), cwd.slice(root.length + 1));

/** This root is a separate deployment mount, never the legacy projectless directory. */
export async function assertManagedCodexRoot(root: string) {
  if (process.getuid?.() !== 0 || !isAbsolute(root) || root === "/" || resolve(root) !== root)
    throw new Error("Managed Codex workspaces require a dedicated root Hands directory");
  for (let path = root; ; path = dirname(path)) {
    const info = await lstat(path);
    if (
      !info.isDirectory() ||
      info.uid !== 0 ||
      info.gid !== 0 ||
      (path === root ? (info.mode & 0o7777) !== 0o711 : (info.mode & 0o122) !== 0o100)
    )
      throw new Error("Managed Codex workspace directory has unsafe ownership or permissions");
    if (path === "/") break;
  }
}

export function isManagedCodexPath(root: string, value: unknown): value is string {
  return typeof value === "string" && dirname(value) === root && leafName.test(value.slice(root.length + 1));
}

/** An ordinary explicit cwd cannot claim the managed tree or another allocation. */
export async function authorizeManagedCodexSelection(
  root: string,
  input: Record<string, unknown>,
  receipt?: string,
  readRetainedCwd?: () => Promise<string | undefined>,
) {
  const cwd = input.cwd,
    roots = input.runtimeWorkspaceRoots;
  if (
    receipt !== undefined &&
    (!isManagedCodexPath(root, receipt) ||
      cwd !== receipt ||
      !Array.isArray(roots) ||
      roots.length !== 1 ||
      roots[0] !== receipt)
  ) {
    throw Error("Managed Codex workspace allocation does not match the selected cwd");
  }
  const within = (parent: string, path: string) =>
    path === parent || path.startsWith(parent === "/" ? "/" : parent + "/");
  const object = (value: unknown): Record<string, unknown> =>
    value !== null && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
  const policyRoots = object(input.sandboxPolicy).writableRoots;
  const config = object(input.config);
  const writeRootLists = [
    roots,
    policyRoots,
    object(config.sandbox_workspace_write).writable_roots,
    config["sandbox_workspace_write.writable_roots"],
  ];
  let retained: Promise<string | undefined> | undefined;
  const check = async (path: unknown, writable: boolean, selectedCwd = cwd, selectedRoots = roots) => {
    if (typeof path !== "string" || path === receipt) return;
    const overlaps = (value: string) => within(root, value) || (writable && within(value, root));
    const absolute = resolve(path);
    if (!overlaps(absolute) && !overlaps(await realpath(path).catch(() => absolute))) return;
    // Resolve retained custody only for an exact leaf, never for aliases or
    // ancestors. If explicitly supplied, the runtime roots must be that leaf.
    if (
      receipt === undefined &&
      isManagedCodexPath(root, path) &&
      (selectedCwd == null || selectedCwd === path) &&
      (selectedRoots == null ||
        (Array.isArray(selectedRoots) && selectedRoots.length === 1 && selectedRoots[0] === path)) &&
      readRetainedCwd &&
      path === (await (retained ??= readRetainedCwd()))
    )
      return;
    throw Error("Managed Codex workspaces can only be selected by the allocation owner");
  };
  await check(cwd, false);
  for (const paths of writeRootLists) if (Array.isArray(paths)) for (const path of paths) await check(path, true);
  if (Array.isArray(input.environments))
    for (const value of input.environments) {
      const environment = object(value),
        envRoots = environment.runtimeWorkspaceRoots;
      await check(environment.cwd, false, environment.cwd, envRoots);
      if (Array.isArray(envRoots)) for (const path of envRoots) await check(path, true, environment.cwd, envRoots);
    }
}

/** A private projectless directory is allocated later by the execution
 * owner. A caller cannot select a sibling or a root containing them. */
export async function authorizeProjectlessCodexSelection(
  root: string,
  input: Record<string, unknown>,
  readRetainedCwd?: () => Promise<string | undefined>,
) {
  const within = (parent: string, path: string) => path === parent || path.startsWith(parent + "/");
  const check = async (value: unknown) => {
    if (typeof value !== "string" || !isAbsolute(value)) return;
    const requested = resolve(value);
    const canonical = await realpath(requested).catch(() => requested);
    if (![requested, canonical].some(path => within(root, path) || within(path, root) || path === "/")) return;
    if (canonical === value && canonical !== root && within(root, canonical) && canonical === await readRetainedCwd?.()) return;
    throw Error("Projectless Codex workspaces can only be selected by the allocation owner");
  };
  await check(input.cwd);
  if (Array.isArray(input.runtimeWorkspaceRoots))
    for (const value of input.runtimeWorkspaceRoots) await check(value);
}

function isPrivateOwnerEntry(info: Stats, mode: number) {
  return info.uid === 0 && info.gid === 0 && (info.mode & 0o7777) === mode;
}

export async function confirmedManagedCodexWorkspace(root: string, cwd: string) {
  if (!isManagedCodexPath(root, cwd)) return false;
  const info = await lstat(cwd).catch(() => null);
  const registrations = await lstat(registrationDirectory(root)).catch(() => null);
  if (
    !info?.isDirectory() ||
    !isPrivateOwnerEntry(info, 0o700) ||
    !registrations?.isDirectory() ||
    !isPrivateOwnerEntry(registrations, 0o700)
  )
    return false;
  const receipt = await lstat(registration(root, cwd)).catch(() => null);
  return !!receipt?.isFile() && receipt.size === 0 && isPrivateOwnerEntry(receipt, 0o600);
}

async function createDirectory(path: string) {
  try {
    await mkdir(path, { mode: 0o700 });
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
  }
}

export async function allocateManagedCodexWorkspace(root: string, token: string, key: unknown, signal: AbortSignal) {
  if (typeof key !== "string" || !/^[a-f0-9]{64}$/u.test(key)) throw new Error("Invalid workspace allocation key");
  // An admitted creation key identifies one directory across a lost response. The
  // private key and unwritable parent reserve the name to this owner.
  const cwd = join(root, "thread-" + createHmac("sha256", token).update(key).digest("hex"));
  signal.throwIfAborted();
  await createDirectory(cwd);
  const info = await lstat(cwd);
  if (!info.isDirectory() || !isPrivateOwnerEntry(info, 0o700))
    throw new Error("Allocated Codex workspace is not private");
  // Sibling registration, outside the sandbox's writable cwd. A folder alone
  // is not a receipt and cannot authorize an exec-server launch.
  const directory = registrationDirectory(root);
  await createDirectory(directory);
  const parent = await lstat(directory);
  if (!parent.isDirectory() || !isPrivateOwnerEntry(parent, 0o700))
    throw new Error("Managed allocation ledger is not private");
  try {
    await writeFile(registration(root, cwd), "", { flag: "wx", mode: 0o600, signal });
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
  }
  if (!(await confirmedManagedCodexWorkspace(root, cwd))) throw new Error("Managed allocation receipt is missing");
  signal.throwIfAborted();
  return cwd;
}
