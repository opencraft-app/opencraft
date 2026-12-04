import type { SqlDatabase } from "@opencraft/sql";
import type { Automation, AutomationRun } from "./automation.js";

/** Offline storage port. The caller holds the installation writer lease. */
export function writeImportedAutomations(
  database: SqlDatabase,
  tasks: readonly Automation[],
  runs: readonly AutomationRun[],
): void {
  database.transaction(() => {
    const plan =
      database.prepare(`INSERT INTO project_automations(id,grant_id,project_id,actor_id,revision,enabled,value)
      VALUES(?,'','','',?,0,?) ON CONFLICT(id) DO NOTHING`);
    const occurrence =
      database.prepare(`INSERT INTO automation_runs(key,automation_id,revision,occurrence_id,state,at,value)
      VALUES(?,?,?,?,?,?,?) ON CONFLICT(key) DO NOTHING`);
    // Rerunning the cutover never restores an old task over a task that a Human
    // has already authorized, edited, run, reviewed or deleted.
    for (const task of tasks) plan.run(task.id, task.revision, JSON.stringify(task));
    for (const run of runs)
      occurrence.run(run.key, run.automationId, run.revision, run.occurrenceId, run.state, run.at, JSON.stringify(run));
  });
}
