import type { TrustedExtensionDefinition } from "@opencraft/extension-runtime";
import { createDeferredView } from "@opencraft/extension-react";
import { automationMessages } from "../components/automation-management-messages";

const legacyTitle = { id: "schedules.catalog.title", defaultMessage: "Scheduled tasks" };
const titleMessage = import.meta.env.VITE_INCLUDE_SCHEDULES_PRESENTATION !== "false" ? legacyTitle : automationMessages.title;
const title = titleMessage.defaultMessage;

export const conversationSchedulesExtension: TrustedExtensionDefinition = {
  manifest: { manifestVersion: 1, id: "opencraft.schedules", name: title, version: "0.1.0", apiVersion: 1,
    trust: "trusted", platforms: ["web", "electron"], activationEvents: ["onStartupFinished"] },
  activate(api) {
    const id = "opencraft.schedules";
    api.views.register({ id: `${id}.view`, title, viewType: id, platforms: ["web", "electron"] });
    api.settings.registerPage({ id, title, titleMessage,
      shortTitleMessage: titleMessage, viewId: `${id}.view`, icon: "calendar", order: 304,
      layout: "document", platforms: ["web", "electron"], management: { familyId: id, scope: "host", entryPoint: "workbench" } });
    if (import.meta.env.VITE_INCLUDE_SCHEDULES_PRESENTATION !== "false") {
      api.navigation.register({ id: "opencraft.schedules.app", title, titleMessage,
        surface: "applications", target: { kind: "settings", pageId: id }, icon: "calendar", order: 100,
        platforms: ["web", "electron"] });
    }
    api.internal.register("platformViewRenderer", { viewType: id, Component: createDeferredView(async () => (await import("../components/scheduled-tasks-page")).ScheduledTasksPage) });
  },
};
