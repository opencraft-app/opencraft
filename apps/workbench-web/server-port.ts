export const MANUAL_WORKBENCH_PORT = 10_000;

/**
 * Manual starts keep the documented 10000/strictPort contract. Automation can
 * request port 0 and read the actual address from Vite's resolved URLs.
 */
export function workbenchServerPort(raw = process.env.OPENCRAFT_WORKBENCH_PORT): { port: number; strictPort: boolean } {
  const value = raw?.trim();
  if (!value) return { port: MANUAL_WORKBENCH_PORT, strictPort: true };
  if (!/^[0-9]+$/u.test(value)) throw new Error("OPENCRAFT_WORKBENCH_PORT must be an integer between 0 and 65535");
  const port = Number(value);
  if (!Number.isSafeInteger(port) || port > 65_535) {
    throw new Error("OPENCRAFT_WORKBENCH_PORT must be an integer between 0 and 65535");
  }
  return { port, strictPort: port !== 0 };
}
