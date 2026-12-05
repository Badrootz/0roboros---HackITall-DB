package com.team0roboros.ble

import android.bluetooth.BluetoothManager
import android.content.Context
import android.content.Intent
import android.hardware.Sensor
import android.hardware.SensorEvent
import android.hardware.SensorEventListener
import android.hardware.SensorManager
import android.net.Uri
import android.os.Handler
import android.os.Looper
import android.os.PowerManager
import android.provider.Settings
import java.security.MessageDigest
import expo.modules.kotlin.Promise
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

    /**
     * Steps since the last reboot from the hardware step counter (counted by the phone even with the app
     * closed, almost no battery). null = no sensor, no ACTIVITY_RECOGNITION permission, or no answer in 3 s.
     */
    AsyncFunction("stepCounter") { promise: Promise ->
      val sm = context.getSystemService(Context.SENSOR_SERVICE) as SensorManager
      val sensor = sm.getDefaultSensor(Sensor.TYPE_STEP_COUNTER)
      if (sensor == null) return@AsyncFunction promise.resolve(null)
      val main = Handler(Looper.getMainLooper())
      var done = false
      lateinit var listener: SensorEventListener
      val finish = { value: Double? ->
        if (!done) {
          done = true
          sm.unregisterListener(listener)
          promise.resolve(value)
        }
      }
      listener = object : SensorEventListener {
        override fun onSensorChanged(e: SensorEvent) {
          finish(e.values[0].toDouble()) // delivered on `main` (registered with that handler)
        }
        override fun onAccuracyChanged(s: Sensor?, a: Int) {}
      }
      val ok = runCatching { sm.registerListener(listener, sensor, SensorManager.SENSOR_DELAY_NORMAL, main) }.getOrDefault(false)
      if (!ok) return@AsyncFunction promise.resolve(null)
      main.postDelayed({ finish(null) }, 3_000)
    }

    /**
     * Q18 re-link after reinstall: hex sha256(ANDROID_ID + salt). ANDROID_ID stays the same across reinstalls
     * of an app signed with the same key, so the backend gives this phone back its device + history.
     * Only this hash leaves the phone (the backend stores a keyed hash of it). null if Android has no id.
     */
    Function("hardwareId") { salt: String ->
      val androidId = Settings.Secure.getString(context.contentResolver, Settings.Secure.ANDROID_ID)
      if (androidId.isNullOrEmpty()) null
      else MessageDigest.getInstance("SHA-256").digest((androidId + salt).toByteArray()).toHex()
    }

    Function("openBatterySettings") {
      val intent = Intent(Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS, Uri.parse("package:${context.packageName}"))
        .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
      context.startActivity(intent)
    }
  }
}
