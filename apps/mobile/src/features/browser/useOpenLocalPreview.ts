import { EnvironmentId, ThreadId } from "@t3tools/contracts";

import { openKeepAlivePreview } from "../preview-hub/keepAlivePreviewStore";
import { useOpenThreadInspector } from "../threads/thread-inspector-navigation";

/**
 * Opens an environment's localhost page on this device: in the inspector pane on split-view
 * tablets, or in the keep-alive overlay on phones so switching back to chat preserves page state.
 */
export function useOpenLocalPreview() {
  const openInspector = useOpenThreadInspector();
  return (source: { readonly environmentId: string; readonly threadId: string }, url: string) => {
    if (openInspector(source, { type: "localPreview", ...source, url })) return;
    openKeepAlivePreview(
      {
        kind: "local",
        environmentId: EnvironmentId.make(source.environmentId),
        threadId: ThreadId.make(source.threadId),
        url,
        mode: "tunnel",
        directHost: null,
      },
      { reuseMatchingOrigin: true },
    );
  };
}
