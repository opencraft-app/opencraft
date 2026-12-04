import { spawn } from "node:child_process";
import { once } from "node:events";
import { createServer } from "node:net";

// These listeners are rebound by release processes during upgrades and restarts.
// Keeping their ports below Linux's default ephemeral range prevents another
// process's outbound connection from acquiring the released port.
export async function reserveHeadlessSmokePort() {
  for (let attempt = 0; attempt < 50; attempt++) {
    const port = 20_000 + Math.floor(Math.random() * 12_000);
    const listener = createServer();
    const ready = once(listener, "listening");
    listener.listen(port, "127.0.0.1");
    try {
      await ready;
      return { port, release: () => new Promise((resolve) => listener.close(resolve)) };
    } catch (error) {
      if (error.code !== "EADDRINUSE") throw error;
    }
  }
  throw new Error("No free Headless smoke port below the ephemeral range");
}

// Only the Linux smoke harness owns this new process group. Never pass an
// existing application or service process into this lifecycle.
export function startHeadlessSmokeProcess(file, args, options) {
  if (process.platform !== "linux") throw new Error("Headless smoke process groups require Linux");
  const child = spawn(file, args, { ...options, detached: true });
  const closed = new Promise(resolve => child.once("close", resolve));
  let closing;
  const signal = name => {
    if (!child.pid) return;
    try { process.kill(-child.pid, name); }
    catch (error) { if (error.code !== "ESRCH") throw error; }
  };
  return {
    child,
    close() {
      return closing ??= (async () => {
        let timeout;
        try {
          signal("SIGTERM");
          await Promise.race([
            closed,
            new Promise((resolve, reject) => {
              timeout = setTimeout(() => {
                try { signal("SIGKILL"); closed.then(resolve, reject); }
                catch (error) { reject(error); }
              }, 5_000);
            }),
          ]);
        } finally {
          clearTimeout(timeout);
          // A closed leader can leave descendants with ignored stdio behind.
          signal("SIGKILL");
        }
      })();
    },
  };
}
