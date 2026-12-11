import { useQuery } from "@tanstack/react-query";
import { useIntl } from "@opencraft/i18n/react";
import { serverFetch, serverStorageKey } from "../runtime/server-context";

type MaintenanceNotice = {
  version: string;
  startedAtMs: number;
  expectedDurationMs: number;
};

async function fetchMaintenance(signal: AbortSignal): Promise<MaintenanceNotice | null> {
  const response = await serverFetch("/__opencraft_server_information", {
    credentials: "same-origin", cache: "no-store", signal,
  });
  if (response.status === 401 || response.status === 404) return null;
  if (!response.ok) throw new Error("Release maintenance status unavailable");
  const { maintenance } = await response.json();
  if (maintenance === null || maintenance === undefined) return null;
  const { version, startedAtMs, expectedDurationMs } = maintenance;
  if (typeof version !== "string" || !Number.isSafeInteger(startedAtMs) || startedAtMs <= 0
    || !Number.isSafeInteger(expectedDurationMs) || expectedDurationMs <= 0
    || startedAtMs + expectedDurationMs > 8.64e15)
    throw new Error("Invalid release maintenance status");
  return { version, startedAtMs, expectedDurationMs };
}

export function ReleaseMaintenanceNotice() {
  if (typeof document === "undefined" || !document.getElementById("opencraft-instance-id")) return null;
  return <ServerReleaseMaintenanceNotice />;
}

function ServerReleaseMaintenanceNotice() {
  const intl = useIntl();
  const { data } = useQuery({
    queryKey: [serverStorageKey("release-maintenance-status")],
    queryFn: ({ signal }) => fetchMaintenance(signal),
    refetchInterval: 5_000,
    retry: false,
  });
  if (!data) return null;
  return <div className="release-maintenance-notice" role="status">
    {intl.formatMessage({
      id: "releaseMaintenance.notice",
      defaultMessage: "Site maintenance ({version}) started at {start} and is expected to take {minutes, plural, one {# minute} other {# minutes}}. Messages marked as waiting have not reached the server and will send automatically when maintenance ends.",
    }, {
      version: data.version,
      start: intl.formatDate(data.startedAtMs, { dateStyle: "medium", timeStyle: "short" }),
      minutes: Math.ceil(data.expectedDurationMs / 60_000),
    })}
  </div>;
}
