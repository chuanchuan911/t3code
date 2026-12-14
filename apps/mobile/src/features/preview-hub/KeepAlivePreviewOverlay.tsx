import * as Option from "effect/Option";
import { useGT } from "gt-react-native";
import { Keyboard, Pressable, StyleSheet, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText } from "../../components/ui/AppText";
import { useHardwareBack } from "../../lib/backHandler";
import { usePreparedConnection } from "../../state/session";
import { LocalPreviewScreen } from "../browser/LocalPreviewRouteScreen";
import { DevicePreviewScreen } from "../devices/DevicePreviewRouteScreen";
import { useAppearancePreferences } from "../settings/appearance/AppearancePreferencesProvider";
import { extractDirectHost } from "./localPreviewTarget";
import {
  closeKeepAlivePreview,
  keepAlivePreviewLabel,
  minimizeKeepAlivePreview,
  restoreKeepAlivePreview,
  useKeepAlivePreviewState,
} from "./keepAlivePreviewStore";

export function KeepAlivePreviewOverlay() {
  const gt = useGT();
  const { session, minimized } = useKeepAlivePreviewState();
  const insets = useSafeAreaInsets();
  const { themeVariables } = useAppearancePreferences();

  const handleMinimize = () => {
    Keyboard.dismiss();
    minimizeKeepAlivePreview();
  };

  useHardwareBack(session !== null && !minimized, () => {
    handleMinimize();
    return true;
  });

  if (session === null) return null;

  const surface = themeVariables["--color-sheet-solid"];
  const fg = themeVariables["--color-foreground"];
  const border = themeVariables["--color-border"];
  const primary = themeVariables["--color-primary"];
  const label = keepAlivePreviewLabel(session, gt`Device`);

  return (
    <>
      <View
        collapsable={false}
        pointerEvents={minimized ? "none" : "auto"}
        accessibilityElementsHidden={minimized}
        importantForAccessibility={minimized ? "no-hide-descendants" : "auto"}
        style={[
          StyleSheet.absoluteFill,
          minimized
            ? {
                display: "none",
                zIndex: 0,
                elevation: 0,
              }
            : {
                display: "flex",
                zIndex: 100,
                elevation: 24,
              },
        ]}
      >
        <KeepAliveSessionHost session={session} minimized={minimized} onMinimize={handleMinimize} />
      </View>

      {minimized ? (
        <View
          pointerEvents="box-none"
          style={{
            position: "absolute",
            right: 12,
            top: Math.max(insets.top, 12) + 54,
            zIndex: 90,
            elevation: 16,
          }}
        >
          <View
            className="flex-row items-center rounded-full shadow-md shadow-black/25"
            style={{
              backgroundColor: surface,
              borderWidth: 1,
              borderColor: border,
            }}
          >
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={gt`Resume ${{ label }}`}
              onPress={restoreKeepAlivePreview}
              className="flex-row items-center gap-2 py-2 pl-3 pr-2 active:opacity-75"
              style={{ maxWidth: 224 }}
            >
              <View className="size-2 rounded-full bg-emerald-500" />
              <SymbolView
                name={session.kind === "device" ? "iphone" : "globe"}
                size={14}
                tintColor={primary}
              />
              <AppText
                numberOfLines={1}
                className="shrink font-t3-semibold text-xs text-foreground"
              >
                {label}
              </AppText>
            </Pressable>
            <View className="h-4 w-px" style={{ backgroundColor: border }} />
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={gt`Close live preview`}
              onPress={closeKeepAlivePreview}
              className="size-8 items-center justify-center rounded-full active:opacity-70"
            >
              <SymbolView name="xmark" size={12} tintColor={fg} />
            </Pressable>
          </View>
        </View>
      ) : null}
    </>
  );
}

function KeepAliveSessionHost(props: {
  readonly session: NonNullable<ReturnType<typeof useKeepAlivePreviewState>["session"]>;
  readonly minimized: boolean;
  readonly onMinimize: () => void;
}) {
  const { session, minimized, onMinimize } = props;
  const prepared = usePreparedConnection(session.environmentId);
  const httpBaseUrl = Option.isSome(prepared) ? prepared.value.httpBaseUrl : null;
  const directHost = extractDirectHost(httpBaseUrl);

  if (session.kind === "local") {
    return (
      <LocalPreviewScreen
        key={`local:${session.id}`}
        environmentId={session.environmentId}
        url={session.initialUrl}
        initialMode={session.mode}
        directHost={session.directHost ?? directHost}
        onClose={closeKeepAlivePreview}
        onMinimize={onMinimize}
      />
    );
  }

  return (
    <DevicePreviewScreen
      key={`device:${session.id}`}
      environmentId={session.environmentId}
      threadId={session.threadId}
      initialDeviceKey={session.deviceKey}
      focusedOverride={!minimized}
      onClose={closeKeepAlivePreview}
      onMinimize={onMinimize}
    />
  );
}
