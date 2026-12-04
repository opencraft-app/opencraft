import cgroup from "./cgroup-memory.cjs";

export function pressureOptions(env = process.env) {
  const number = (name, fallback, valid) => cgroup.pressureNumber(env, name, fallback, valid);
  const positive = (value) => Number.isSafeInteger(value) && value > 0;
  const ratio = (value) => value > 0 && value < 1;
  const percent = (value) => Number.isFinite(value) && value >= 0 && value <= 100;
  const options = {
    sampleIntervalMs: cgroup.pressureSampleInterval(env),
    enterRatio: number("ENTER_RATIO", 0.15, ratio),
    exitRatio: number("EXIT_RATIO", 0.2, ratio),
    sustainedMs: number("SUSTAINED_MS", 1000, positive),
    rearmSustainedMs: number("REARM_MS", 1000, positive),
    maxSampleGapMs: number("MAX_GAP_MS", 750, positive),
    measurementSamples: number("MEASUREMENT_SAMPLES", 3, (value) => positive(value) && value <= 21 && value % 2 === 1),
    minNetImprovementBytes: number("MIN_RELIEF_BYTES", 128 * 1024 ** 2, positive),
    psiSomeAvg10: number("PSI_SOME_AVG10", 2, percent),
    psiFullAvg10: number("PSI_FULL_AVG10", 0.5, percent),
  };
  if (options.enterRatio >= options.exitRatio || options.sampleIntervalMs >= options.maxSampleGapMs)
    throw new Error("Inconsistent browser pressure thresholds or sample interval");
  return options;
}

const bytes = (value) => Number.isSafeInteger(value) && value >= 0;
function parsePressureSample(value) {
  if (
    !value ||
    !bytes(value.memoryMax) ||
    value.memoryMax === 0 ||
    !bytes(value.memoryCurrent) ||
    !bytes(value.headroom) ||
    value.headroom > value.memoryMax ||
    !Number.isFinite(value.sampledAt) ||
    value.sampledAt < 0
  )
    return null;
  // Accept a fixed numeric summary from an attached private Native Owner.
  const { memoryMax, memoryCurrent, headroom, sampledAt } = value;
  const diagnostics = {};
  for (const key of [
    "pgscan",
    "pgsteal",
    "workingset_refault_anon",
    "workingset_refault_file",
    "max",
    "oom",
    "oom_kill",
    "someTotal",
    "fullTotal",
  ]) {
    if (bytes(value.diagnostics?.[key])) diagnostics[key] = value.diagnostics[key];
  }
  for (const key of ["someAvg10", "fullAvg10"]) {
    const percent = value.diagnostics?.[key];
    if (Number.isFinite(percent) && percent >= 0 && percent <= 100) diagnostics[key] = percent;
  }
  return { memoryMax, memoryCurrent, headroom, sampledAt, diagnostics };
}

/** One instance per attached native source. Only finite, contiguous working
 * set headroom drives decisions. Recheck the live signal at the commit guard. */
export class MemoryPressureReclaimer {
  constructor({ reclaim, options, now = () => performance.now(), report = () => {} }) {
    this.reclaim = reclaim;
    this.options = options;
    this.now = now;
    this.report = report;
    this.phase = "armed";
  }

  close() {
    this.phase = "closed";
  }

  observe(value) {
    if (this.phase === "closed") return;
    const parsed = parsePressureSample(value),
      previous = this.latest;
    const sample = parsed && { ...parsed, receivedAt: this.now() };
    if (sample && previous && sample.sampledAt <= previous.sampledAt) return;
    const {
      maxSampleGapMs,
      enterRatio,
      exitRatio,
      sustainedMs,
      rearmSustainedMs,
      minNetImprovementBytes,
      measurementSamples,
    } = this.options;
    const contiguous =
      sample &&
      previous &&
      sample.memoryMax === previous.memoryMax &&
      sample.sampledAt - previous.sampledAt <= maxSampleGapMs &&
      sample.receivedAt - previous.receivedAt <= maxSampleGapMs;
    if (!contiguous) {
      this.since = undefined;
      if (this.phase === "releasing") this.invalidated = true;
      if (this.phase === "measuring") this.finishRound("measurement-unavailable", this.before, sample);
    }
    this.latest = sample;
    if (!sample) return;
    const low = sample.headroom <= sample.memoryMax * enterRatio;
    if (this.phase === "releasing") {
      if (!low) this.relievedDuringRelease = true;
      return;
    }
    const high = sample.headroom >= sample.memoryMax * exitRatio;
    if (this.phase === "measuring") {
      this.after.push(sample);
      if (this.after.length < measurementSamples) return;
      const median = this.after.toSorted((a, b) => a.headroom - b.headroom)[Math.floor(measurementSamples / 2)];
      const before = this.before;
      this.after = this.before = undefined;
      if (median.headroom >= median.memoryMax * exitRatio) {
        this.phase = "armed";
        this.report("relieved", before, median);
      } else if (median.headroom - before.headroom < minNetImprovementBytes) {
        this.finishRound("insufficient-relief", before, median);
      } else {
        this.phase = "armed";
        this.report("useful-relief", before, median);
        if (low && median.headroom <= median.memoryMax * enterRatio) return this.release();
      }
      this.since = low && this.phase === "armed" ? sample : undefined;
      return;
    }
    const rearm = this.phase === "paused";
    if (!(rearm ? high : low)) {
      this.since = undefined;
      return;
    }
    this.since ??= sample;
    const elapsed = Math.min(sample.sampledAt - this.since.sampledAt, sample.receivedAt - this.since.receivedAt);
    if (elapsed < (rearm ? rearmSustainedMs : sustainedMs)) return;
    if (rearm) {
      this.phase = "armed";
      this.since = undefined;
    } else return this.release();
  }

  finishRound(reason, before, after) {
    // A missing close ACK or sample invalidates this round's measurement.
    // Only a measured lack of relief requires recovery to the exit threshold.
    this.phase = reason === "insufficient-relief" ? "paused" : "armed";
    this.since = this.before = this.after = undefined;
    this.report(reason, before, after);
  }

  async release() {
    const { memoryMax } = this.latest;
    const { enterRatio, maxSampleGapMs } = this.options;
    this.phase = "releasing";
    this.invalidated = this.relievedDuringRelease = false;
    let before;
    const current = () => {
      const sample = this.latest;
      if (
        this.phase !== "releasing" ||
        this.invalidated ||
        this.relievedDuringRelease ||
        !sample ||
        sample.memoryMax !== memoryMax ||
        this.now() - sample.receivedAt > maxSampleGapMs ||
        sample.headroom > memoryMax * enterRatio
      )
        return false;
      before = sample;
      return true;
    };
    try {
      const result = await this.reclaim(current);
      if (this.phase === "closed") return;
      if (result === "released" && before && !this.invalidated) {
        this.phase = "measuring";
        this.before = before;
        this.after = [];
      } else if (result === "unconfirmed" || result === "released") {
        this.finishRound(result === "released" ? "measurement-unavailable" : result, before ?? this.latest);
      } else {
        this.phase = "armed";
        this.since = undefined;
      }
    } catch {
      if (this.phase !== "closed") this.finishRound("unconfirmed", before ?? this.latest);
    }
  }
}
