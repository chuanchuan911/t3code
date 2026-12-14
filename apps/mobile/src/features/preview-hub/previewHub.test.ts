import { EnvironmentId, ThreadId } from "@t3tools/contracts";
import { afterEach, describe, expect, it } from "vite-plus/test";

import {
  closeKeepAlivePreview,
  getKeepAlivePreviewState,
  keepAlivePreviewLabel,
  minimizeKeepAlivePreview,
  openKeepAlivePreview,
  restoreKeepAlivePreview,
  updateKeepAlivePreviewMeta,
} from "./keepAlivePreviewStore";
import {
  extractDirectHost,
  isDirectNetworkHost,
  localPreviewServerKey,
  normalizeQuickPreviewInput,
  toDirectHostUrl,
  toLoopbackUrl,
} from "./localPreviewTarget";

describe("localPreviewTarget", () => {
  it("recognizes LAN and Tailscale direct hosts and ignores cloud relays", () => {
    expect(isDirectNetworkHost("100.111.91.102")).toBe(true);
    expect(isDirectNetworkHost("192.168.1.3")).toBe(true);
    expect(isDirectNetworkHost("10.0.0.5")).toBe(true);
    expect(isDirectNetworkHost("172.20.1.4")).toBe(true);
    expect(isDirectNetworkHost("devbox.tail1234.ts.net")).toBe(true);
    expect(isDirectNetworkHost("macbook.local")).toBe(true);
    expect(isDirectNetworkHost("relay.t3.gg")).toBe(false);
    expect(isDirectNetworkHost("8.8.8.8")).toBe(false);

    expect(extractDirectHost("http://100.111.91.102:3773/")).toBe("100.111.91.102");
    expect(extractDirectHost("http://192.168.1.3:3773/")).toBe("192.168.1.3");
    expect(extractDirectHost("https://connect.t3.gg/env/abc")).toBeNull();
  });

  it("rewrites loopback and direct host URLs symmetrically", () => {
    expect(toDirectHostUrl("http://localhost:5173/app?a=1", "100.111.91.102")).toBe(
      "http://100.111.91.102:5173/app?a=1",
    );
    expect(toDirectHostUrl("http://127.0.0.1:3000/", "192.168.1.3")).toBe(
      "http://192.168.1.3:3000/",
    );
    expect(toLoopbackUrl("http://100.111.91.102:5173/app?a=1", "100.111.91.102")).toBe(
      "http://localhost:5173/app?a=1",
    );
    expect(toLoopbackUrl("https://example.com/docs", "100.111.91.102")).toBeNull();
  });

  it("normalizes quick port and URL inputs", () => {
    expect(normalizeQuickPreviewInput("5173")).toBe("http://localhost:5173/");
    expect(normalizeQuickPreviewInput(":3000/dashboard")).toBe("http://localhost:3000/dashboard");
    expect(normalizeQuickPreviewInput("localhost:8080")).toBe("http://localhost:8080/");
    expect(normalizeQuickPreviewInput("https://example.com/docs")).toBe("https://example.com/docs");
    expect(normalizeQuickPreviewInput("javascript:alert(1)")).toBeNull();
    expect(normalizeQuickPreviewInput("99999")).toBeNull();
    expect(normalizeQuickPreviewInput("   ")).toBeNull();
  });

  it("maps loopback and direct-host URLs on the same port to the same server key", () => {
    expect(localPreviewServerKey("http://localhost:5173/a", "192.168.1.3")).toBe(
      "http://localhost:5173",
    );
    expect(localPreviewServerKey("http://192.168.1.3:5173/b", "192.168.1.3")).toBe(
      "http://localhost:5173",
    );
    expect(localPreviewServerKey("http://localhost:3000/", "192.168.1.3")).toBe(
      "http://localhost:3000",
    );
  });
});

describe("keepAlivePreviewStore", () => {
  const envId = EnvironmentId.make("env-1");
  const threadId = ThreadId.make("thread-1");

  afterEach(() => {
    closeKeepAlivePreview();
  });

  it("keeps session id and initialUrl stable across in-page navigation so the WebView stays mounted", () => {
    openKeepAlivePreview({
      kind: "local",
      environmentId: envId,
      threadId,
      url: "http://localhost:5173/",
      mode: "tunnel",
      directHost: "192.168.1.3",
    });
    const opened = getKeepAlivePreviewState().session;
    expect(opened?.kind).toBe("local");
    if (opened?.kind !== "local") return;
    const initialId = opened.id;

    updateKeepAlivePreviewMeta({
      url: "http://localhost:5173/dashboard/item/42",
      title: "Item 42",
    });
    const updated = getKeepAlivePreviewState().session;
    expect(updated?.kind).toBe("local");
    if (updated?.kind !== "local") return;
    expect(updated.id).toBe(initialId);
    expect(updated.initialUrl).toBe("http://localhost:5173/");
    expect(updated.url).toBe("http://localhost:5173/dashboard/item/42");
    expect(keepAlivePreviewLabel(updated)).toBe("Item 42");

    minimizeKeepAlivePreview();
    expect(getKeepAlivePreviewState().minimized).toBe(true);
    restoreKeepAlivePreview();
    expect(getKeepAlivePreviewState().minimized).toBe(false);
  });

  it("reuses an active session for the same dev server origin when reuseMatchingOrigin is enabled", () => {
    openKeepAlivePreview({
      kind: "local",
      environmentId: envId,
      threadId,
      url: "http://localhost:5173/",
      mode: "tunnel",
      directHost: "192.168.1.3",
    });
    const firstId = getKeepAlivePreviewState().session?.id;
    updateKeepAlivePreviewMeta({ url: "http://localhost:5173/step-3" });
    minimizeKeepAlivePreview();

    openKeepAlivePreview(
      {
        kind: "local",
        environmentId: envId,
        threadId,
        url: "http://localhost:5173/",
        mode: "tunnel",
        directHost: "192.168.1.3",
      },
      { reuseMatchingOrigin: true },
    );

    const resumed = getKeepAlivePreviewState();
    expect(resumed.minimized).toBe(false);
    expect(resumed.session?.id).toBe(firstId);
    expect(resumed.session?.kind === "local" ? resumed.session.url : null).toBe(
      "http://localhost:5173/step-3",
    );

    // Opening a different port creates a new session id
    openKeepAlivePreview(
      {
        kind: "local",
        environmentId: envId,
        threadId,
        url: "http://localhost:3000/",
        mode: "tunnel",
        directHost: "192.168.1.3",
      },
      { reuseMatchingOrigin: true },
    );
    expect(getKeepAlivePreviewState().session?.id).not.toBe(firstId);
  });
});
