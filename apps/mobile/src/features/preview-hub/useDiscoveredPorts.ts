import {
  CONFIGURED_LOCAL_SERVER_URLS_MAX_ITEMS,
  PREVIEW_URL_MAX_LENGTH,
  type DiscoveredLocalServer,
  type EnvironmentId,
  type ThreadId,
} from "@t3tools/contracts";
import { isLoopbackHost } from "@t3tools/shared/preview";

import { previewEnvironment } from "../../state/preview";
import { useEnvironmentQuery } from "../../state/query";

const EMPTY_SERVERS: ReadonlyArray<DiscoveredLocalServer> = Object.freeze([]);

function boundConfiguredLocalServerUrls(
  urls: ReadonlyArray<string> | undefined,
): ReadonlyArray<string> {
  const bounded: string[] = [];
  const seen = new Set<string>();
  for (const raw of urls ?? []) {
    if (
      raw.length === 0 ||
      raw.length > PREVIEW_URL_MAX_LENGTH ||
      raw.trim().length !== raw.length
    ) {
      continue;
    }
    try {
      const url = new URL(raw);
      if (url.protocol !== "http:" && url.protocol !== "https:") continue;
      if (!isLoopbackHost(url.hostname) || url.href.length > PREVIEW_URL_MAX_LENGTH) continue;
      const resourceUrl = new URL(url.href);
      resourceUrl.hash = "";
      if (seen.has(resourceUrl.href)) continue;
      seen.add(resourceUrl.href);
      bounded.push(url.href);
      if (bounded.length >= CONFIGURED_LOCAL_SERVER_URLS_MAX_ITEMS) break;
    } catch {}
  }
  return bounded;
}

export function useMobileDiscoveredServers(input: {
  readonly environmentId: EnvironmentId | null;
  readonly threadId: ThreadId | null;
  readonly configuredUrls?: ReadonlyArray<string>;
}) {
  const boundedConfiguredUrls = boundConfiguredLocalServerUrls(input.configuredUrls);
  const query = useEnvironmentQuery(
    input.environmentId === null
      ? null
      : previewEnvironment.discoveredServers({
          environmentId: input.environmentId,
          input: boundedConfiguredUrls.length > 0 ? { configuredUrls: boundedConfiguredUrls } : {},
        }),
  );
  const allServers = query.data?.servers ?? EMPTY_SERVERS;
  const threadServers =
    input.threadId === null
      ? EMPTY_SERVERS
      : allServers.filter(
          (server) =>
            server.terminal?.threadId === input.threadId ||
            server.agent?.threadId === input.threadId,
        );
  const threadKeys = new Set(threadServers.map((server) => `${server.pid ?? "x"}:${server.port}`));
  const otherServers = allServers.filter(
    (server) => !threadKeys.has(`${server.pid ?? "x"}:${server.port}`),
  );

  return {
    allServers,
    threadServers,
    otherServers,
    // `discoveredServers` is a live subscription stream, so `isPending` stays true while subscribed.
    loading: query.isPending && !query.isSuccess,
    error: query.error,
    refresh: query.refresh,
  };
}
