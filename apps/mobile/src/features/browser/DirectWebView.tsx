import type { RefObject } from "react";
import { WebView } from "react-native-webview";

import type { TunnelNavigation } from "./TunnelWebView";

export type DirectWebViewRef = WebView<object>;

export function DirectWebView(props: {
  readonly ref: RefObject<DirectWebViewRef | null>;
  readonly url: string;
  readonly backgroundColor: string;
  readonly onNavigationChange: (next: TunnelNavigation) => void;
  readonly onLoadError: (description: string) => void;
}) {
  return (
    <WebView<object>
      ref={props.ref}
      source={{ uri: props.url }}
      originWhitelist={["*"]}
      javaScriptEnabled
      domStorageEnabled
      mixedContentMode="always"
      allowsInlineMediaPlayback
      allowsBackForwardNavigationGestures
      style={{ flex: 1, backgroundColor: props.backgroundColor }}
      onNavigationStateChange={(nav) => {
        props.onNavigationChange({
          url: nav.url,
          title: nav.title,
          loading: nav.loading,
          canGoBack: nav.canGoBack,
          canGoForward: nav.canGoForward,
        });
      }}
      onError={(event) => {
        props.onLoadError(event.nativeEvent.description);
      }}
    />
  );
}
