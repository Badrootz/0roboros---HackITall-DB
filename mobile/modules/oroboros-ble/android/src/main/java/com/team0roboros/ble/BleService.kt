package com.team0roboros.ble

import android.Manifest
import android.annotation.SuppressLint
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.bluetooth.BluetoothAdapter
import android.bluetooth.BluetoothManager
import android.bluetooth.le.AdvertiseCallback
import android.bluetooth.le.AdvertiseData
import android.bluetooth.le.AdvertiseSettings
import android.bluetooth.le.ScanCallback
import android.bluetooth.le.ScanFilter
import android.bluetooth.le.ScanResult
import android.bluetooth.le.ScanSettings
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.content.pm.ServiceInfo
import android.os.Build
import android.os.Handler
import android.os.HandlerThread
import android.os.IBinder
import android.os.ParcelUuid
import org.json.JSONArray
import org.json.JSONObject
import java.net.HttpURLConnection
import java.net.URL
import java.util.Calendar
import java.util.UUID
import java.util.concurrent.ConcurrentHashMap

/**
 * StreetPass-style proximity, running with the app closed (foreground service, notification "0roboros active").
 *
 * - Advertises the current rotating id (BleStore.currentId) as service data under our UUID, scans for the same.
 * - Every interval: new id on air, fresh scan (Android silently throttles scans that run > 30 min).
 * - Talks to the backend itself (docs/API.md, signals endpoints): each new id once → rotating-id,
 *   contacts in batches every FLUSH_MS → ble. No internet → contacts are kept and sent later.
 *
 * Legacy advertising allows 31 bytes: flags 3 + service data (2 + 16-byte UUID + 8-byte id) = 29.
 * Phones that only advertise the UUID (e.g. nRF Connect on an iPhone) are reported as "a_<address>".
 * All BLE + network work runs on one background thread (`handler`).
 */
class BleService : Service() {
  private lateinit var store: BleStore
  private lateinit var thread: HandlerThread
  private lateinit var handler: Handler
  private val serviceUuid = ParcelUuid(UUID.fromString(SERVICE_UUID))
  private var advertiseCallback: AdvertiseCallback? = null
  private var scanCallback: ScanCallback? = null
  private var onAir: String? = null // id being advertised; null = (re)start the radio on the next step
  private val pending = HashMap<String, BleStore.Contact>() // handler thread only
  private var lastFlush = 0L

  private val tick = object : Runnable {
    override fun run() {
      runCatching { step() }.onFailure { lastError = it.message ?: it.javaClass.simpleName }
      handler.postDelayed(this, TICK_MS)
    }
  }

  override fun onBind(intent: Intent?): IBinder? = null

  override fun onCreate() {
    super.onCreate()
    store = BleStore(this)
    thread = HandlerThread("oroboros-ble").apply { start() }
    handler = Handler(thread.looper)
    handler.post { pending.putAll(store.loadPending()) }
  }

  override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
    if (!startInForeground()) {
      stopSelf()
      return START_NOT_STICKY
    }
    running = true
    handler.removeCallbacks(tick)
    handler.post {
      stopRadio() // config may have changed (new token / URL): restart cleanly
      tick.run()
    }
    return START_STICKY // Android restarts it if it kills the process
  }

  override fun onDestroy() {
    running = false
    myId = null
    handler.removeCallbacks(tick)
    handler.post {
      stopRadio()
      store.savePending(pending)
    }
    thread.quitSafely()
    super.onDestroy()
  }

  // ---- the loop ----

  private fun step() {
    val now = System.currentTimeMillis()
    seen.entries.removeIf { now - it.value > DAY_MS }
    val adapter = adapter()
    if (adapter == null || !adapter.isEnabled) {
      stopRadio()
      lastError = "Bluetooth is off"
      notifyStatus("Bluetooth is off — turn it on to meet people")
      return
    }
    val (id, validFrom) = store.currentId(now)
    if (id != onAir) {
      stopRadio()
      startAdvertising(id)
      startScanning()
      onAir = id
      myId = "r_$id"
    }
    val rid = "r_$id"
    if (store.lastPostedId != rid &&
      post("/api/signals/rotating-id", JSONObject().put("rotating_id", rid).put("valid_from", iso(validFrom)))
    ) {
      store.lastPostedId = rid
    }
    if (pending.isNotEmpty() && (now - lastFlush >= FLUSH_MS || pending.size >= MAX_BATCH)) flush(now)
    store.savePending(pending)
    pendingCount = pending.size
    notifyStatus("Meeting people nearby · ${nearby(now)} now · ${metToday(now)} today")
  }

  private fun record(peerId: String, rssi: Int) {
    val now = System.currentTimeMillis()
    val isNew = seen.put(peerId, now) == null
    if (isNew) notifyStatus("Meeting people nearby · ${nearby(now)} now · ${metToday(now)} today") // don't wait for the next tick
    val prev = pending[peerId]
    // one entry per peer per batch: keep the strongest signal (the closest moment)
    if (prev == null || rssi > prev.rssi) pending[peerId] = BleStore.Contact(now, rssi)
    pendingCount = pending.size
  }

  private fun flush(now: Long) {
    lastFlush = now
    val contacts = JSONArray()
    pending.forEach { (peer, c) ->
      contacts.put(JSONObject().put("peer_id", peer).put("seen_at", iso(c.seenAt)).put("rssi", c.rssi))
    }
    if (post("/api/signals/ble", JSONObject().put("contacts", contacts))) {
      pending.clear()
      lastSentAt = now
    }
  }

  private fun post(path: String, body: JSONObject): Boolean {
    val base = store.apiUrl
    val token = store.token
    if (base.isEmpty() || token == null) {
      lastError = "not set up (open the app once)"
      return false
    }
    return try {
      val c = URL(base + path).openConnection() as HttpURLConnection
      c.requestMethod = "POST"
      c.connectTimeout = 10_000
      c.readTimeout = 10_000
      c.doOutput = true
      c.setRequestProperty("Content-Type", "application/json")
      c.setRequestProperty("Authorization", "Bearer $token")
      c.outputStream.use { it.write(body.toString().toByteArray()) }
      val code = c.responseCode
      c.disconnect()
      if (code in 200..299) {
        lastError = null
        true
      } else {
        lastError = "server answered $code"
        false
      }
    } catch (e: Exception) {
      lastError = "offline, will retry (${e.javaClass.simpleName})"
      false
    }
  }

  // ---- radio ----

  private fun adapter(): BluetoothAdapter? = (getSystemService(Context.BLUETOOTH_SERVICE) as BluetoothManager?)?.adapter

  @SuppressLint("MissingPermission") // checked in hasPermissions() before the service starts
  private fun startAdvertising(idHex: String) {
    val advertiser = adapter()?.bluetoothLeAdvertiser ?: run {
      lastError = "this phone can't advertise over Bluetooth"
      return
    }
    val settings = AdvertiseSettings.Builder()
      .setAdvertiseMode(AdvertiseSettings.ADVERTISE_MODE_BALANCED)
      .setTxPowerLevel(AdvertiseSettings.ADVERTISE_TX_POWER_MEDIUM)
      .setConnectable(false)
      .build()
    val data = AdvertiseData.Builder()
      .setIncludeDeviceName(false)
      .setIncludeTxPowerLevel(false)
      .addServiceData(serviceUuid, hexToBytes(idHex))
      .build()
    val callback = object : AdvertiseCallback() {
      override fun onStartFailure(errorCode: Int) {
        lastError = "advertising failed (code $errorCode)"
      }
    }
    advertiseCallback = callback
    try {
      advertiser.startAdvertising(settings, data, callback)
    } catch (e: SecurityException) {
      advertiseCallback = null
      lastError = "missing Bluetooth permission"
    }
  }

  @SuppressLint("MissingPermission")
  private fun startScanning() {
    val scanner = adapter()?.bluetoothLeScanner ?: return
    // Filters are required for scanning with the screen off.
    val filters = listOf(
      ScanFilter.Builder().setServiceData(serviceUuid, ByteArray(0)).build(), // other 0roboros phones
      ScanFilter.Builder().setServiceUuid(serviceUuid).build(), // UUID-only advertisers (nRF Connect)
    )
    val settings = ScanSettings.Builder().setScanMode(ScanSettings.SCAN_MODE_BALANCED).build()
    val callback = object : ScanCallback() {
      override fun onScanResult(callbackType: Int, result: ScanResult) = report(result)
      override fun onBatchScanResults(results: MutableList<ScanResult>) = results.forEach { report(it) }
      override fun onScanFailed(errorCode: Int) {
        lastError = "scan failed (code $errorCode)"
      }
    }
    scanCallback = callback
    try {
      scanner.startScan(filters, settings, callback)
    } catch (e: SecurityException) {
      scanCallback = null
      lastError = "missing Bluetooth permission"
    }
  }

  private fun report(result: ScanResult) {
    val data = result.scanRecord?.getServiceData(serviceUuid)
    val peerId = if (data != null && data.size == BleStore.ID_BYTES) "r_${data.toHex()}" else "a_${result.device.address}"
    val rssi = result.rssi
    handler.post { record(peerId, rssi) }
  }

  @SuppressLint("MissingPermission")
  private fun stopRadio() {
    onAir = null
    val adapter = adapter()
    advertiseCallback?.let { cb -> runCatching { adapter?.bluetoothLeAdvertiser?.stopAdvertising(cb) } }
    scanCallback?.let { cb -> runCatching { adapter?.bluetoothLeScanner?.stopScan(cb) } }
    advertiseCallback = null
    scanCallback = null
  }

  // ---- notification ----

  private fun startInForeground(): Boolean = try {
    val n = notification("Starting…")
    if (Build.VERSION.SDK_INT >= 29) startForeground(NOTIFICATION_ID, n, ServiceInfo.FOREGROUND_SERVICE_TYPE_CONNECTED_DEVICE)
    else startForeground(NOTIFICATION_ID, n)
    true
  } catch (e: Exception) {
    lastError = "can't run in the background: ${e.message}"
    false
  }

  private fun notifyStatus(text: String) {
    runCatching { getSystemService(NotificationManager::class.java).notify(NOTIFICATION_ID, notification(text)) }
  }

  private fun notification(text: String): Notification {
    val manager = getSystemService(NotificationManager::class.java)
    val builder = if (Build.VERSION.SDK_INT >= 26) {
      manager.createNotificationChannel(NotificationChannel(CHANNEL_ID, "People nearby", NotificationManager.IMPORTANCE_LOW))
      Notification.Builder(this, CHANNEL_ID)
    } else {
      @Suppress("DEPRECATION")
      Notification.Builder(this)
    }
    val open = packageManager.getLaunchIntentForPackage(packageName)?.let {
      PendingIntent.getActivity(this, 0, it, PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)
    }
    return builder
      .setSmallIcon(android.R.drawable.stat_sys_data_bluetooth)
      .setContentTitle("0roboros active")
      .setContentText(text)
      .setOngoing(true)
      .setContentIntent(open)
      .build()
  }

  companion object {
    const val SERVICE_UUID = "6f726f62-6f72-6f73-2d62-6c652d763031" // "oroboros-ble-v01"
    private const val TICK_MS = 60_000L
    private const val FLUSH_MS = 5 * 60_000L
    private const val MAX_BATCH = 50
    private const val NEARBY_MS = 2 * 60_000L
    private const val DAY_MS = 24 * 3_600_000L
    private const val NOTIFICATION_ID = 4201
    private const val CHANNEL_ID = "oroboros_ble"

    // Status for the app screen (same process; read by OroborosBleModule.status()).
    @Volatile var running = false
    @Volatile var myId: String? = null
    @Volatile var lastError: String? = null
    @Volatile var lastSentAt = 0L
    @Volatile var pendingCount = 0
    val seen = ConcurrentHashMap<String, Long>() // peer → last seen (ms), last 24 h

    fun nearby(now: Long) = seen.values.count { now - it < NEARBY_MS }

    fun metToday(now: Long): Int {
      val midnight = Calendar.getInstance().apply {
        timeInMillis = now
        set(Calendar.HOUR_OF_DAY, 0); set(Calendar.MINUTE, 0); set(Calendar.SECOND, 0); set(Calendar.MILLISECOND, 0)
      }.timeInMillis
      return seen.values.count { it >= midnight }
    }

    /** Android 12+: the service may only start once Bluetooth scan + advertise are granted. */
    fun hasPermissions(context: Context): Boolean {
      if (Build.VERSION.SDK_INT < 31) return true
      return listOf(Manifest.permission.BLUETOOTH_SCAN, Manifest.permission.BLUETOOTH_ADVERTISE, Manifest.permission.BLUETOOTH_CONNECT)
        .all { context.checkSelfPermission(it) == PackageManager.PERMISSION_GRANTED }
    }

    fun start(context: Context) {
      val intent = Intent(context, BleService::class.java)
      if (Build.VERSION.SDK_INT >= 26) context.startForegroundService(intent) else context.startService(intent)
    }

    private fun hexToBytes(hex: String): ByteArray = hex.chunked(2).map { it.toInt(16).toByte() }.toByteArray()
  }
}
