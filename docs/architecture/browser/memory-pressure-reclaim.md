# Linux browser memory pressure reclaim

On Linux, the Browser Owner's Electron process samples the cgroup where its
pages run. It sends the Browser service a fixed size summary over its private
connection. The service estimates available memory from the cgroup's working
set:

```text
cleanFile = max(0, inactive_file + active_file - file_dirty - file_writeback)
headroom = clamp(memory.max - memory.current + cleanFile + slab_reclaimable, 0, memory.max)
```

A full raw usage counter can reflect ordinary file cache. PSI, page scan and
steal counts, refaults and `memory.events` help diagnose conditions but cannot
trigger reclaim. In the controlled experiment, clean file cache crossed some
of these diagnostic thresholds without consuming the working set reserve.
Deployments with an unlimited or unreadable cgroup, or an older Browser Owner
that supplies no samples, still enforce the separate page count limits.
This signal cannot promise protection against a burst that runs out of memory
before the sustained window, an ancestor limit, or host OOM.

The service looks for sustained low headroom and selects one page on the Owner
that reported the pressure. It orders ordinary idle pages by least recent Agent
use, then pages waiting for confirmation in the same order. Automatic
expiration still honors the normal idle grace period; reclaim may shorten that
grace after a turn ends. Admitted or queued operations, an active turn and
explicit manual control keep their pages. The service rechecks eligibility
while holding the page lifecycle slot before committing suspension.

After confirmed native absence the service measures headroom again. It stops
when the median reaches the exit threshold, the gain is too small, no candidate
remains, or it cannot confirm native absence. A round stopped for insufficient
relief does not resume until headroom stays above the exit threshold for the
rearm window. A missing sample or unconfirmed close instead requires a fresh
window of sustained low headroom. A personal page count limit searches only
within the account; the shared limit can search across accounts. An unconfirmed close retains its
reservation, and a failed reclaim leaves the original capacity error in place.

| Setting                                          |                                Default |
| ------------------------------------------------ | -------------------------------------: |
| `OPENCRAFT_BROWSER_PRESSURE_SAMPLE_MS`           |                                 500 ms |
| `OPENCRAFT_BROWSER_PRESSURE_ENTER_RATIO`         |                                   0.15 |
| `OPENCRAFT_BROWSER_PRESSURE_EXIT_RATIO`          |                                   0.20 |
| `OPENCRAFT_BROWSER_PRESSURE_SUSTAINED_MS`        |                                1000 ms |
| `OPENCRAFT_BROWSER_PRESSURE_REARM_MS`            |                                1000 ms |
| `OPENCRAFT_BROWSER_PRESSURE_MAX_GAP_MS`          |                                 750 ms |
| `OPENCRAFT_BROWSER_PRESSURE_MEASUREMENT_SAMPLES` | 3 (one second across the three points) |
| `OPENCRAFT_BROWSER_PRESSURE_MIN_RELIEF_BYTES`    |                    134217728 (128 MiB) |

Set the sampling interval where the Browser Owner runs, and the strategy
settings on the service. If the Owner is started by a separate execution
environment, coordinate the interval with the service's maximum gap. Reclaim
always closes at most one page before measuring again.

Run the manual integration with Docker and the repository's pinned Node version.
Pass an OpenCraft Linux image that has Node and the Electron system libraries.
The script packages the current checkout's Browser Owner and Worker, runs the
Browser service against that Owner in two isolated 3 GiB containers, and prints
JSON lines with current memory, headroom, resident and reserved page counts,
and OOM kill counts. It removes the test containers on exit.

```bash
node scripts/smoke/browser/pressure-reclaim-788.mjs <linux-opencraft-image>
```

The heavy workload gradually increases allocations in two active pages while
one heavy page is idle. It checks that reclaim closes the idle page and
confirms the smaller native inventory before any OOM kill. The file cache
control fills the cgroup with a regular file while keeping an eligible page
resident and checks that high raw memory use does not reclaim it.
