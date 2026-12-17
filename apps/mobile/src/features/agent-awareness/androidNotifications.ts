import Constants from "expo-constants";
import { requireOptionalNativeModule } from "expo";
import { Linking, Platform } from "react-native";

interface AndroidAgentNotifications {
  configure(deviceId: string, userId: string, scheme: string, ongoingEnabled: boolean): void;
  clear(): void;
  setThreadOnScreen?(path: string | null): void;
  openLiveUpdateSettings?(): boolean;
  showShowcaseActivity?(scheme: string, data: Record<string, string>): void;
  postLocalAlert?(
    scheme: string,
    alertId: string,
    title: string,
    body: string,
    path: string | null,
    group: string | null,
    suppressWhenOnScreen: boolean,
  ): boolean;
  updateLocalActivity?(
    scheme: string,
    data: Record<string, string>,
    active: boolean,
    useForegroundService: boolean,
  ): void;
  clearLocalActivity?(): void;
}

const native =
  Platform.OS === "android"
    ? requireOptionalNativeModule<AndroidAgentNotifications>("T3AgentNotifications")
    : null;

export function supportsAndroidAgentNotifications(): boolean {
  return typeof native?.configure === "function" && typeof native?.clear === "function";
}

function appScheme(): string {
  const scheme = Constants.expoConfig?.scheme;
  return (Array.isArray(scheme) ? scheme[0] : scheme) ?? "t3code";
}

export function configureAndroidAgentNotifications(
  deviceId: string,
  userId: string,
  ongoingEnabled: boolean,
): void {
  native?.configure?.(deviceId, userId, appScheme(), ongoingEnabled);
}

export function showAndroidShowcaseAgentActivity(data: Record<string, string>): boolean {
  if (!native?.showShowcaseActivity) return false;
  native.showShowcaseActivity(appScheme(), data);
  return true;
}

export function clearAndroidAgentNotifications(): void {
  native?.clear?.();
}

export function setAndroidThreadOnScreen(path: string | null): void {
  native?.setThreadOnScreen?.(path);
}

export function postAndroidLocalAgentAlert(input: {
  readonly alertId: string;
  readonly title: string;
  readonly body: string;
  readonly path: string | null;
  readonly group: string | null;
  readonly suppressWhenOnScreen?: boolean;
}): boolean {
  if (!native?.postLocalAlert) return false;
  return native.postLocalAlert(
    appScheme(),
    input.alertId,
    input.title,
    input.body,
    input.path,
    input.group,
    input.suppressWhenOnScreen ?? true,
  );
}

export function updateAndroidLocalAgentActivity(input: {
  readonly data: Record<string, string>;
  readonly active: boolean;
  readonly useForegroundService: boolean;
}): void {
  native?.updateLocalActivity?.(appScheme(), input.data, input.active, input.useForegroundService);
}

export function clearAndroidLocalAgentActivity(): void {
  native?.clearLocalActivity?.();
}

export function supportsAndroidLiveUpdateSettings(): boolean {
  return Platform.OS === "android" && Number(Platform.Version) >= 36;
}

export async function openAndroidLiveUpdateSettings(): Promise<void> {
  if (!native?.openLiveUpdateSettings?.()) {
    await Linking.openSettings();
  }
}
