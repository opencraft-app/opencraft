import { readPrivateJson } from "@opencraft/identity-core/node";

export interface ServerPresentation {
  maintenance?: boolean;
  logoUrl?: string;
}

type Presentations = ReadonlyMap<string, ServerPresentation>;

function validLogo(value: unknown): value is string {
  if (typeof value !== "string" || value.length > 2048) return false;
  try {
    const url = new URL(value);
    return url.protocol === "https:" && !url.username && !url.password;
  } catch {
    return false;
  }
}

function parsePresentations(input: unknown): Presentations {
  if (!input || typeof input !== "object" || Array.isArray(input)) throw new Error("Invalid server presentation");
  const entries = Object.entries(input);
  if (entries.length > 1000) throw new Error("Too many server presentations");
  return new Map(
    entries.map(([id, value]) => {
      if (
        !/^[A-Za-z0-9._-]{1,128}$/u.test(id) ||
        id === "." ||
        id === ".." ||
        !value ||
        typeof value !== "object" ||
        Array.isArray(value) ||
        Object.keys(value).some((key) => key !== "maintenance" && key !== "logoUrl") ||
        (value.maintenance !== undefined && typeof value.maintenance !== "boolean") ||
        (value.logoUrl !== undefined && !validLogo(value.logoUrl))
      )
        throw new Error("Invalid server presentation");
      return [id, value as ServerPresentation];
    }),
  );
}

/** Reload atomically replaced deployment data without restarting the relay. */
export async function openServerPresentation(path: string): Promise<() => Promise<Presentations>> {
  let current = parsePresentations(await readPrivateJson(path));
  let reading: Promise<Presentations> | undefined;
  return () =>
    (reading ??= readPrivateJson(path)
      .then(parsePresentations)
      .then(
        (latest) => (current = latest),
        () => current,
      )
      .finally(() => {
        reading = undefined;
      }));
}
