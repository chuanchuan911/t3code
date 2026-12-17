package expo.modules.t3agentnotifications

import android.content.ActivityNotFoundException
import android.content.Intent
import android.os.Build
import android.provider.Settings
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

class T3AgentNotificationsModule : Module() {
  override fun definition() = ModuleDefinition {
    Name("T3AgentNotifications")

    Function("configure") {
        deviceId: String,
        userId: String,
        scheme: String,
        ongoingEnabled: Boolean
      ->
      appContext.reactContext?.let {
        AgentNotifications.configure(it, deviceId, userId, scheme, ongoingEnabled)
      }
    }

    Function("clear") {
      appContext.reactContext?.let { AgentNotifications.clear(it) }
    }

    Function("showShowcaseActivity") { scheme: String, data: Map<String, String> ->
      appContext.reactContext?.let { AgentNotifications.showcase(it, scheme, data) }
    }

    Function("setThreadOnScreen") { path: String? ->
      AgentNotifications.setThreadOnScreen(path)
    }

    Function("postLocalAlert") {
        scheme: String,
        alertId: String,
        title: String,
        body: String,
        path: String?,
        group: String?,
        suppressWhenOnScreen: Boolean
      ->
      appContext.reactContext?.let {
        AgentNotifications.postLocalAlert(
          context = it,
          scheme = scheme,
          alertId = alertId,
          title = title,
          body = body,
          path = path,
          group = group,
          suppressWhenOnScreen = suppressWhenOnScreen
        )
      } ?: false
    }

    Function("updateLocalActivity") {
        scheme: String,
        data: Map<String, String>,
        active: Boolean,
        useForegroundService: Boolean
      ->
      appContext.reactContext?.let {
        AgentNotifications.updateLocalActivity(
          context = it,
          scheme = scheme,
          data = data,
          active = active,
          useForegroundService = useForegroundService
        )
      }
    }

    Function("clearLocalActivity") {
      appContext.reactContext?.let { AgentNotifications.clearLocalActivity(it) }
    }

    Function("openLiveUpdateSettings") {
      val context = appContext.reactContext
      if (context == null || Build.VERSION.SDK_INT < 36) {
        false
      } else {
        try {
          context.startActivity(
            Intent(Settings.ACTION_APP_NOTIFICATION_PROMOTION_SETTINGS)
              .putExtra(Settings.EXTRA_APP_PACKAGE, context.packageName)
              .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
          )
          true
        } catch (_: ActivityNotFoundException) {
          false
        }
      }
    }
  }
}
