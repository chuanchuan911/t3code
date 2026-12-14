import type { EnvironmentId, ThreadId } from "@t3tools/contracts";
import { useSyncExternalStore } from "react";

import { localPreviewServerKey } from "./localPreviewTarget";

export type LocalPreviewTransportMode = "tunnel" | "direct";

export type KeepAlivePreviewSessionInput =
  | {
      readonly kind: "local";
      readonly environmentId: EnvironmentId;
      readonly threadId: ThreadId;
      readonly url: string;
      readonly mode: LocalPreviewTransportMode;
      readonly directHost: string | null;
      readonly title?: string;
    }
  | {
      readonly kind: "device";
      readonly environmentId: EnvironmentId;
      readonly threadId: ThreadId;
      readonly deviceKey?: string;
      readonly deviceName?: string;
    };

export type KeepAlivePreviewSession =
  | {
      readonly id: number;
      readonly kind: "local";
      readonly environmentId: EnvironmentId;
      readonly threadId: ThreadId;
      /** Initial URL used to mount the WebView; never mutated by in-page navigation so the WebView stays mounted. */
      readonly initialUrl: string;
      /** Current URL displayed in the minimized return pill. */
      readonly url: string;
      readonly mode: LocalPreviewTransportMode;
      readonly directHost: string | null;
      readonly title?: string;
    }
  | {
      readonly id: number;
      readonly kind: "device";
      readonly environmentId: EnvironmentId;
      readonly threadId: ThreadId;
      readonly deviceKey?: string;
      readonly deviceName?: string;
    };

export interface KeepAlivePreviewState {
  readonly session: KeepAlivePreviewSession | null;
  readonly minimized: boolean;
}

let nextSessionId = 1;
let state: KeepAlivePreviewState = {
  session: null,
  minimized: false,
};

const listeners = new Set<() => void>();

function emit() {
  for (const listener of listeners) {
    listener();
  }
}

export function getKeepAlivePreviewState(): KeepAlivePreviewState {
  return state;
}

export function subscribeKeepAlivePreview(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function useKeepAlivePreviewState(): KeepAlivePreviewState {
  return useSyncExternalStore(subscribeKeepAlivePreview, getKeepAlivePreviewState);
}

/**
 * Opens a keep-alive preview session. If `reuseMatchingOrigin` is true and an active local session
 * already points at the same environment + dev server origin in the same transport mode, it restores
 * the live WebView in place so scroll position and form state survive.
 */
export function openKeepAlivePreview(
  input: KeepAlivePreviewSessionInput,
  options?: { readonly reuseMatchingOrigin?: boolean },
) {
  const current = state.session;
  if (
    options?.reuseMatchingOrigin &&
    current !== null &&
    current.kind === "local" &&
    input.kind === "local" &&
    current.environmentId === input.environmentId &&
    current.mode === input.mode
  ) {
    const currentKey = localPreviewServerKey(current.url, current.directHost);
    const nextKey = localPreviewServerKey(input.url, input.directHost);
    if (currentKey !== null && currentKey === nextKey) {
      state = {
        session:
          current.threadId === input.threadId ? current : { ...current, threadId: input.threadId },
        minimized: false,
      };
      emit();
      return;
    }
  }

  if (
    options?.reuseMatchingOrigin &&
    current !== null &&
    current.kind === "device" &&
    input.kind === "device" &&
    current.environmentId === input.environmentId &&
    current.deviceKey === input.deviceKey
  ) {
    state = { session: current, minimized: false };
    emit();
    return;
  }

  const id = nextSessionId++;
  const session: KeepAlivePreviewSession =
    input.kind === "local"
      ? {
          id,
          kind: "local",
          environmentId: input.environmentId,
          threadId: input.threadId,
          initialUrl: input.url,
          url: input.url,
          mode: input.mode,
          directHost: input.directHost,
          title: input.title,
        }
      : {
          id,
          kind: "device",
          environmentId: input.environmentId,
          threadId: input.threadId,
          deviceKey: input.deviceKey,
          deviceName: input.deviceName,
        };
  state = { session, minimized: false };
  emit();
}

export function minimizeKeepAlivePreview() {
  if (state.session === null || state.minimized) return;
  state = { ...state, minimized: true };
  emit();
}

export function restoreKeepAlivePreview() {
  if (state.session === null || !state.minimized) return;
  state = { ...state, minimized: false };
  emit();
}

export function closeKeepAlivePreview() {
  if (state.session === null && !state.minimized) return;
  state = { session: null, minimized: false };
  emit();
}

export function updateKeepAlivePreviewMeta(
  patch: Partial<{
    readonly title: string;
    readonly url: string;
    readonly mode: LocalPreviewTransportMode;
  }>,
) {
  if (state.session === null || state.session.kind !== "local") return;
  const current = state.session;
  const nextUrl = patch.url ?? current.url;
  const nextTitle = patch.title ?? current.title;
  const nextMode = patch.mode ?? current.mode;
  if (nextUrl === current.url && nextTitle === current.title && nextMode === current.mode) return;
  state = {
    ...state,
    session: { ...current, url: nextUrl, title: nextTitle, mode: nextMode },
  };
  emit();
}

export function keepAlivePreviewLabel(
  session: KeepAlivePreviewSession,
  deviceFallback = "",
): string {
  if (session.kind === "local") {
    if (session.title?.trim()) return session.title.trim();
    try {
      return new URL(session.url).host || session.url;
    } catch {
      return session.url;
    }
  }
  return session.deviceName?.trim() || deviceFallback;
}
