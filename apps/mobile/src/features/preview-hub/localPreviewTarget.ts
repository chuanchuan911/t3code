import { isLoopbackHost } from "@t3tools/shared/preview";

/** Returns true if hostname looks like a LAN IP, Tailscale CGNAT IP (100.64.0.0/10), or local/Tailscale DNS name. */
export function isDirectNetworkHost(hostname: string): boolean {
  const lower = hostname
    .trim()
    .toLowerCase()
    .replace(/^\[|\]$/g, "");
  if (!lower) return false;
  if (lower.endsWith(".ts.net") || lower.endsWith(".local")) return true;
  if (lower.startsWith("fd7a:115c:a1e0:") || lower.startsWith("fe80:")) return true;
  const parts = lower.split(".").map((segment) => Number(segment));
  if (parts.length !== 4 || parts.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) {
    return false;
  }
  const [a, b] = parts;
  if (a === 10) return true;
  if (a === 192 && b === 168) return true;
  if (a === 172 && b !== undefined && b >= 16 && b <= 31) return true;
  if (a === 100 && b !== undefined && b >= 64 && b <= 127) return true;
  return false;
}

/** Extracts a directly reachable LAN / tailnet host from the active environment HTTP base URL, or null over a relay. */
export function extractDirectHost(httpBaseUrl: string | null | undefined): string | null {
  if (!httpBaseUrl) return null;
  try {
    const parsed = new URL(httpBaseUrl);
    return isDirectNetworkHost(parsed.hostname) ? parsed.hostname : null;
  } catch {
    return null;
  }
}

/** Rewrites a loopback URL to target the host environment's direct LAN/tailnet IP directly. */
export function toDirectHostUrl(url: string, directHost: string): string | null {
  try {
    const parsed = new URL(url);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return null;
    if (
      isLoopbackHost(parsed.hostname) ||
      parsed.hostname === "0.0.0.0" ||
      parsed.hostname === "[::]"
    ) {
      parsed.hostname = directHost;
      return parsed.toString();
    }
    return parsed.toString();
  } catch {
    return null;
  }
}

/** Rewrites a direct LAN/tailnet host URL back to localhost for TunnelWebView. */
export function toLoopbackUrl(url: string, directHost: string | null): string | null {
  try {
    const parsed = new URL(url);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return null;
    if (
      directHost &&
      parsed.hostname.toLowerCase() === directHost.toLowerCase() &&
      parsed.port !== ""
    ) {
      parsed.hostname = "localhost";
      return parsed.toString();
    }
    if (
      isLoopbackHost(parsed.hostname) ||
      parsed.hostname === "0.0.0.0" ||
      parsed.hostname === "[::]"
    ) {
      parsed.hostname = "localhost";
      return parsed.toString();
    }
    return null;
  } catch {
    return null;
  }
}

/** Normalizes shorthand preview input such as "5173", ":3000/app", "localhost:5173", or a full http(s) URL. */
export function normalizeQuickPreviewInput(raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  if (/^\d{2,5}$/.test(trimmed)) {
    const port = Number(trimmed);
    if (port >= 1 && port <= 65535) return `http://localhost:${port}/`;
    return null;
  }
  if (/^:\d{2,5}(\/.*)?$/.test(trimmed)) {
    const portMatch = trimmed.match(/^:(\d{2,5})/);
    const port = portMatch ? Number(portMatch[1]) : 0;
    if (port >= 1 && port <= 65535) return `http://localhost${trimmed}`;
    return null;
  }
  const withScheme = /^[a-zA-Z][a-zA-Z\d+\-.]*:\/\//.test(trimmed) ? trimmed : `http://${trimmed}`;
  try {
    const parsed = new URL(withScheme);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return null;
    return parsed.toString();
  } catch {
    return null;
  }
}

/** Returns a canonical origin key (protocol + port for loopback/direct host) so keep-alive can detect the same dev server. */
export function localPreviewServerKey(url: string, directHost: string | null): string | null {
  try {
    const parsed = new URL(url);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return null;
    const lowerHost = parsed.hostname.toLowerCase();
    const isHostMachine =
      isLoopbackHost(lowerHost) ||
      lowerHost === "0.0.0.0" ||
      lowerHost === "[::]" ||
      (directHost !== null && lowerHost === directHost.toLowerCase());
    const port = parsed.port || (parsed.protocol === "https:" ? "443" : "80");
    return isHostMachine ? `${parsed.protocol}//localhost:${port}` : parsed.origin;
  } catch {
    return null;
  }
}
