import { useNavigation, type StaticScreenProps } from "@react-navigation/native";
import {
  DEFAULT_SERVER_SETTINGS,
  DeviceId,
  EnvironmentId,
  ThreadId,
  type DeviceSummary,
  type DiscoveredLocalServer,
} from "@t3tools/contracts";
import { resolveProjectScripts } from "@t3tools/shared/projectScripts";
import * as Cause from "effect/Cause";
import * as Option from "effect/Option";
import { useGT } from "gt-react-native";
import { useEffect, useState } from "react";
import { Pressable, ScrollView, TextInput, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { AppActivityIndicator } from "../../components/ui/AppActivityIndicator";
import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText } from "../../components/ui/AppText";
import * as Dialog from "../../components/ui/Dialog";
import { ScreenContent } from "../../components/ui/ScreenContent";
import { SheetHeader } from "../../components/ui/SheetHeader";
import { deviceEnvironment } from "../../state/device";
import { useProject, useThreadShell } from "../../state/entities";
import { previewEnvironment, useThreadServerBrowserTabs } from "../../state/preview";
import { useEnvironmentQuery } from "../../state/query";
import { usePreparedConnection } from "../../state/session";
import { useAtomCommand } from "../../state/use-atom-command";
import { useRemoteEnvironmentRuntime } from "../../state/use-remote-environment-registry";
import { browserTabTitle, browserTabUrl } from "../browser/browserTabs";
import { useAppearancePreferences } from "../settings/appearance/AppearancePreferencesProvider";
import { useOpenThreadInspector } from "../threads/thread-inspector-navigation";
import {
  closeKeepAlivePreview,
  keepAlivePreviewLabel,
  openKeepAlivePreview,
  restoreKeepAlivePreview,
  useKeepAlivePreviewState,
  type LocalPreviewTransportMode,
} from "./keepAlivePreviewStore";
import {
  extractDirectHost,
  normalizeQuickPreviewInput,
  toDirectHostUrl,
} from "./localPreviewTarget";
import { loadRecentPreviewUrls, recordRecentPreviewUrl } from "./recentPreviewUrls";
import { useMobileDiscoveredServers } from "./useDiscoveredPorts";

type PreviewHubRouteProps = StaticScreenProps<{
  readonly environmentId: string;
  readonly threadId: string;
}>;

export function ThreadPreviewHubSheet({ route }: PreviewHubRouteProps) {
  const gt = useGT();
  const navigation = useNavigation();
  const insets = useSafeAreaInsets();
  const { themeVariables } = useAppearancePreferences();
  const openInspector = useOpenThreadInspector();
  const keepAlive = useKeepAlivePreviewState();

  const environmentId = EnvironmentId.make(route.params.environmentId);
  const threadId = ThreadId.make(route.params.threadId);
  const thread = useThreadShell({ environmentId, threadId });
  const project = useProject(thread ? { environmentId, projectId: thread.projectId } : null);
  const runtime = useRemoteEnvironmentRuntime(environmentId);
  const prepared = usePreparedConnection(environmentId);
  const httpBaseUrl = Option.isSome(prepared) ? prepared.value.httpBaseUrl : null;
  const directHost = extractDirectHost(httpBaseUrl);

  const projectPreviewUrls = (() => {
    if (!project) return [];
    const scripts = resolveProjectScripts(
      runtime?.serverConfig?.settings ?? DEFAULT_SERVER_SETTINGS,
      project,
    );
    const urls: string[] = [];
    for (const script of scripts) {
      if (script.previewUrl && !urls.includes(script.previewUrl)) {
        urls.push(script.previewUrl);
      }
    }
    return urls;
  })();

  const {
    threadServers,
    otherServers,
    loading: serversLoading,
    refresh: refreshServers,
  } = useMobileDiscoveredServers({
    environmentId,
    threadId,
    configuredUrls: projectPreviewUrls,
  });
  const stopServerCommand = useAtomCommand(previewEnvironment.stopLocalServer, {
    label: "stop local server",
  });
  const [stoppingPort, setStoppingPort] = useState<number | null>(null);

  const [urlInput, setUrlInput] = useState("");
  const [recentUrls, setRecentUrls] = useState<ReadonlyArray<string>>([]);

  const serverBrowserEnabled =
    runtime?.serverConfig?.environment.capabilities.serverBrowser === true;
  const { tabs: serverBrowserTabs } = useThreadServerBrowserTabs({
    environmentId,
    threadId,
    enabled: serverBrowserEnabled,
  });

  const deviceState = useEnvironmentQuery(deviceEnvironment.state({ environmentId, input: {} }));
  const listDevicesCommand = useAtomCommand(deviceEnvironment.list, { reportFailure: false });
  const openDeviceCommand = useAtomCommand(deviceEnvironment.open, { reportFailure: false });
  const [openingDeviceId, setOpeningDeviceId] = useState<string | null>(null);
  const [refreshingDevices, setRefreshingDevices] = useState(false);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- loads persisted quick-open preview history on mount
  useEffect(() => {
    let active = true;
    void loadRecentPreviewUrls().then((urls) => {
      if (active) setRecentUrls(urls);
    });
    return () => {
      active = false;
    };
  }, []);

  const closeSheet = () => {
    if (navigation.canGoBack()) navigation.goBack();
  };

  const launchLocalPreview = (
    rawUrl: string,
    mode: LocalPreviewTransportMode = "tunnel",
    title?: string,
  ) => {
    const normalized = normalizeQuickPreviewInput(rawUrl);
    if (!normalized) {
      Dialog.alert(
        gt`Invalid address`,
        gt`Enter a port number (such as 5173) or a full http/https URL.`,
      );
      return;
    }
    void recordRecentPreviewUrl(normalized).then(setRecentUrls);

    const effectiveMode: LocalPreviewTransportMode =
      mode === "direct" && directHost !== null ? "direct" : "tunnel";
    const effectiveUrl =
      effectiveMode === "direct" && directHost !== null
        ? (toDirectHostUrl(normalized, directHost) ?? normalized)
        : normalized;
    const source = { environmentId: String(environmentId), threadId: String(threadId) };

    if (
      openInspector(source, {
        type: "localPreview",
        ...source,
        url: effectiveUrl,
      })
    ) {
      closeSheet();
      return;
    }

    closeSheet();
    openKeepAlivePreview(
      {
        kind: "local",
        environmentId,
        threadId,
        url: normalized,
        mode: effectiveMode,
        directHost,
        title,
      },
      { reuseMatchingOrigin: true },
    );
  };

  const launchDevice = async (device: DeviceSummary) => {
    if (openingDeviceId !== null) return;
    const sessions = deviceState.data?.sessions ?? [];
    const existing = sessions.find(
      (session) =>
        session.threadId === threadId &&
        session.hostId === device.hostId &&
        session.deviceId === device.id,
    );
    const deviceKey = JSON.stringify([device.hostId, device.id]);

    if (!existing) {
      setOpeningDeviceId(device.id);
      const result = await openDeviceCommand({
        environmentId,
        input: {
          threadId,
          hostId: device.hostId,
          deviceId: DeviceId.make(device.id),
          platform: device.platform,
          boot: true,
        },
      });
      setOpeningDeviceId(null);
      if (result._tag === "Failure") {
        Dialog.alert(gt`Could not open device`, String(Cause.squash(result.cause)));
        return;
      }
    }

    const source = { environmentId: String(environmentId), threadId: String(threadId) };
    if (openInspector(source, { type: "device", ...source, deviceKey })) {
      closeSheet();
      return;
    }
    closeSheet();
    openKeepAlivePreview(
      {
        kind: "device",
        environmentId,
        threadId,
        deviceKey,
        deviceName: device.name,
      },
      { reuseMatchingOrigin: true },
    );
  };

  const handleRefreshDevices = async () => {
    setRefreshingDevices(true);
    await listDevicesCommand({ environmentId, input: {} });
    deviceState.refresh();
    setRefreshingDevices(false);
  };

  const handleStopServer = async (server: DiscoveredLocalServer) => {
    if (server.pid === null || stoppingPort !== null) return;
    setStoppingPort(server.port);
    await stopServerCommand({
      environmentId,
      input: { pid: server.pid, port: server.port },
    });
    setStoppingPort(null);
    refreshServers();
  };

  const surface = themeVariables["--color-card"];
  const border = themeVariables["--color-border"];
  const fg = themeVariables["--color-foreground"];
  const muted = themeVariables["--color-foreground-muted"];
  const primary = themeVariables["--color-primary"];
  const primaryFg = themeVariables["--color-primary-foreground"];

  const devices = deviceState.data?.devices ?? [];
  const activeSessions = deviceState.data?.sessions ?? [];
  const environmentLabel = runtime?.serverConfig?.environment.label ?? gt`Environment`;
  const hasMinimizedActiveSession = keepAlive.session !== null && keepAlive.minimized;

  const renderServerRow = (server: DiscoveredLocalServer, index: number, total: number) => {
    const label = server.processName || `localhost:${server.port}`;
    const isStopping = stoppingPort === server.port;
    const isDirectSupported = directHost !== null;

    return (
      <View
        key={`${server.pid ?? "cfg"}:${server.port}:${server.url}`}
        className="flex-row items-center gap-2.5 px-3.5 py-2.5"
        style={index < total - 1 ? { borderBottomWidth: 1, borderBottomColor: border } : undefined}
      >
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={gt`Open port ${{ port: String(server.port) }} via tunnel`}
          onPress={() => launchLocalPreview(server.url, "tunnel", `localhost:${server.port}`)}
          className="flex-1 flex-row items-center gap-2.5 active:opacity-75"
        >
          <View className="rounded-lg px-2 py-1" style={{ backgroundColor: `${primary}1A` }}>
            <AppText className="font-mono text-xs font-t3-semibold" style={{ color: primary }}>
              :{server.port}
            </AppText>
          </View>
          <View className="min-w-0 flex-1">
            <AppText numberOfLines={1} className="font-t3-medium text-sm text-foreground">
              {label}
            </AppText>
            <AppText numberOfLines={1} className="font-mono text-xs text-foreground-muted">
              {server.url}
            </AppText>
          </View>
        </Pressable>

        {isDirectSupported ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={gt`Open port ${{ port: String(server.port) }} directly`}
            onPress={() => launchLocalPreview(server.url, "direct", `${directHost}:${server.port}`)}
            className="rounded-full px-2.5 py-1.5 active:opacity-75"
            style={{ backgroundColor: `${primary}1A` }}
          >
            <AppText className="font-t3-semibold text-xs" style={{ color: primary }}>
              {gt`Direct`}
            </AppText>
          </Pressable>
        ) : null}

        {server.pid !== null ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={gt`Stop server on port ${{ port: String(server.port) }}`}
            disabled={isStopping}
            onPress={() => void handleStopServer(server)}
            className="size-8 items-center justify-center rounded-full active:opacity-70"
          >
            {isStopping ? (
              <AppActivityIndicator size="small" />
            ) : (
              <SymbolView name="stop.fill" size={12} tintColor={muted} />
            )}
          </Pressable>
        ) : null}
      </View>
    );
  };

  return (
    <ScreenContent surface="sheet">
      <SheetHeader
        title={gt`Preview Hub`}
        subtitle={
          directHost !== null
            ? gt`${{ environment: environmentLabel }} · Direct (${{ host: directHost }})`
            : environmentLabel
        }
        onClose={closeSheet}
      />
      <ScrollView
        contentContainerStyle={{
          paddingHorizontal: 16,
          paddingTop: 12,
          paddingBottom: Math.max(insets.bottom, 24) + 16,
          gap: 18,
        }}
        keyboardShouldPersistTaps="handled"
      >
        {/* Active Keep-Alive Resume Banner */}
        {hasMinimizedActiveSession && keepAlive.session ? (
          <View
            className="flex-row items-center gap-3 rounded-2xl p-3"
            style={{
              backgroundColor: `${primary}14`,
              borderWidth: 1,
              borderColor: `${primary}44`,
            }}
          >
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={gt`Resume active preview`}
              onPress={() => {
                closeSheet();
                restoreKeepAlivePreview();
              }}
              className="min-w-0 flex-1 flex-row items-center gap-2.5 active:opacity-75"
            >
              <View className="size-2.5 rounded-full bg-emerald-500" />
              <View className="min-w-0 flex-1">
                <AppText numberOfLines={1} className="font-t3-semibold text-sm text-foreground">
                  {keepAlivePreviewLabel(keepAlive.session, gt`Device`)}
                </AppText>
                <AppText numberOfLines={1} className="text-xs text-foreground-muted">
                  {keepAlive.session.kind === "local"
                    ? keepAlive.session.url
                    : gt`Live device session`}
                </AppText>
              </View>
              <View className="rounded-full px-3 py-1.5" style={{ backgroundColor: primary }}>
                <AppText className="font-t3-semibold text-xs" style={{ color: primaryFg }}>
                  {gt`Resume`}
                </AppText>
              </View>
            </Pressable>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={gt`Close live preview`}
              onPress={closeKeepAlivePreview}
              className="size-8 items-center justify-center rounded-full active:opacity-70"
            >
              <SymbolView name="xmark" size={13} tintColor={muted} />
            </Pressable>
          </View>
        ) : null}

        {/* Quick Open URL / Port */}
        <View className="gap-2">
          <AppText className="px-1 font-t3-semibold text-xs uppercase tracking-wider text-foreground-muted">
            {gt`Quick Open`}
          </AppText>
          <View
            className="gap-2.5 rounded-2xl p-3"
            style={{ backgroundColor: surface, borderWidth: 1, borderColor: border }}
          >
            <View className="flex-row items-center gap-2">
              <TextInput
                value={urlInput}
                onChangeText={setUrlInput}
                placeholder={gt`Port (5173) or http://localhost:3000`}
                placeholderTextColor={muted}
                autoCapitalize="none"
                autoCorrect={false}
                keyboardType="url"
                returnKeyType="go"
                onSubmitEditing={() => launchLocalPreview(urlInput, "tunnel")}
                className="flex-1 rounded-xl px-3 py-2 font-mono text-sm text-foreground"
                style={{ borderWidth: 1, borderColor: border }}
              />
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={gt`Open via tunnel`}
                onPress={() => launchLocalPreview(urlInput, "tunnel")}
                className="rounded-xl px-3 py-2.5 active:opacity-75"
                style={{ backgroundColor: primary }}
              >
                <AppText className="font-t3-semibold text-xs" style={{ color: primaryFg }}>
                  {gt`Tunnel`}
                </AppText>
              </Pressable>
              {directHost !== null ? (
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={gt`Open directly`}
                  onPress={() => launchLocalPreview(urlInput, "direct")}
                  className="rounded-xl px-3 py-2.5 active:opacity-75"
                  style={{ borderWidth: 1, borderColor: border }}
                >
                  <AppText className="font-t3-semibold text-xs text-foreground">
                    {gt`Direct`}
                  </AppText>
                </Pressable>
              ) : null}
            </View>

            {projectPreviewUrls.length > 0 || recentUrls.length > 0 ? (
              <ScrollView horizontal showsHorizontalScrollIndicator={false}>
                <View className="flex-row items-center gap-1.5">
                  {projectPreviewUrls.map((url) => (
                    <Pressable
                      key={`proj:${url}`}
                      onPress={() => launchLocalPreview(url, "tunnel")}
                      className="rounded-full px-2.5 py-1 active:opacity-75"
                      style={{ backgroundColor: `${primary}1A` }}
                    >
                      <AppText className="font-mono text-xs" style={{ color: primary }}>
                        {shortHostLabel(url)}
                      </AppText>
                    </Pressable>
                  ))}
                  {recentUrls
                    .filter((url) => !projectPreviewUrls.includes(url))
                    .map((url) => (
                      <Pressable
                        key={`recent:${url}`}
                        onPress={() => launchLocalPreview(url, "tunnel")}
                        className="rounded-full px-2.5 py-1 active:opacity-75"
                        style={{ borderWidth: 1, borderColor: border }}
                      >
                        <AppText className="font-mono text-xs text-foreground-muted">
                          {shortHostLabel(url)}
                        </AppText>
                      </Pressable>
                    ))}
                </View>
              </ScrollView>
            ) : null}
          </View>
        </View>

        {/* Discovered Local Servers */}
        <View className="gap-2">
          <View className="flex-row items-center justify-between px-1">
            <AppText className="font-t3-semibold text-xs uppercase tracking-wider text-foreground-muted">
              {gt`Local Servers`}
            </AppText>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={gt`Refresh local servers`}
              onPress={refreshServers}
              className="flex-row items-center gap-1 active:opacity-70"
            >
              {serversLoading ? (
                <AppActivityIndicator size="small" />
              ) : (
                <SymbolView name="arrow.clockwise" size={12} tintColor={muted} />
              )}
              <AppText className="text-xs text-foreground-muted">{gt`Refresh`}</AppText>
            </Pressable>
          </View>

          {threadServers.length === 0 && otherServers.length === 0 ? (
            <View
              className="rounded-2xl px-4 py-3.5"
              style={{ backgroundColor: surface, borderWidth: 1, borderColor: border }}
            >
              <AppText className="text-xs text-foreground-muted">
                {serversLoading
                  ? gt`Scanning listening dev servers…`
                  : gt`No local dev servers detected yet. Start a dev server or enter a port above.`}
              </AppText>
            </View>
          ) : (
            <View className="gap-2.5">
              {threadServers.length > 0 ? (
                <View
                  className="overflow-hidden rounded-2xl"
                  style={{ backgroundColor: surface, borderWidth: 1, borderColor: border }}
                >
                  <View
                    className="px-3.5 py-1.5"
                    style={{ borderBottomWidth: 1, borderBottomColor: border }}
                  >
                    <AppText className="font-t3-medium text-[11px] text-foreground-muted">
                      {gt`Started in this thread`}
                    </AppText>
                  </View>
                  {threadServers.map((server, idx) =>
                    renderServerRow(server, idx, threadServers.length),
                  )}
                </View>
              ) : null}

              {otherServers.length > 0 ? (
                <View
                  className="overflow-hidden rounded-2xl"
                  style={{ backgroundColor: surface, borderWidth: 1, borderColor: border }}
                >
                  {threadServers.length > 0 ? (
                    <View
                      className="px-3.5 py-1.5"
                      style={{ borderBottomWidth: 1, borderBottomColor: border }}
                    >
                      <AppText className="font-t3-medium text-[11px] text-foreground-muted">
                        {gt`Other listening ports`}
                      </AppText>
                    </View>
                  ) : null}
                  {otherServers.map((server, idx) =>
                    renderServerRow(server, idx, otherServers.length),
                  )}
                </View>
              ) : null}
            </View>
          )}
        </View>

        {/* Devices & Emulators */}
        <View className="gap-2">
          <View className="flex-row items-center justify-between px-1">
            <AppText className="font-t3-semibold text-xs uppercase tracking-wider text-foreground-muted">
              {gt`Devices & Emulators`}
            </AppText>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={gt`Scan devices`}
              onPress={() => void handleRefreshDevices()}
              className="flex-row items-center gap-1 active:opacity-70"
            >
              {refreshingDevices ? (
                <AppActivityIndicator size="small" />
              ) : (
                <SymbolView name="arrow.clockwise" size={12} tintColor={muted} />
              )}
              <AppText className="text-xs text-foreground-muted">{gt`Scan`}</AppText>
            </Pressable>
          </View>

          {devices.length === 0 ? (
            <View
              className="rounded-2xl px-4 py-3.5"
              style={{ backgroundColor: surface, borderWidth: 1, borderColor: border }}
            >
              <AppText className="text-xs text-foreground-muted">
                {gt`No emulators or simulators loaded yet. Tap Scan to query connected device hosts.`}
              </AppText>
            </View>
          ) : (
            <View
              className="overflow-hidden rounded-2xl"
              style={{ backgroundColor: surface, borderWidth: 1, borderColor: border }}
            >
              {devices.map((device, idx) => {
                const isOpening = openingDeviceId === device.id;
                const isOpenInThread = activeSessions.some(
                  (session) =>
                    session.threadId === threadId &&
                    session.hostId === device.hostId &&
                    session.deviceId === device.id,
                );
                return (
                  <Pressable
                    key={`${device.hostId}:${device.id}`}
                    accessibilityRole="button"
                    accessibilityLabel={gt`Open ${{ device: device.name }}`}
                    disabled={openingDeviceId !== null}
                    onPress={() => void launchDevice(device)}
                    className="flex-row items-center gap-3 px-3.5 py-2.5 active:opacity-75"
                    style={
                      idx < devices.length - 1
                        ? { borderBottomWidth: 1, borderBottomColor: border }
                        : undefined
                    }
                  >
                    <SymbolView
                      name="iphone"
                      size={16}
                      tintColor={device.booted ? primary : muted}
                    />
                    <View className="min-w-0 flex-1">
                      <AppText numberOfLines={1} className="font-t3-medium text-sm text-foreground">
                        {device.name}
                      </AppText>
                      <AppText numberOfLines={1} className="text-xs text-foreground-muted">
                        {device.platform === "ios" ? "iOS" : "Android"}
                        {device.version &&
                        device.version.trim().toLowerCase() !==
                          (device.platform === "ios" ? "ios" : "android")
                          ? ` · ${device.version}`
                          : ""}
                        {device.booted ? ` · ${gt`Running`}` : ""}
                        {isOpenInThread ? ` · ${gt`Attached`}` : ""}
                      </AppText>
                    </View>
                    {isOpening ? (
                      <AppActivityIndicator size="small" />
                    ) : (
                      <SymbolView name="chevron.right" size={13} tintColor={muted} />
                    )}
                  </Pressable>
                );
              })}
            </View>
          )}
        </View>

        {/* Server Browser Tabs */}
        {serverBrowserTabs.length > 0 ? (
          <View className="gap-2">
            <AppText className="px-1 font-t3-semibold text-xs uppercase tracking-wider text-foreground-muted">
              {gt`Server Browser`}
            </AppText>
            <View
              className="overflow-hidden rounded-2xl"
              style={{ backgroundColor: surface, borderWidth: 1, borderColor: border }}
            >
              {serverBrowserTabs.map((tab, idx) => {
                const tabTitle = browserTabTitle(tab);
                const tabUrl = browserTabUrl(tab);
                return (
                  <View
                    key={tab.tabId}
                    className="flex-row items-center gap-2.5 px-3.5 py-2.5"
                    style={
                      idx < serverBrowserTabs.length - 1
                        ? { borderBottomWidth: 1, borderBottomColor: border }
                        : undefined
                    }
                  >
                    <Pressable
                      accessibilityRole="button"
                      accessibilityLabel={gt`Open ${{ title: tabTitle }} in streamed browser`}
                      onPress={() => {
                        const source = {
                          environmentId: String(environmentId),
                          threadId: String(threadId),
                        };
                        closeSheet();
                        navigation.navigate("ThreadBrowserPreview", source);
                      }}
                      className="min-w-0 flex-1 flex-row items-center gap-2.5 active:opacity-75"
                    >
                      <SymbolView name="globe" size={15} tintColor={fg} />
                      <View className="min-w-0 flex-1">
                        <AppText
                          numberOfLines={1}
                          className="font-t3-medium text-sm text-foreground"
                        >
                          {tabTitle}
                        </AppText>
                        {tabUrl ? (
                          <AppText
                            numberOfLines={1}
                            className="font-mono text-xs text-foreground-muted"
                          >
                            {tabUrl}
                          </AppText>
                        ) : null}
                      </View>
                    </Pressable>
                    {tabUrl ? (
                      <Pressable
                        accessibilityRole="button"
                        accessibilityLabel={gt`Open ${{ title: tabTitle }} natively`}
                        onPress={() => launchLocalPreview(tabUrl, "tunnel", tabTitle)}
                        className="rounded-full px-2.5 py-1.5 active:opacity-75"
                        style={{ backgroundColor: `${primary}1A` }}
                      >
                        <AppText className="font-t3-semibold text-xs" style={{ color: primary }}>
                          {gt`Native`}
                        </AppText>
                      </Pressable>
                    ) : null}
                  </View>
                );
              })}
            </View>
          </View>
        ) : null}
      </ScrollView>
    </ScreenContent>
  );
}

function shortHostLabel(raw: string): string {
  try {
    const parsed = new URL(raw);
    return parsed.pathname && parsed.pathname !== "/"
      ? `${parsed.host}${parsed.pathname}`
      : parsed.host;
  } catch {
    return raw;
  }
}
