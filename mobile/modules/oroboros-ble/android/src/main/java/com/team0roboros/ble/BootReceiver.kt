package com.team0roboros.ble

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent

/** After a reboot or an app update: start the Bluetooth service again if the user had it on. */
class BootReceiver : BroadcastReceiver() {
  override fun onReceive(context: Context, intent: Intent) {
    if (intent.action != Intent.ACTION_BOOT_COMPLETED && intent.action != Intent.ACTION_MY_PACKAGE_REPLACED) return
    if (BleStore(context).enabled && BleService.hasPermissions(context)) runCatching { BleService.start(context) }
  }
}
