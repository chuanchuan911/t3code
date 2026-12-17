import { enabledEnvironmentIds } from "@t3tools/client-runtime/state/connections";
import type { EnvironmentId } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import { AsyncResult, Atom } from "effect/reactivity";
import * as Notifications from "expo-notifications";
import { getMessages, msg, type M } from "gt-react-native";
import { Platform } from "react-native";

import { environmentCatalog } from "../../connection/catalog";
import { runtime } from "../../lib/runtime";
import { appAtomRegistry } from "../../state/atom-registry";
import { mobilePreferencesAtom } from "../../state/preferences";
import { environmentPresentations } from "../../state/presentation";
import { environmentServerConfigsAtom } from "../../state/server";
import { environmentShell } from "../../state/shell";
import { environmentThreadShells } from "../../state/threads";
import {
  clearAndroidLocalAgentActivity,
  postAndroidLocalAgentAlert,
  supportsAndroidAgentNotifications,
  updateAndroidLocalAgentActivity,
} from "./androidNotifications";
import {
  LocalAgentNotificationTracker,
  type LocalAgentAlertEvent,
  type LocalAgentAlertKind,
} from "./localAgentNotificationTracker";
import { requestAgentNotificationPermission } from "./notificationPermissions";
import {
  agentAwarenessNotificationsReady,
  subscribeAgentAwarenessRegistrationStatus,
} from "./remoteRegistration";

const ALERT_CHANNEL_ID = "agent-alerts";

const localNotificationInputsAtom = Atom.make((get) => {
  const catalog = get(environmentCatalog.catalogValueAtom);
  const threads = get(environmentThreadShells.liveNavigationThreadShellsAtom);
  const preferencesResult = get(mobilePreferencesAtom);
  const serverConfigs = get(environmentServerConfigsAtom);
  const liveEnvironmentIds = new Set<EnvironmentId>();
  const reconnectingEnvironmentIds = new Set<EnvironmentId>();
  const projectTitles = new Map<string, string>();

  for (const environmentId of enabledEnvironmentIds(catalog)) {
    const shellState = get(environmentShell.stateValueAtom(environmentId));
    if (shellState.status === "live") {
      liveEnvironmentIds.add(environmentId);
    }
    const phase = get(environmentPresentations.connectionPhaseAtom(environmentId));
    if (phase === "reconnecting" || phase === "connecting") {
      reconnectingEnvironmentIds.add(environmentId);
    }
    if (Option.isSome(shellState.snapshot)) {
      for (const project of shellState.snapshot.value.projects) {
        projectTitles.set(`${String(environmentId)}:${String(project.id)}`, project.title);
      }
    }
  }

  return {
    threads,
    preferences: AsyncResult.isSuccess(preferencesResult) ? preferencesResult.value : undefined,
    serverConfigs,
    liveEnvironmentIds,
    reconnectingEnvironmentIds,
    projectTitles,
  };
}).pipe(Atom.withLabel("mobile-local-agent-notifications-inputs"));

function statusLabelForAlertKind(kind: LocalAgentAlertKind, m: M): string {
  switch (kind) {
    case "completed":
      return m(msg("Task finished"));
    case "failed":
      return m(msg("Task failed"));
    case "waiting_for_approval":
      return m(msg("Approval needed"));
    case "waiting_for_input":
      return m(msg("Waiting for your reply"));
  }
}

async function ensureAlertChannel(): Promise<void> {
  if (Platform.OS !== "android") return;
  const m = await getMessages();
  await Notifications.setNotificationChannelAsync(ALERT_CHANNEL_ID, {
    name: m(msg("Agent alerts")),
    importance: Notifications.AndroidImportance.HIGH,
  }).catch(() => {});
}

async function deliverLocalAlert(alert: LocalAgentAlertEvent): Promise<void> {
  const m = await getMessages();
  const statusLabel = statusLabelForAlertKind(alert.kind, m);
  const title = alert.threadTitle.trim() || statusLabel;
  const body = alert.projectTitle.trim()
    ? `${alert.projectTitle.trim()} · ${statusLabel}`
    : statusLabel;

  if (Platform.OS === "android" && supportsAndroidAgentNotifications()) {
    postAndroidLocalAgentAlert({
      alertId: alert.alertId,
      title,
      body,
      path: alert.deepLink,
      group: alert.threadKey,
      suppressWhenOnScreen: true,
    });
    return;
  }

  const permissions = await Notifications.getPermissionsAsync().catch(() => null);
  if (!permissions?.granted) return;

  await ensureAlertChannel();
  await Notifications.scheduleNotificationAsync({
    identifier: alert.alertId,
    content: {
      title,
      body,
      sound: true,
      data: {
        deepLink: alert.deepLink,
        environmentId: String(alert.environmentId),
        threadId: String(alert.threadId),
      },
      ...(Platform.OS === "android" ? { channelId: ALERT_CHANNEL_ID } : {}),
    },
    trigger: null,
  }).catch((error: unknown) => {
    if (__DEV__) {
      console.warn("[local-notifications] failed to schedule notification", error);
    }
  });
}

export async function sendLocalTestNotification(): Promise<
  | { readonly ok: true }
  | { readonly ok: false; readonly reason: "denied" | "blocked" | "unsupported" }
> {
  if (Platform.OS !== "ios" && Platform.OS !== "android") {
    return { ok: false, reason: "unsupported" };
  }
  const permission = await runtime
    .runPromise(requestAgentNotificationPermission.pipe(Effect.orElseSucceed(() => null)))
    .catch(() => null);
  if (!permission || permission.type !== "granted") {
    return {
      ok: false,
      reason: permission?.type === "unsupported" ? "unsupported" : "denied",
    };
  }
  const m = await getMessages();
  const title = m(msg("Task notifications ready"));
  const body = m(
    msg("You will be notified here when a task finishes, fails, or needs your reply."),
  );

  if (Platform.OS === "android" && supportsAndroidAgentNotifications()) {
    const posted = postAndroidLocalAgentAlert({
      alertId: `local-test:${Date.now()}`,
      title,
      body,
      path: "/",
      group: "t3-local-test",
      suppressWhenOnScreen: false,
    });
    return posted ? { ok: true } : { ok: false, reason: "blocked" };
  }

  await ensureAlertChannel();
  await Notifications.scheduleNotificationAsync({
    content: {
      title,
      body,
      sound: true,
      data: { deepLink: "/" },
      ...(Platform.OS === "android" ? { channelId: ALERT_CHANNEL_ID } : {}),
    },
    trigger: null,
  });
  return { ok: true };
}

/**
 * App-lifetime observer: watches thread shells across ALL connected environments
 * (LAN, Tailscale, direct URLs, and T3 Connect) and posts native local alerts
 * whenever a task completes, fails, or needs approval/input.
 */
export function installLocalAgentNotifications(): () => void {
  if (Platform.OS !== "ios" && Platform.OS !== "android") {
    return () => {};
  }

  const tracker = new LocalAgentNotificationTracker();
  let disposed = false;
  let lastActivitySignature = "";
  let permissionPrompted = false;

  const maybePromptPermissionOnce = (): void => {
    if (permissionPrompted || disposed) return;
    permissionPrompted = true;
    void (async () => {
      const existing = await Notifications.getPermissionsAsync().catch(() => null);
      if (!existing || existing.granted || !existing.canAskAgain) return;
      if (existing.status !== Notifications.PermissionStatus.UNDETERMINED) return;
      if (disposed) return;
      await runtime
        .runPromise(requestAgentNotificationPermission.pipe(Effect.orElseSucceed(() => null)))
        .catch(() => {});
    })();
  };

  const evaluate = (): void => {
    if (disposed) return;
    const inputs = appAtomRegistry.get(localNotificationInputsAtom);
    const enabled = inputs.preferences?.localNotificationsEnabled !== false;
    const onlyWhenNeeded = inputs.preferences?.notificationsOnlyWhenNeeded === true;
    const ongoingEnabled = inputs.preferences?.liveActivitiesEnabled !== false;

    const remoteHandledEnvironmentIds = new Set<EnvironmentId>();
    if (agentAwarenessNotificationsReady()) {
      for (const [environmentId, config] of inputs.serverConfigs) {
        if (config.environment.capabilities.agentActivityPublishing === true) {
          remoteHandledEnvironmentIds.add(environmentId);
        }
      }
    }

    const result = tracker.evaluate({
      nowMs: Date.now(),
      threads: inputs.threads,
      projectTitleForThread: (thread) =>
        inputs.projectTitles.get(`${String(thread.environmentId)}:${String(thread.projectId)}`) ??
        "",
      liveEnvironmentIds: inputs.liveEnvironmentIds,
      reconnectingEnvironmentIds: inputs.reconnectingEnvironmentIds,
      remoteHandledEnvironmentIds,
      enabled,
      onlyWhenNeeded,
      ongoingEnabled,
    });

    if (enabled && (result.hasActiveWork || inputs.liveEnvironmentIds.size > 0)) {
      maybePromptPermissionOnce();
    }

    if (Platform.OS === "android" && supportsAndroidAgentNotifications()) {
      const nextSignature = result.activity.active ? JSON.stringify(result.activity.payload) : "";
      if (nextSignature !== lastActivitySignature) {
        lastActivitySignature = nextSignature;
        if (result.activity.active) {
          updateAndroidLocalAgentActivity({
            data: result.activity.payload,
            active: true,
            useForegroundService: true,
          });
        } else {
          clearAndroidLocalAgentActivity();
        }
      }
    }

    for (const alert of result.alerts) {
      void deliverLocalAlert(alert);
    }
  };

  const unsubscribeInputs = appAtomRegistry.subscribe(localNotificationInputsAtom, evaluate, {
    immediate: true,
  });
  const unsubscribeRemote = subscribeAgentAwarenessRegistrationStatus(evaluate);

  return () => {
    disposed = true;
    unsubscribeInputs();
    unsubscribeRemote();
    if (Platform.OS === "android" && supportsAndroidAgentNotifications()) {
      clearAndroidLocalAgentActivity();
    }
    tracker.reset();
  };
}
