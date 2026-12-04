const turnCheckIntervalMs = 2_000;
const clock = { now: () => Date.now(), setTimeout, clearTimeout };
const terminal = new Set(["completed", "interrupted", "failed"]);

export class BrowserTabRetention {
  #timer;
  #closed = false;
  #tracked = new Set();
  #admissions = new Map();

  constructor(service, { postTurnGraceMs = 90_000, retentionClock = clock } = {}) {
    if (!Number.isSafeInteger(postTurnGraceMs) || postTurnGraceMs < 0)
      throw new Error("Browser post-turn grace must be a nonnegative integer");
    this.service = service;
    this.graceMs = postTurnGraceMs;
    this.clock = retentionClock;
  }

  now() {
    return this.clock.now();
  }

  /** An authorized invocation waiting for the lifecycle slot counts as work. */
  queue(key) {
    this.#admissions.set(key, (this.#admissions.get(key) ?? 0) + 1);
    return () => {
      const count = this.#admissions.get(key) - 1;
      if (count === 0) this.#admissions.delete(key);
      else this.#admissions.set(key, count);
    };
  }

  use(page, binding) {
    const now = this.now();
    page.lastAgentUseAt = now;
    if (process.platform !== "linux" || !binding.observeTurn) return;
    const { ownerId, hostId, threadId, turnId, observeTurn } = binding;
    const key = JSON.stringify([ownerId, hostId, threadId, turnId]);
    if (page.agentTurn?.key !== key) page.agentTurn = { key, turnId, observeTurn };
    this.track(page);
  }

  track(page) {
    if (this.#closed || process.platform !== "linux") return;
    this.#tracked.add(page);
    this.#schedule();
  }

  #schedule() {
    if (this.#timer || !this.#tracked.size || this.#closed) return;
    this.#timer = this.clock.setTimeout(async () => {
      try {
        await this.#sweep();
      } finally {
        this.#timer = undefined;
        this.#schedule();
      }
    }, turnCheckIntervalMs);
    this.#timer?.unref?.();
  }

  async #sweep() {
    const turns = new Map();
    for (const page of this.#tracked) {
      if (this.service.pages.get(page.key) !== page || !page.live) {
        this.#tracked.delete(page);
        continue;
      }
      const turn = page.agentTurn;
      if (!turn || turn.endedAt !== undefined) continue;
      const group = turns.get(turn.key) ?? [];
      group.push(turn);
      turns.set(turn.key, group);
    }
    await Promise.all(
      [...turns.values()].map(async ([turn, ...peers]) => {
        try {
          const current = await turn.observeTurn();
          if (current?.id === turn.turnId && !terminal.has(current.status)) return;
          const endedAt = this.now();
          for (const observed of [turn, ...peers]) observed.endedAt = endedAt;
        } catch {
          // An unavailable Host does not establish turn completion.
        }
      }),
    );
    await Promise.allSettled(this.candidates().idle.map((candidate) => this.suspend(candidate)));
  }

  #priority(page, now) {
    const record = this.service.store?.accounts.page(page.key);
    const runtime = record?.runtime;
    if (
      this.#closed ||
      !page.live ||
      page.closing ||
      runtime?.kind !== "live" ||
      runtime.suspended ||
      page.controller ||
      page.controlQueue ||
      page.operations?.size ||
      this.#admissions.has(page.key)
    )
      return null;
    const confirmation = page.confirmation;
    const waiting =
      confirmation?.status === "waiting" &&
      confirmation.document === page.document &&
      confirmation.tabId === record.link?.tabId;
    if (waiting && now < confirmation.expiresAt) return "waitingConfirmation";
    const endedAt = page.agentTurn?.endedAt;
    if (endedAt !== undefined && now >= endedAt + this.graceMs) return "idle";
    // An expired structured pause no longer pins a document, even when its
    // originating turn is still waiting for the user's answer.
    return waiting ? "idle" : null;
  }

  candidates(ownerId) {
    const groups = { idle: [], waitingConfirmation: [] };
    const now = this.now();
    for (const page of this.#tracked) {
      if (ownerId !== undefined && page.ownerId !== ownerId) continue;
      const priority = this.#priority(page, now);
      if (priority)
        groups[priority].push({
          key: page.key,
          ownerId: page.ownerId,
          priority,
          lastAgentUseAt: page.lastAgentUseAt,
        });
    }
    for (const group of Object.values(groups))
      group.sort((a, b) => a.lastAgentUseAt - b.lastAgentUseAt || a.key.localeCompare(b.key));
    return groups;
  }

  /** Revalidate the LRU selection while it waits for the lifecycle slot. */
  async suspend(candidate) {
    if (candidate.priority !== "idle" && candidate.priority !== "waitingConfirmation") return false;
    const page = this.service.pages.get(candidate.key);
    if (!page || page.ownerId !== candidate.ownerId) return false;
    return this.service.suspendPage(page, {
      eligible: () =>
        this.#tracked.has(page) &&
        page.lastAgentUseAt === candidate.lastAgentUseAt &&
        this.#priority(page, this.now()) === candidate.priority,
    });
  }

  close() {
    this.#closed = true;
    this.clock.clearTimeout(this.#timer);
    this.#tracked.clear();
  }
}
