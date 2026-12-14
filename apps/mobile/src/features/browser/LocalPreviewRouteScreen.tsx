import { useNavigation, type StaticScreenProps } from "@react-navigation/native";
import { EnvironmentId } from "@t3tools/contracts";
import { normalizePreviewUrl } from "@t3tools/shared/preview";
import * as Option from "effect/Option";
import { msg, useGT } from "gt-react-native";
import { useRef, useState } from "react";
import { Pressable, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";

import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText } from "../../components/ui/AppText";
import * as Dialog from "../../components/ui/Dialog";
import { EmptyState } from "../../components/ui/EmptyState";
import { m } from "../../i18n/messages";
import { useEnvironmentPreviewTunnelOff } from "../../state/entities";
import { useEnvironments } from "../../state/environments";
import { usePreparedConnection } from "../../state/session";
import {
  updateKeepAlivePreviewMeta,
  type LocalPreviewTransportMode,
} from "../preview-hub/keepAlivePreviewStore";
import {
  extractDirectHost,
  toDirectHostUrl,
  toLoopbackUrl,
} from "../preview-hub/localPreviewTarget";
import { useAppearancePreferences } from "../settings/appearance/AppearancePreferencesProvider";
import { BrowserChrome } from "./BrowserBar";
import { localPreviewUrlForDevice } from "./browserTabs";
import { DirectWebView, type DirectWebViewRef } from "./DirectWebView";
import { TunnelWebView, type TunnelNavigation, type TunnelWebViewRef } from "./TunnelWebView";

type LocalPreviewRouteScreenProps = StaticScreenProps<{
  readonly environmentId: string;
  readonly url: string;
}>;

export function LocalPreviewRouteScreen({ route }: LocalPreviewRouteScreenProps) {
  const navigation = useNavigation();
  const environmentId = EnvironmentId.make(route.params.environmentId);
  return (
    <LocalPreviewScreen
      environmentId={environmentId}
      url={route.params.url}
      onClose={() => navigation.goBack()}
    />
  );
}

/**
 * Another environment's localhost page rendered by this device's own webview, full screen or, with
 * `onMaximize`, in the inspector pane. Supports toggling between the authenticated preview tunnel
 * and direct LAN/tailnet access when connected over a direct route, plus keep-alive minimizing.
 */
export function LocalPreviewScreen(props: {
  readonly environmentId: EnvironmentId;
  readonly url: string;
  readonly onClose: () => void;
  readonly onMinimize?: () => void;
  readonly onMaximize?: (url: string) => void;
  readonly initialMode?: LocalPreviewTransportMode;
  readonly directHost?: string | null;
}) {
  const { environmentId, onMaximize, onMinimize } = props;
  const gt = useGT();
  const prepared = usePreparedConnection(environmentId);
  const httpBaseUrl = Option.isSome(prepared) ? prepared.value.httpBaseUrl : null;
  const directHost = props.directHost ?? extractDirectHost(httpBaseUrl);
  const initialBaseUrl = forDevice(props.url);
  const [mode, setMode] = useState<LocalPreviewTransportMode>(
    props.initialMode === "direct" && directHost !== null ? "direct" : "tunnel",
  );
  const initialEffectiveUrl =
    mode === "direct" && directHost !== null
      ? (toDirectHostUrl(initialBaseUrl, directHost) ?? initialBaseUrl)
      : initialBaseUrl;
  const environmentLabel =
    useEnvironments().presentationById.get(environmentId)?.entry.target.label ??
    gt({ context: "stands in for an environment name in a sentence" })`the environment`;
  const { themeVariables } = useAppearancePreferences();
  const tunnelOff = useEnvironmentPreviewTunnelOff(environmentId);
  const webView = useRef<TunnelWebViewRef>(null);
  const directWebView = useRef<DirectWebViewRef>(null);
  const [requested, setRequested] = useState(initialEffectiveUrl);
  const [tunnelInitialUrl, setTunnelInitialUrl] = useState<string | null>(null);
  const [directSourceUrl, setDirectSourceUrl] = useState(initialEffectiveUrl);
  const [page, setPage] = useState<TunnelNavigation | null>(null);
  const [failed, setFailed] = useState(false);
  const [disconnected, setDisconnected] = useState(false);
  const [outdated, setOutdated] = useState(false);
  const [debug, setDebug] = useState<string | undefined>(undefined);
  const [unsupported, setUnsupported] = useState<string | null>(null);
  // After a failed load the webview reports no URL, so the address stays on the one asked for.
  const current = (!failed && page?.url) || requested;

  const open = (value: string) => {
    const normalized = normalizedOrNull(value);
    const nextBase = normalized === null ? null : forDevice(normalized);
    if (nextBase === null) {
      Dialog.alert(m(msg("Could not open this address")), m(msg("Enter an http or https URL.")));
      return;
    }
    const next =
      mode === "direct" && directHost !== null
        ? (toDirectHostUrl(nextBase, directHost) ?? nextBase)
        : nextBase;
    setFailed(false);
    setRequested(next);
    updateKeepAlivePreviewMeta({ url: next });
    if (mode === "direct") {
      setDirectSourceUrl(next);
    } else {
      void webView.current?.loadUrl(next);
    }
  };
  const retry = () => {
    setFailed(false);
    if (mode === "direct") {
      directWebView.current?.reload();
    } else {
      void webView.current?.reload();
    }
  };
  const back = () => {
    if (mode === "direct") {
      directWebView.current?.goBack();
    } else {
      void webView.current?.goBack();
    }
  };
  const toggleTransportMode = () => {
    if (directHost === null) return;
    const nextMode: LocalPreviewTransportMode = mode === "tunnel" ? "direct" : "tunnel";
    const rewritten =
      nextMode === "direct"
        ? (toDirectHostUrl(current, directHost) ?? current)
        : (toLoopbackUrl(current, directHost) ?? current);
    setMode(nextMode);
    setFailed(false);
    setUnsupported(null);
    setRequested(rewritten);
    if (nextMode === "direct") {
      setDirectSourceUrl(rewritten);
    } else {
      setTunnelInitialUrl(rewritten);
    }
    updateKeepAlivePreviewMeta({ mode: nextMode, url: rewritten });
  };
  const canGoBack = page?.canGoBack ?? false;
  const pageColor =
    failed || (mode === "tunnel" && (tunnelOff || unsupported !== null))
      ? null
      : page?.pageColor || null;
  const surface = themeVariables["--color-card"];
  const fg = themeVariables["--color-foreground"];
  const primary = themeVariables["--color-primary"];
  const primaryFg = themeVariables["--color-primary-foreground"];

  const trailingControls =
    directHost !== null || onMinimize !== undefined ? (
      <View className="flex-row items-center gap-1.5">
        {directHost !== null ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={
              mode === "direct"
                ? gt`Direct connection active, switch to tunnel`
                : gt`Tunnel active, switch to direct connection`
            }
            onPress={toggleTransportMode}
            className="h-9 flex-row items-center gap-1 rounded-full px-2.5 active:opacity-75"
            style={{
              backgroundColor: mode === "direct" ? primary : surface,
            }}
          >
            <SymbolView
              name={mode === "direct" ? "point.3.connected.trianglepath.dotted" : "bolt.circle"}
              size={13}
              tintColor={mode === "direct" ? primaryFg : fg}
            />
            <AppText
              className="font-t3-semibold text-xs"
              style={{ color: mode === "direct" ? primaryFg : fg }}
            >
              {mode === "direct" ? gt`Direct` : gt`Tunnel`}
            </AppText>
          </Pressable>
        ) : null}
        {onMinimize ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={gt`Minimize preview to chat`}
            onPress={onMinimize}
            className="h-9 flex-row items-center gap-1 rounded-full px-2.5 active:opacity-75"
            style={{ backgroundColor: surface }}
          >
            <SymbolView name="arrow.down.right.and.arrow.up.left" size={13} tintColor={fg} />
            <AppText className="font-t3-medium text-xs text-foreground">{gt`Chat`}</AppText>
          </Pressable>
        ) : null}
      </View>
    ) : undefined;

  return (
    // Full screen spans the Duo's rail, so it insets its own sides; the pane is inset already.
    <SafeAreaView
      edges={onMaximize ? [] : ["left", "right"]}
      style={{ flex: 1, backgroundColor: pageColor ?? themeVariables["--color-sheet-solid"] }}
    >
      <BrowserChrome
        scrollsUnderBar
        inPane={onMaximize !== undefined}
        holdExpanded={failed}
        bar={{
          url: current,
          editable: true,
          canGoBack,
          onClose: props.onClose,
          onBack: back,
          onReload: retry,
          onSubmit: open,
          onMaximize: onMaximize ? () => onMaximize(current) : undefined,
          pageColor,
          trailing: trailingControls,
        }}
      >
        {({ topInset, onScrollDirection }) => (
          <>
            {mode === "direct" ? (
              <DirectWebView
                key={`direct:${environmentId}`}
                ref={directWebView}
                url={directSourceUrl}
                backgroundColor={themeVariables["--color-sheet-solid"]}
                onNavigationChange={(next) => {
                  if (next.loading) setFailed(false);
                  setPage(next);
                  if (next.url) {
                    updateKeepAlivePreviewMeta({ url: next.url, title: next.title || undefined });
                  }
                }}
                onLoadError={(description) => {
                  setDebug(description);
                  setFailed(true);
                }}
              />
            ) : (
              <TunnelWebView
                key={`tunnel:${environmentId}`}
                ref={webView}
                className="flex-1"
                environmentId={environmentId}
                url={tunnelInitialUrl ?? initialBaseUrl}
                topInset={topInset}
                onNavigationChange={(next) => {
                  if (next.loading) setFailed(false);
                  setPage(next);
                  if (next.url) {
                    updateKeepAlivePreviewMeta({ url: next.url, title: next.title || undefined });
                  }
                }}
                onScrollDirection={onScrollDirection}
                onAccess={(available) => setDisconnected(!available)}
                onLoadError={(failure) => {
                  if (failure.unsupported) return setUnsupported(failure.description);
                  // A link to another port fails with that port's address, not the one typed earlier.
                  if (failure.url) setRequested(failure.url);
                  setDebug(failure.debug);
                  // Without a cause, a refused tunnel request reported through onAccess stands in.
                  if (failure.cause) setDisconnected(failure.cause === "environment");
                  setOutdated(failure.cause === "outdated");
                  setFailed(true);
                }}
              />
            )}
            {mode === "tunnel" && tunnelOff ? (
              <View
                className="absolute inset-0 items-center justify-center"
                style={{ backgroundColor: themeVariables["--color-sheet-solid"] }}
              >
                <View className="w-full max-w-md">
                  <EmptyState
                    variant="plain"
                    title={gt`${{ environment: environmentLabel }} doesn't share its localhost`}
                    detail={gt`The preview tunnel is off there, so its local servers only open in the streamed browser.`}
                    actionLabel={directHost !== null ? gt`Switch to Direct` : undefined}
                    onAction={directHost !== null ? toggleTransportMode : undefined}
                  />
                </View>
              </View>
            ) : mode === "tunnel" && unsupported !== null ? (
              <View
                className="absolute inset-0 items-center justify-center"
                style={{ backgroundColor: themeVariables["--color-sheet-solid"] }}
              >
                <View className="w-full max-w-md">
                  <EmptyState
                    variant="plain"
                    title={gt`This device can't open localhost pages`}
                    detail={gt`${{ reason: unsupported }} You can still use the streamed browser for this tab.`}
                    actionLabel={directHost !== null ? gt`Switch to Direct` : undefined}
                    onAction={directHost !== null ? toggleTransportMode : undefined}
                  />
                </View>
              </View>
            ) : failed ? (
              // Opaque, so the webview's own error page never shows through the sheet color.
              <View
                className="absolute inset-0 items-center justify-center"
                style={{ backgroundColor: themeVariables["--color-sheet-solid"] }}
              >
                <View className="w-full max-w-md">
                  <EmptyState
                    variant="plain"
                    title={
                      mode === "direct"
                        ? gt`Direct connection to ${{ host: hostOf(current) }} failed`
                        : outdated
                          ? gt`Update T3 Code on ${{ environment: environmentLabel }}`
                          : disconnected
                            ? gt`Not connected to ${{ environment: environmentLabel }}`
                            : gt`Can't reach ${{ host: hostOf(current) }}`
                    }
                    detail={
                      mode === "direct"
                        ? gt`The server may only listen on 127.0.0.1 or be blocked by the host firewall. Switch back to Tunnel to proxy through T3 Code.`
                        : outdated
                          ? gt`${{ environment: environmentLabel }} runs a version of T3 Code that can't open its localhost pages on this device. Update it there, then try again.`
                          : disconnected
                            ? gt`Pages on ${{ environment: environmentLabel }}’s localhost load through its connection. Try again once it reconnects.`
                            : gt`Nothing is listening on port ${{ port: portOf(current) }} on ${{ environment: environmentLabel }}. Start the server there, then try again.`
                    }
                    actionLabel={mode === "direct" ? gt`Switch to Tunnel` : gt`Try again`}
                    onAction={mode === "direct" ? toggleTransportMode : retry}
                  />
                  {debug ? (
                    <AppText
                      selectable
                      className="px-6 text-center font-mono text-xs text-foreground-muted"
                    >
                      {debug}
                    </AppText>
                  ) : null}
                </View>
              </View>
            ) : null}
          </>
        )}
      </BrowserChrome>
    </SafeAreaView>
  );
}

function portOf(value: string): string {
  try {
    const url = new URL(value);
    return url.port || (url.protocol === "https:" ? "443" : "80");
  } catch {
    return "?";
  }
}

function hostOf(value: string): string {
  try {
    return new URL(value).host;
  } catch {
    return value;
  }
}

// A route URL that is not a web address opens the preview empty, ready for one to be typed.
function forDevice(url: string): string {
  return localPreviewUrlForDevice(url) ?? "";
}

function normalizedOrNull(value: string): string | null {
  try {
    return normalizePreviewUrl(value);
  } catch {
    return null;
  }
}
