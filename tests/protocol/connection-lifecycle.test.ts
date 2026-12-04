import assert from "node:assert/strict";
import test from "node:test";
import { ConnectionLifecycleOwner } from "../../packages/workbench-runtime/src/connection-lifecycle";
const tick = () => new Promise<void>(resolve => setImmediate(resolve));
function fixture(changed = () => {}) {
  let now = 0, seq = 0, invalidations = 0;
  const timers = new Map<number, { run(): void; delay: number }>();
  const runs: { resolve(binding: object): void; signal: AbortSignal }[] = [];
  const backoffs: number[] = [];
  const owner = new ConnectionLifecycleOwner<object>({
    clock: { now: () => now, setTimeout(run, delay) { const id = ++seq; timers.set(id, { run, delay }); return id; },
      clearTimeout(id) { timers.delete(id as number); } },
    delaysMs: [500, 1_000, 2_000, 5_000, 15_000, 30_000, 60_000],
    run: attempt => new Promise(resolve => runs.push({ resolve, signal: attempt.signal })),
    valid: () => true, invalidate: () => { invalidations++; }, changed,
    usable: () => {}, manual: () => false, backoff: (_, ms) => backoffs.push(ms),
  });
  const fire = async (delay: number) => {
    const entry = [...timers].find(([, t]) => t.delay === delay);
    assert.ok(entry, `missing ${delay}ms timer`);
    timers.delete(entry[0]); now += delay; entry[1].run(); await tick();
  };
  return { owner, timers, runs, backoffs, fire, get invalidations() { return invalidations; } };
}

test('planned gateway updates cap retry gaps for thirty seconds, then restore normal backoff', async () => {
  const f = fixture();
  const initial = f.owner.connect(); await tick(); f.runs[0]!.resolve({}); await initial;
  f.owner.lost(new Error('planned restart'), false, true);
  let elapsed = 0;
  while (elapsed < 30_000) {
    const delay = f.backoffs.at(-1)!;
    assert.ok(delay <= 2_000, 'the next attempt is at most two seconds away during the update window');
    await f.fire(delay); elapsed += delay;
    f.owner.lost(new Error('not ready yet'));
  }
  assert.ok(f.backoffs.at(-1)! > 2_000, 'a prolonged outage returns to normal backoff');
  f.owner.dispose();
});

test("repeated restart responses do not extend the fast-retry window of one outage", async () => {
  const f = fixture();
  const restart = new Error("gateway still restarting");
  try {
    const initial = f.owner.connect();
    await tick();
    f.runs[0]!.resolve({});
    await initial;

    f.owner.lost(restart, false, true);
    let elapsed = 0;
    while (elapsed < 30_000) {
      const delay = f.backoffs.at(-1)!;
      assert.ok(delay <= 2_000);
      await f.fire(delay);
      elapsed += delay;
      f.owner.lost(restart, false, true);
    }
    const normalDelay = f.backoffs.at(-1)!;
    assert.equal(normalDelay, 60_000);

    await f.fire(normalDelay);
    const recovered = f.owner.connect();
    f.runs.at(-1)!.resolve({});
    await recovered;
    f.owner.lost(restart, false, true);
    assert.equal(f.backoffs.at(-1), 2_000, "a later outage gets its own restart window");
  } finally {
    f.owner.dispose();
  }
});

test("a superseded failure cannot publish retry timing after a synchronous successor failure", async () => {
  let replaced = false;
  const f = fixture(() => {
    if (replaced || f.owner.snapshot.phase !== "backoff") return;
    replaced = true;
    void f.owner.reconnect().catch(() => undefined);
    f.owner.lost(new Error("successor failed"));
  });
  try {
    const initial = f.owner.connect();
    await tick();
    f.runs[0]!.resolve({});
    await initial;

    f.owner.lost(new Error("original connection failed"));
    assert.equal(f.owner.snapshot.error?.message, "successor failed");
    assert.deepEqual([...f.timers.values()].map(timer => timer.delay), [1_000]);
    assert.deepEqual(f.backoffs, [1_000], "reported timing must match the current retry");
  } finally {
    f.owner.dispose();
  }
});

for (const synchronous of [false, true]) {
  test(`a wake hint publishes the earlier retry deadline (${synchronous ? "during" : "after"} the backoff notification)`, async () => {
    const f = fixture(() => {
      if (synchronous && f.owner.snapshot.phase === "backoff" && f.owner.reconnectAttempt === 4) {
        assert.equal(f.owner.admitRecoveryHint(), false);
      }
    });
    try {
      const initial = f.owner.connect();
      await tick();
      f.runs[0]!.resolve({});
      await initial;
      assert.equal(f.owner.admitRecoveryHint(), true);

      for (const delay of [500, 1_000, 2_000]) {
        f.owner.lost(new Error("outage"));
        await f.fire(delay);
      }
      f.owner.lost(new Error("still unavailable"));
      const originalTimer = [...f.timers.values()][0]!;
      if (!synchronous) assert.equal(originalTimer.delay, 5_000);
      assert.equal(f.owner.admitRecoveryHint(), false);
      assert.equal(f.owner.admitRecoveryHint(), false, "repeated hints keep the same appointment");

      const expected = synchronous ? [500, 1_000, 2_000, 1_500] : [500, 1_000, 2_000, 5_000, 1_500];
      assert.deepEqual(f.backoffs, expected);
      assert.equal(f.owner.reconnectAttempt, 4, "rescheduling keeps the same failure count");
      if (!synchronous) {
        originalTimer.run();
        assert.equal(f.owner.snapshot.phase, "backoff");
      }
      assert.deepEqual([...f.timers.values()].map(timer => timer.delay), [1_500]);
      await f.fire(1_500);
      assert.equal(f.owner.snapshot.phase, "attempting");
    } finally {
      f.owner.dispose();
    }
  });
}

test("revoked cold initialization cannot commit ready or cancel its retry", async () => {
  const f = fixture();
  const first = f.owner.connect(); await tick();
  f.owner.lost(new Error("lost after initialize"));
  await assert.rejects(first, /lost after initialize/);
  f.runs[0]!.resolve({}); await tick();
  assert.equal(f.owner.snapshot.phase, "backoff");
  assert.deepEqual([...f.timers.values()].map(t => t.delay), [500]);
  await f.fire(500);
  const second = f.owner.connect(); f.runs[1]!.resolve({}); await second;
  assert.equal(f.owner.snapshot.phase, "usable");
  assert.equal(f.invalidations, 1);
  f.owner.dispose();
});

test("synchronous connecting observers join the registered operation before I/O", async () => {
  let reentrant: Promise<void> | undefined;
  const f = fixture(() => { if (f.owner.snapshot.phase === "attempting") reentrant = f.owner.connect(); });
  const first = f.owner.connect();
  assert.equal(reentrant, first); assert.equal(f.runs.length, 0);
  await tick(); assert.equal(f.runs.length, 1);
  f.runs[0]!.resolve({}); await first; f.owner.dispose();
});

test("manual recovery is sticky across later close events and foreground hints", async () => {
  const f = fixture(); const start = f.owner.connect(); await tick();
  f.owner.lost(new Error("authentication"), true); await assert.rejects(start);
  f.owner.lost(new Error("later close"));
  assert.equal(f.owner.snapshot.phase, "blocked");
  assert.equal(f.owner.admitRecoveryHint(), false); assert.equal(f.timers.size, 0);
  const explicit = f.owner.connect(true); await tick(); f.runs[1]!.resolve({}); await explicit;
  assert.equal(f.owner.snapshot.phase, "usable"); f.owner.dispose();
});

test("old stability callbacks cannot reset a successor outage's backoff", async () => {
  const f = fixture(); const start = f.owner.connect(); await tick(); f.runs[0]!.resolve({}); await start;
  const stale = [...f.timers.values()][0]!.run;
  f.owner.lost(new Error("first")); stale(); await f.fire(500);
  f.owner.lost(new Error("second")); stale();
  assert.deepEqual(f.backoffs, [500, 1000]);
  f.owner.dispose();
});

test("deadline settles callers and revokes hung I/O; dispose remains terminal", async () => {
  const f = fixture(); const start = f.owner.connect(); await tick();
  const rejected = assert.rejects(start, /timed out/);
  await f.fire(30_000); await rejected;
  assert.equal(f.runs[0]!.signal.aborted, true);
  f.owner.dispose(); f.runs[0]!.resolve({}); await tick();
  assert.equal(f.owner.snapshot.phase, "disposed"); assert.equal(f.timers.size, 0);
});

test("default reconnect backoff adds bounded jitter while explicit test schedules stay exact", async () => {
  const scheduled: number[] = [];
  const delays: number[] = [];
  let sequence = 0;
  const owner = new ConnectionLifecycleOwner<object>({
    clock: { setTimeout(run, delay) { scheduled.push(delay); return ++sequence; }, clearTimeout() {} },
    run: async () => { throw new Error("synthetic loss"); },
    valid: () => true, invalidate() {}, changed() {}, usable() {}, manual: () => false,
    backoff: (_, delay) => delays.push(delay),
    jitter: true, random: () => 0,
  });
  try {
    await assert.rejects(owner.connect(), /synthetic loss/);
    assert.deepEqual(scheduled.filter(delay => delay < 1_000), [400]);
    assert.deepEqual(delays, [400]);
  } finally { owner.dispose(); }
  const upper = new ConnectionLifecycleOwner<object>({
    clock: { setTimeout(run, delay) { scheduled.push(delay); return ++sequence; }, clearTimeout() {} },
    run: async () => { throw new Error("synthetic loss"); },
    valid: () => true, invalidate() {}, changed() {}, usable() {}, manual: () => false,
    backoff() {}, jitter: true, random: () => 1,
  });
  try {
    await assert.rejects(upper.connect(), /synthetic loss/);
    assert.equal(scheduled.filter(delay => delay < 1_000).at(-1), 600);
  } finally { upper.dispose(); }
});

test("shared cooldown has a bounded separate allowance, not a spent connection deadline",async t=>{
  t.mock.timers.enable({apis:["setTimeout","Date"],now:100000});
  let attempt!:import("../../packages/workbench-runtime/src/connection-lifecycle").ConnectionAttempt;
  let resolve!:(value:object)=>void;
  const owner=new ConnectionLifecycleOwner<object>({
    clock:{now:()=>Date.now(),setTimeout:(fn,ms)=>setTimeout(fn,ms),clearTimeout:id=>clearTimeout(id as ReturnType<typeof setTimeout>)},
    run:a=>{attempt=a;return new Promise(done=>{resolve=done;});},
    valid:()=>true,invalidate(){},changed(){},usable(){},backoff(){},manual:()=>false,
  });
  try{
    const pending=owner.connect();await tick();
    attempt.waitForRetry(60_000);attempt.waitForRetry(60_000);
    t.mock.timers.tick(60_000);
    assert.equal(owner.snapshot.phase,"attempting");
    attempt.progress("bridge",25_000);
    t.mock.timers.tick(20_000);
    resolve({});await pending;
    assert.equal(owner.snapshot.phase,"usable");
  }finally{owner.dispose();}
});

test("repeated cooldown reports cannot extend the total budget indefinitely",async t=>{
  t.mock.timers.enable({apis:["setTimeout","Date"],now:100000});
  let attempt!:import("../../packages/workbench-runtime/src/connection-lifecycle").ConnectionAttempt;
  const owner=new ConnectionLifecycleOwner<object>({
    clock:{now:()=>Date.now(),setTimeout:(fn,ms)=>setTimeout(fn,ms),clearTimeout:id=>clearTimeout(id as ReturnType<typeof setTimeout>)},
    run:a=>{attempt=a;return new Promise(()=>{});},
    valid:()=>true,invalidate(){},changed(){},usable(){},backoff(){},manual:()=>false,
  });
  try{
    const pending=owner.connect();const rejected=assert.rejects(pending,/timed out/);await tick();
    attempt.waitForRetry(600_000);
    t.mock.timers.tick(100_000);attempt.waitForRetry(600_000);
    t.mock.timers.tick(5_000);await rejected;
    assert.equal(attempt.signal.aborted,true);
  }finally{owner.dispose();}
});

test("explicit reconnect preempts a hung attempt while connect(true) continues coalescing", async t => {
  t.mock.timers.enable({ apis: ["setTimeout", "Date"], now: 100_000 });
  const attempts: import("../../packages/workbench-runtime/src/connection-lifecycle").ConnectionAttempt[] = [];
  let resolveSecond!: (value: object) => void;
  let invalidations = 0;
  const owner = new ConnectionLifecycleOwner<object>({
    clock: {
      now: () => Date.now(),
      setTimeout: (fn, ms) => setTimeout(fn, ms),
      clearTimeout: id => clearTimeout(id as ReturnType<typeof setTimeout>),
    },
    run: a => {
      attempts.push(a);
      if (attempts.length === 1) return new Promise(() => {});
      return new Promise(done => { resolveSecond = done; });
    },
    valid: () => true,
    invalidate() { invalidations += 1; },
    changed() {},
    usable() {},
    backoff() {},
    manual: () => false,
  });
  try {
    const first = owner.connect();
    const firstRejected = assert.rejects(first, /superseded/);
    await tick();
    assert.equal(attempts.length, 1);
    assert.equal(owner.connect(true), first, "scheduled/hint connect(true) coalesces onto active attempt");

    const second = owner.reconnect();
    assert.notEqual(second, first);
    await firstRejected;
    assert.equal(attempts[0]!.signal.aborted, true);
    assert.equal(invalidations, 1);
    assert.equal(owner.reconnectAttempt, 0, "manual preemption does not penalize failure backoff");
    await tick();
    assert.equal(attempts.length, 2);
    resolveSecond({});
    await second;
    assert.equal(owner.snapshot.phase, "usable");
  } finally {
    owner.dispose();
  }
});
