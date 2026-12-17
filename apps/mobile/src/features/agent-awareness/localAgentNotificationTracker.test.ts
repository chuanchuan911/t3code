import { describe, expect, it } from "vite-plus/test";
import * as DateTime from "effect/DateTime";
import {
  EnvironmentId,
  ProjectId,
  ProviderInstanceId,
  RunId,
  ThreadId,
  type OrchestrationV2RunStatus,
  type OrchestrationV2ThreadShell,
} from "@t3tools/contracts";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";

import { LocalAgentNotificationTracker } from "./localAgentNotificationTracker";

const ENV_LOCAL = EnvironmentId.make("env-local");
const ENV_TAILSCALE = EnvironmentId.make("env-tailscale");
const ENV_CLOUD = EnvironmentId.make("env-cloud");
const PROJECT_ID = ProjectId.make("proj-1");
const PROVIDER_ID = ProviderInstanceId.make("provider-1");

function makeThread(options: {
  readonly id: string;
  readonly environmentId?: EnvironmentId;
  readonly title?: string;
  readonly status: OrchestrationV2RunStatus | "idle";
  readonly runId?: string;
  readonly updatedAtIso?: string;
  readonly completedAtIso?: string | null;
  readonly pendingRuntimeRequest?: OrchestrationV2ThreadShell["pendingRuntimeRequest"];
  readonly settledOverride?: "settled" | "active" | null;
  readonly archivedAt?: string | null;
  readonly remoteWorking?: boolean;
}): EnvironmentThreadShell {
  const environmentId = options.environmentId ?? ENV_LOCAL;
  const threadId = ThreadId.make(options.id);
  const updatedAtIso = options.updatedAtIso ?? "2026-12-17T10:00:00.000Z";
  const updatedAtUtc = DateTime.makeUnsafe(updatedAtIso);
  const runStatus: OrchestrationV2RunStatus =
    options.status === "idle" ? "completed" : options.status;

  const source = {
    id: threadId,
    projectId: PROJECT_ID,
    title: options.title ?? `Thread ${options.id}`,
    status: options.status,
    activityRunStatus: options.status === "idle" ? null : runStatus,
    modelSelection: {
      instanceId: PROVIDER_ID,
      provider: "codex",
      model: "gpt-5",
    },
    runtimeMode: "full-access",
    interactionMode: "default",
    lineage: {
      relationshipToParent: "root",
    },
    delegatedFrom: null,
    latestRunBackgroundWake: false,
    latestRunQuiet: false,
    latestRunStopRequested: false,
    pendingBackgroundTasks: [],
    pendingRuntimeRequest: options.pendingRuntimeRequest ?? null,
    settledOverride: options.settledOverride ?? null,
    updatedAt: updatedAtUtc,
  } as unknown as OrchestrationV2ThreadShell;

  return {
    environmentId,
    id: threadId,
    projectId: PROJECT_ID,
    title: source.title,
    providerInstanceId: PROVIDER_ID,
    modelSelection: source.modelSelection,
    runtimeMode: source.runtimeMode,
    interactionMode: source.interactionMode,
    branch: null,
    worktreePath: null,
    lineage: source.lineage,
    forkedFrom: null,
    linkOrigin: null,
    delegatedFrom: null,
    handoff: null,
    workflowRun: null,
    activeProviderThreadId: null,
    latestRun: options.runId
      ? {
          runId: RunId.make(options.runId),
          status: runStatus,
          requestedAt: updatedAtIso,
          startedAt: updatedAtIso,
          completedAt:
            options.completedAtIso ??
            (runStatus === "completed" || runStatus === "failed" ? updatedAtIso : null),
          assistantMessageId: null,
        }
      : null,
    runtime: null,
    latestUserMessageAt: null,
    hasPendingApprovals:
      options.pendingRuntimeRequest !== undefined &&
      options.pendingRuntimeRequest !== null &&
      options.pendingRuntimeRequest.kind !== "user_input",
    hasPendingUserInput: options.pendingRuntimeRequest?.kind === "user_input",
    pendingSubagentRequest: null,
    hasActionableProposedPlan: false,
    pendingBackgroundTasks: [],
    providerInstanceHistory: [],
    goal: null,
    itemCount: 0,
    visibleItemCount: 0,
    createdAt: updatedAtIso,
    updatedAt: updatedAtIso,
    archivedAt: options.archivedAt ?? null,
    settledOverride: options.settledOverride ?? null,
    settledAt: null,
    unsettledAt: null,
    snoozedUntil: null,
    snoozedAt: null,
    pinnedAt: null,
    pinOrderKey: null,
    activeOrderKey: null,
    pullRequests: [],
    deletedAt: null,
    remoteWorking: options.remoteWorking,
    source,
  };
}

describe("LocalAgentNotificationTracker", () => {
  it("suppresses historical completed, failed, and waiting threads during initial live baseline", () => {
    const tracker = new LocalAgentNotificationTracker();
    const baseMs = Date.parse("2026-12-17T10:00:00.000Z");

    const initial = tracker.evaluate({
      nowMs: baseMs,
      threads: [
        makeThread({ id: "t-done", status: "completed", runId: "r-1" }),
        makeThread({ id: "t-fail", status: "failed", runId: "r-2" }),
        makeThread({
          id: "t-wait",
          status: "waiting",
          runId: "r-3",
          pendingRuntimeRequest: {
            id: "req-1",
            kind: "user_input",
            userOnly: false,
          } as OrchestrationV2ThreadShell["pendingRuntimeRequest"],
        }),
      ],
      projectTitleForThread: () => "project-35",
      liveEnvironmentIds: new Set([ENV_LOCAL]),
      remoteHandledEnvironmentIds: new Set(),
      enabled: true,
      onlyWhenNeeded: false,
      ongoingEnabled: true,
    });

    expect(initial.alerts).toEqual([]);
    expect(initial.activity.active).toBe(true);
    expect(initial.activity.attentionCount).toBe(1);
  });

  it("alerts once on running -> completed across LAN and Tailscale and respects onlyWhenNeeded", () => {
    const tracker = new LocalAgentNotificationTracker();
    const t0 = Date.parse("2026-12-17T10:00:00.000Z");

    const step1 = tracker.evaluate({
      nowMs: t0,
      threads: [
        makeThread({ id: "t-lan", environmentId: ENV_LOCAL, status: "running", runId: "r-lan" }),
        makeThread({
          id: "t-ts",
          environmentId: ENV_TAILSCALE,
          status: "running",
          runId: "r-ts",
        }),
      ],
      projectTitleForThread: () => "t3code",
      liveEnvironmentIds: new Set([ENV_LOCAL, ENV_TAILSCALE]),
      remoteHandledEnvironmentIds: new Set(),
      enabled: true,
      onlyWhenNeeded: false,
      ongoingEnabled: true,
    });
    expect(step1.alerts).toEqual([]);
    expect(step1.activity.active).toBe(true);
    expect(step1.activity.activeCount).toBe(2);

    const step2 = tracker.evaluate({
      nowMs: t0 + 15_000,
      threads: [
        makeThread({
          id: "t-lan",
          environmentId: ENV_LOCAL,
          title: "Build APK",
          status: "completed",
          runId: "r-lan",
          updatedAtIso: "2026-12-17T10:00:15.000Z",
        }),
        makeThread({
          id: "t-ts",
          environmentId: ENV_TAILSCALE,
          title: "Fix tests",
          status: "failed",
          runId: "r-ts",
          updatedAtIso: "2026-12-17T10:00:15.000Z",
        }),
      ],
      projectTitleForThread: () => "t3code",
      liveEnvironmentIds: new Set([ENV_LOCAL, ENV_TAILSCALE]),
      remoteHandledEnvironmentIds: new Set(),
      enabled: true,
      onlyWhenNeeded: false,
      ongoingEnabled: true,
    });

    expect(step2.alerts.map((a) => ({ id: a.threadId, kind: a.kind }))).toEqual([
      { id: ThreadId.make("t-lan"), kind: "completed" },
      { id: ThreadId.make("t-ts"), kind: "failed" },
    ]);
    expect(step2.activity.active).toBe(false);

    // Re-evaluating the exact same state never emits duplicate alerts.
    const step3 = tracker.evaluate({
      nowMs: t0 + 20_000,
      threads: [
        makeThread({
          id: "t-lan",
          environmentId: ENV_LOCAL,
          title: "Build APK",
          status: "completed",
          runId: "r-lan",
          updatedAtIso: "2026-12-17T10:00:15.000Z",
        }),
      ],
      projectTitleForThread: () => "t3code",
      liveEnvironmentIds: new Set([ENV_LOCAL, ENV_TAILSCALE]),
      remoteHandledEnvironmentIds: new Set(),
      enabled: true,
      onlyWhenNeeded: false,
      ongoingEnabled: true,
    });
    expect(step3.alerts).toEqual([]);
  });

  it("suppresses completed alerts but still alerts failures and approvals when onlyWhenNeeded is true", () => {
    const tracker = new LocalAgentNotificationTracker();
    const t0 = Date.parse("2026-12-17T10:00:00.000Z");

    tracker.evaluate({
      nowMs: t0,
      threads: [
        makeThread({ id: "t-1", status: "running", runId: "r-1" }),
        makeThread({ id: "t-2", status: "running", runId: "r-2" }),
        makeThread({ id: "t-3", status: "running", runId: "r-3" }),
      ],
      projectTitleForThread: () => "app",
      liveEnvironmentIds: new Set([ENV_LOCAL]),
      remoteHandledEnvironmentIds: new Set(),
      enabled: true,
      onlyWhenNeeded: true,
      ongoingEnabled: true,
    });

    const step2 = tracker.evaluate({
      nowMs: t0 + 10_000,
      threads: [
        makeThread({ id: "t-1", status: "completed", runId: "r-1" }),
        makeThread({ id: "t-2", status: "failed", runId: "r-2" }),
        makeThread({
          id: "t-3",
          status: "waiting",
          runId: "r-3",
          pendingRuntimeRequest: {
            id: "req-approve",
            kind: "command",
            userOnly: false,
          } as OrchestrationV2ThreadShell["pendingRuntimeRequest"],
        }),
      ],
      projectTitleForThread: () => "app",
      liveEnvironmentIds: new Set([ENV_LOCAL]),
      remoteHandledEnvironmentIds: new Set(),
      enabled: true,
      onlyWhenNeeded: true,
      ongoingEnabled: true,
    });

    expect(step2.alerts.map((a) => ({ id: a.threadId, kind: a.kind }))).toEqual([
      { id: ThreadId.make("t-2"), kind: "failed" },
      { id: ThreadId.make("t-3"), kind: "waiting_for_approval" },
    ]);
  });

  it("still alerts when a running thread finishes during a brief disconnect and reconnects live", () => {
    const tracker = new LocalAgentNotificationTracker();
    const t0 = Date.parse("2026-12-17T10:00:00.000Z");

    tracker.evaluate({
      nowMs: t0,
      threads: [makeThread({ id: "t-reconnect", status: "running", runId: "r-9" })],
      projectTitleForThread: () => "app",
      liveEnvironmentIds: new Set([ENV_LOCAL]),
      remoteHandledEnvironmentIds: new Set(),
      enabled: true,
      onlyWhenNeeded: false,
      ongoingEnabled: true,
    });

    // Brief disconnect: environment drops from liveEnvironmentIds while reconnecting.
    const disconnected = tracker.evaluate({
      nowMs: t0 + 5_000,
      threads: [makeThread({ id: "t-reconnect", status: "running", runId: "r-9" })],
      projectTitleForThread: () => "app",
      liveEnvironmentIds: new Set(),
      reconnectingEnvironmentIds: new Set([ENV_LOCAL]),
      remoteHandledEnvironmentIds: new Set(),
      enabled: true,
      onlyWhenNeeded: false,
      ongoingEnabled: true,
    });
    expect(disconnected.alerts).toEqual([]);
    expect(disconnected.activity.active).toBe(true);

    // Reconnects live with the run now completed.
    const reconnected = tracker.evaluate({
      nowMs: t0 + 25_000,
      threads: [
        makeThread({
          id: "t-reconnect",
          status: "completed",
          runId: "r-9",
          updatedAtIso: "2026-12-17T10:00:24.000Z",
        }),
      ],
      projectTitleForThread: () => "app",
      liveEnvironmentIds: new Set([ENV_LOCAL]),
      remoteHandledEnvironmentIds: new Set(),
      enabled: true,
      onlyWhenNeeded: false,
      ongoingEnabled: true,
    });
    expect(reconnected.alerts).toHaveLength(1);
    expect(reconnected.alerts[0]?.kind).toBe("completed");
  });

  it("skips environments already covered by remote T3 Connect push notifications", () => {
    const tracker = new LocalAgentNotificationTracker();
    const t0 = Date.parse("2026-12-17T10:00:00.000Z");

    tracker.evaluate({
      nowMs: t0,
      threads: [
        makeThread({ id: "t-cloud", environmentId: ENV_CLOUD, status: "running", runId: "r-c" }),
        makeThread({ id: "t-local", environmentId: ENV_LOCAL, status: "running", runId: "r-l" }),
      ],
      projectTitleForThread: () => "app",
      liveEnvironmentIds: new Set([ENV_CLOUD, ENV_LOCAL]),
      remoteHandledEnvironmentIds: new Set([ENV_CLOUD]),
      enabled: true,
      onlyWhenNeeded: false,
      ongoingEnabled: true,
    });

    const step2 = tracker.evaluate({
      nowMs: t0 + 10_000,
      threads: [
        makeThread({ id: "t-cloud", environmentId: ENV_CLOUD, status: "completed", runId: "r-c" }),
        makeThread({ id: "t-local", environmentId: ENV_LOCAL, status: "completed", runId: "r-l" }),
      ],
      projectTitleForThread: () => "app",
      liveEnvironmentIds: new Set([ENV_CLOUD, ENV_LOCAL]),
      remoteHandledEnvironmentIds: new Set([ENV_CLOUD]),
      enabled: true,
      onlyWhenNeeded: false,
      ongoingEnabled: true,
    });

    expect(step2.alerts.map((a) => a.threadId)).toEqual([ThreadId.make("t-local")]);
  });

  it("alerts on fast-completing new threads after baseline without alerting old paginated threads", () => {
    const tracker = new LocalAgentNotificationTracker();
    const t0 = Date.parse("2026-12-17T10:00:00.000Z");

    tracker.evaluate({
      nowMs: t0,
      threads: [],
      projectTitleForThread: () => "app",
      liveEnvironmentIds: new Set([ENV_LOCAL]),
      remoteHandledEnvironmentIds: new Set(),
      enabled: true,
      onlyWhenNeeded: false,
      ongoingEnabled: true,
    });

    const step2 = tracker.evaluate({
      nowMs: t0 + 5_000,
      threads: [
        makeThread({
          id: "t-fast",
          status: "completed",
          runId: "r-fast",
          updatedAtIso: "2026-12-17T10:00:04.000Z",
          completedAtIso: "2026-12-17T10:00:04.000Z",
        }),
        makeThread({
          id: "t-old-page",
          status: "completed",
          runId: "r-old",
          updatedAtIso: "2026-12-16T08:00:00.000Z",
          completedAtIso: "2026-12-16T08:00:00.000Z",
        }),
      ],
      projectTitleForThread: () => "app",
      liveEnvironmentIds: new Set([ENV_LOCAL]),
      remoteHandledEnvironmentIds: new Set(),
      enabled: true,
      onlyWhenNeeded: false,
      ongoingEnabled: true,
    });

    expect(step2.alerts.map((a) => a.threadId)).toEqual([ThreadId.make("t-fast")]);
  });
});
