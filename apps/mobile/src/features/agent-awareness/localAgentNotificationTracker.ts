import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import type { EnvironmentId, ThreadId } from "@t3tools/contracts";
import {
  projectThreadAwarenessV2,
  type AgentAwarenessPhase,
  type AgentAwarenessState,
} from "@t3tools/shared/agentAwareness";

export type LocalAgentAlertKind =
  | "completed"
  | "failed"
  | "waiting_for_approval"
  | "waiting_for_input";

export interface LocalAgentAlertEvent {
  readonly alertId: string;
  readonly kind: LocalAgentAlertKind;
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
  readonly threadKey: string;
  readonly threadTitle: string;
  readonly projectTitle: string;
  readonly deepLink: string;
}

export interface LocalAgentActivitySnapshot {
  readonly active: boolean;
  readonly activeCount: number;
  readonly attentionCount: number;
  readonly payload: Record<string, string>;
}

export interface LocalAgentNotificationStepInput {
  readonly nowMs: number;
  readonly threads: ReadonlyArray<EnvironmentThreadShell>;
  readonly projectTitleForThread: (thread: EnvironmentThreadShell) => string;
  readonly liveEnvironmentIds: ReadonlySet<EnvironmentId>;
  readonly reconnectingEnvironmentIds?: ReadonlySet<EnvironmentId>;
  readonly remoteHandledEnvironmentIds: ReadonlySet<EnvironmentId>;
  readonly enabled: boolean;
  readonly onlyWhenNeeded: boolean;
  readonly ongoingEnabled: boolean;
}

export interface LocalAgentNotificationStepResult {
  readonly alerts: ReadonlyArray<LocalAgentAlertEvent>;
  readonly activity: LocalAgentActivitySnapshot;
  readonly hasActiveWork: boolean;
}

interface TrackedThreadState {
  readonly phase: AgentAwarenessPhase | null;
  readonly runId: string | null;
  readonly requestKey: string | null;
  readonly updatedAt: string;
}

const FAST_COMPLETION_WINDOW_MS = 2 * 60_000;
const MAX_EMITTED_ALERT_IDS = 256;
const EMPTY_ACTIVITY: LocalAgentActivitySnapshot = {
  active: false,
  activeCount: 0,
  attentionCount: 0,
  payload: {},
};

function isActivePhase(phase: AgentAwarenessPhase | null): boolean {
  return (
    phase === "starting" ||
    phase === "running" ||
    phase === "waiting_for_approval" ||
    phase === "waiting_for_input"
  );
}

function isAttentionPhase(phase: AgentAwarenessPhase | null): boolean {
  return phase === "waiting_for_approval" || phase === "waiting_for_input";
}

function phasePriority(phase: AgentAwarenessPhase): number {
  switch (phase) {
    case "waiting_for_approval":
      return 0;
    case "waiting_for_input":
      return 1;
    case "running":
      return 2;
    case "starting":
      return 3;
    case "stale":
      return 4;
    case "failed":
      return 5;
    case "completed":
      return 6;
  }
}

// oxlint-disable t3code/no-untranslated-copy -- native Android ActivityPhase.forStatus protocol tokens
function activityRowStatus(phase: AgentAwarenessPhase): string {
  switch (phase) {
    case "starting":
      return "Connecting";
    case "running":
      return "Working";
    case "waiting_for_approval":
      return "Approval";
    case "waiting_for_input":
      return "Input";
    case "stale":
      return "Waiting";
    case "completed":
      return "Done";
    case "failed":
      return "Failed";
  }
}
// oxlint-enable t3code/no-untranslated-copy

function threadRequestKey(thread: EnvironmentThreadShell): string | null {
  const runtimeRequest = thread.source.pendingRuntimeRequest;
  if (runtimeRequest !== null && runtimeRequest.kind !== "auth_refresh") {
    return `runtime:${runtimeRequest.id}`;
  }
  const backgroundTask = (thread.source.pendingBackgroundTasks ?? []).find(
    (task) => task.needsUserAction === true,
  );
  if (backgroundTask !== undefined) {
    return `bg:${backgroundTask.taskId}:${backgroundTask.needsUserActionAt ?? ""}`;
  }
  if (thread.pendingSubagentRequest != null) {
    return `subagent:${thread.pendingSubagentRequest}:${thread.updatedAt}`;
  }
  return null;
}

function sanitizeLineField(value: string): string {
  return value.replaceAll(/[\t\r\n]+/g, " ").trim();
}

function resolveThreadAwareness(
  thread: EnvironmentThreadShell,
  projectTitle: string,
): AgentAwarenessState | null {
  if (thread.archivedAt !== null || thread.deletedAt !== null) {
    return null;
  }
  const projected = projectThreadAwarenessV2({
    environmentId: thread.environmentId,
    project: { title: projectTitle },
    thread: thread.source,
    pendingSubagentRequest:
      thread.pendingSubagentRequest != null
        ? {
            requestId: `subagent:${thread.pendingSubagentRequest}`,
            updatedAt: thread.source.updatedAt,
            waitsForInput: thread.pendingSubagentRequest === "user_input",
          }
        : null,
  });
  if (thread.remoteWorking === true) {
    if (projected === null || projected.phase === "completed") {
      return {
        environmentId: thread.environmentId,
        threadId: thread.id,
        projectTitle,
        threadTitle: thread.title,
        phase: "running",
        // oxlint-disable-next-line t3code/no-untranslated-copy -- matches AgentAwarenessState internal headline token
        headline: "Agent is working",
        modelTitle: thread.modelSelection.model,
        updatedAt: thread.updatedAt,
        deepLink: `/threads/${encodeURIComponent(thread.environmentId)}/${encodeURIComponent(thread.id)}`,
      };
    }
  }
  return projected;
}

function parseTimestampMs(value: string | null | undefined): number | null {
  if (!value) return null;
  const parsed = Date.parse(value);
  return Number.isFinite(parsed) ? parsed : null;
}

function buildActivitySnapshot(
  activeEntries: ReadonlyArray<AgentAwarenessState>,
): LocalAgentActivitySnapshot {
  if (activeEntries.length === 0) {
    return EMPTY_ACTIVITY;
  }
  const sorted = [...activeEntries].sort((left, right) => {
    const priorityDiff = phasePriority(left.phase) - phasePriority(right.phase);
    if (priorityDiff !== 0) return priorityDiff;
    const rightTime = parseTimestampMs(right.updatedAt) ?? 0;
    const leftTime = parseTimestampMs(left.updatedAt) ?? 0;
    if (rightTime !== leftTime) return rightTime - leftTime;
    return left.threadId.localeCompare(right.threadId);
  });
  const hero = sorted[0]!;
  const attentionCount = sorted.filter((entry) => isAttentionPhase(entry.phase)).length;
  const payload: Record<string, string> = {
    active: "true",
    activity_phase: hero.phase,
    activity_path: hero.deepLink,
    activity_active_count: String(sorted.length),
    activity_attention_count: String(attentionCount),
  };
  for (const [index, entry] of sorted.slice(0, 5).entries()) {
    const status = activityRowStatus(entry.phase);
    const title = sanitizeLineField(entry.threadTitle || "Thread");
    const project = sanitizeLineField(entry.projectTitle);
    payload[`activity_line_${index}`] = `${status}\t${title}\t${project}`;
  }
  return {
    active: true,
    activeCount: sorted.length,
    attentionCount,
    payload,
  };
}

export class LocalAgentNotificationTracker {
  private readonly baselineAtByEnv = new Map<string, number>();
  private readonly trackedByThreadKey = new Map<string, TrackedThreadState>();
  private readonly emittedAlertIds = new Set<string>();

  reset(): void {
    this.baselineAtByEnv.clear();
    this.trackedByThreadKey.clear();
    this.emittedAlertIds.clear();
  }

  private rememberAlertId(alertId: string): boolean {
    if (this.emittedAlertIds.has(alertId)) {
      return false;
    }
    this.emittedAlertIds.add(alertId);
    while (this.emittedAlertIds.size > MAX_EMITTED_ALERT_IDS) {
      const oldest = this.emittedAlertIds.values().next().value;
      if (oldest === undefined) break;
      this.emittedAlertIds.delete(oldest);
    }
    return true;
  }

  evaluate(input: LocalAgentNotificationStepInput): LocalAgentNotificationStepResult {
    const alerts: LocalAgentAlertEvent[] = [];
    const activeForOngoing: AgentAwarenessState[] = [];
    const newlyBaselinedEnvs = new Set<string>();
    let hasActiveWork = false;

    for (const envId of input.liveEnvironmentIds) {
      const key = String(envId);
      if (!this.baselineAtByEnv.has(key)) {
        this.baselineAtByEnv.set(key, input.nowMs);
        newlyBaselinedEnvs.add(key);
      }
    }

    const seenKeys = new Set<string>();
    for (const thread of input.threads) {
      const envKey = String(thread.environmentId);
      const threadKey = `${envKey}:${String(thread.id)}`;
      seenKeys.add(threadKey);

      const envIsLive = input.liveEnvironmentIds.has(thread.environmentId);
      const envIsReconnecting =
        input.reconnectingEnvironmentIds?.has(thread.environmentId) ?? false;
      const projectTitle = input.projectTitleForThread(thread);
      const awareness = resolveThreadAwareness(thread, projectTitle);
      const nextPhase = awareness?.phase ?? null;
      const nextRunId = thread.latestRun?.runId ? String(thread.latestRun.runId) : null;
      const nextRequestKey = threadRequestKey(thread);
      const nextUpdatedAt = awareness?.updatedAt ?? thread.updatedAt;
      const previous = this.trackedByThreadKey.get(threadKey);

      if (
        awareness !== null &&
        isActivePhase(awareness.phase) &&
        (envIsLive || envIsReconnecting)
      ) {
        hasActiveWork = true;
        if (!input.remoteHandledEnvironmentIds.has(thread.environmentId)) {
          activeForOngoing.push(awareness);
        }
      }

      if (!envIsLive) {
        // Keep previously observed active states intact across brief disconnects so a
        // completion observed on reconnect still fires an alert.
        if (previous === undefined) {
          this.trackedByThreadKey.set(threadKey, {
            phase: nextPhase,
            runId: nextRunId,
            requestKey: nextRequestKey,
            updatedAt: nextUpdatedAt,
          });
        }
        continue;
      }

      this.trackedByThreadKey.set(threadKey, {
        phase: nextPhase,
        runId: nextRunId,
        requestKey: nextRequestKey,
        updatedAt: nextUpdatedAt,
      });

      if (!input.enabled) {
        continue;
      }
      if (input.remoteHandledEnvironmentIds.has(thread.environmentId)) {
        continue;
      }
      if (newlyBaselinedEnvs.has(envKey)) {
        continue;
      }
      if (awareness === null) {
        continue;
      }

      const baselineAt = this.baselineAtByEnv.get(envKey) ?? input.nowMs;
      const terminalTimestampMs =
        parseTimestampMs(thread.latestRun?.completedAt) ?? parseTimestampMs(awareness.updatedAt);
      const isFreshTerminalAfterBaseline =
        terminalTimestampMs !== null &&
        terminalTimestampMs >= baselineAt &&
        input.nowMs - terminalTimestampMs <= FAST_COMPLETION_WINDOW_MS;

      if (awareness.phase === "completed" || awareness.phase === "failed") {
        if (awareness.phase === "completed" && input.onlyWhenNeeded) {
          continue;
        }
        const transitionedFromActive = previous !== undefined && isActivePhase(previous.phase);
        const fastNewRunCompleted =
          isFreshTerminalAfterBaseline &&
          (previous === undefined || (nextRunId !== null && previous.runId !== nextRunId));
        if (!transitionedFromActive && !fastNewRunCompleted) {
          continue;
        }
        const alertId = `${awareness.phase}:${threadKey}:${nextRunId ?? awareness.updatedAt}`;
        if (!this.rememberAlertId(alertId)) {
          continue;
        }
        alerts.push({
          alertId,
          kind: awareness.phase,
          environmentId: thread.environmentId,
          threadId: thread.id,
          threadKey,
          threadTitle: awareness.threadTitle,
          projectTitle: awareness.projectTitle,
          deepLink: awareness.deepLink,
        });
        continue;
      }

      if (awareness.phase === "waiting_for_approval" || awareness.phase === "waiting_for_input") {
        const enteredAttention =
          previous?.phase !== awareness.phase ||
          (nextRequestKey !== null && previous.requestKey !== nextRequestKey);
        if (!enteredAttention) {
          continue;
        }
        const alertId = `${awareness.phase}:${threadKey}:${nextRequestKey ?? awareness.updatedAt}`;
        if (!this.rememberAlertId(alertId)) {
          continue;
        }
        alerts.push({
          alertId,
          kind: awareness.phase,
          environmentId: thread.environmentId,
          threadId: thread.id,
          threadKey,
          threadTitle: awareness.threadTitle,
          projectTitle: awareness.projectTitle,
          deepLink: awareness.deepLink,
        });
      }
    }

    // Prune tracked entries for threads removed from live environments.
    for (const key of this.trackedByThreadKey.keys()) {
      if (seenKeys.has(key)) continue;
      const envKey = key.slice(0, key.indexOf(":"));
      if (input.liveEnvironmentIds.has(envKey as EnvironmentId)) {
        this.trackedByThreadKey.delete(key);
      }
    }

    return {
      alerts,
      activity:
        input.enabled && input.ongoingEnabled
          ? buildActivitySnapshot(activeForOngoing)
          : EMPTY_ACTIVITY,
      hasActiveWork,
    };
  }
}
