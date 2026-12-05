package com.team0roboros.ble

import android.bluetooth.BluetoothManager
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.PowerManager
import android.provider.Settings
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

/**
 * JS face of the StreetPass-style Bluetooth service (BleService). The service does the work, with the
 * app open or closed; this module only configures it, starts/stops it and reports its status.
 */
class OroborosBleModule : Module() {
  private val context: Context
    get() = appContext.reactContext ?: throw IllegalStateException("React context lost")

  override fun definition() = ModuleDefinition {
    Name("OroborosBle")

    Function("isAvailable") {
      (context.getSystemService(Context.BLUETOOTH_SERVICE) as BluetoothManager?)?.adapter?.isEnabled == true
    }

    /** Save the config (token encrypted) and start / restart the background service. */
    Function("start") { apiUrl: String, token: String, rotateMin: Int ->
      if (!BleService.hasPermissions(context)) throw IllegalStateException("Bluetooth permission missing")
      BleStore(context).apply {
        this.apiUrl = apiUrl
        this.token = token
        this.rotateMin = rotateMin
        lastPostedId = null // a new token = maybe a new device: send the current id again
        enabled = true
      }
      BleService.start(context)
    }

    Function("stop") {
      BleStore(context).enabled = false
      context.stopService(Intent(context, BleService::class.java))
    }

    Function("status") {
      val now = System.currentTimeMillis()
      mapOf(
        "running" to BleService.running,
        "myId" to BleService.myId,
        "nearby" to BleService.nearby(now),
        "metToday" to BleService.metToday(now),
        "pending" to BleService.pendingCount,
        "lastSentAt" to BleService.lastSentAt.toDouble(),
        "error" to BleService.lastError,
      )
    }

    /** Samsung & co. kill background services unless the app is excluded from battery optimisation. */
    Function("ignoresBatteryOptimizations") {
      (context.getSystemService(Context.POWER_SERVICE) as PowerManager).isIgnoringBatteryOptimizations(context.packageName)
    }

    Function("openBatterySettings") {
      val intent = Intent(Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS, Uri.parse("package:${context.packageName}"))
        .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
      context.startActivity(intent)
    }
  }
}
