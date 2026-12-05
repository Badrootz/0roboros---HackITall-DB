package com.team0roboros.ble

import android.annotation.SuppressLint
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
import android.os.ParcelUuid
import expo.modules.kotlin.Promise
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import java.security.SecureRandom
import java.util.UUID

/**
 * Proximity between 0roboros phones (StreetPass-style).
 *
 * Each phone advertises a random 8-byte id as BLE service data under our service UUID and scans for
 * the same UUID. The id rotates (JS calls startAdvertising with a fresh one every 15 min), so a phone
 * can't be tracked by it, and the backend maps ids to devices (docs/API.md, signals endpoints).
 *
 * Payload size: legacy advertising allows 31 bytes. Service data with a 128-bit UUID costs 2 + 16
 * bytes, the id 8 bytes, flags 3 bytes → 29. So no device name, no tx power, no extra UUID list.
 *
 * Phones that can only advertise the UUID (e.g. nRF Connect on an iPhone, as a second demo device)
 * are reported by their (randomised) BLE address instead: peer id "a_<address>".
 */
class OroborosBleModule : Module() {
  private val serviceUuid = ParcelUuid(UUID.fromString(SERVICE_UUID))
  private var advertiseCallback: AdvertiseCallback? = null
  private var scanCallback: ScanCallback? = null
  private val lastSent = HashMap<String, Long>()

  private val context: Context
    get() = appContext.reactContext ?: throw IllegalStateException("React context lost")

  private val adapter: BluetoothAdapter?
    get() = (context.getSystemService(Context.BLUETOOTH_SERVICE) as BluetoothManager?)?.adapter

  override fun definition() = ModuleDefinition {
    Name("OroborosBle")
    Events("onContact", "onError")

    Function("isAvailable") { adapter?.isEnabled == true }

    Function("newRotatingId") {
      val bytes = ByteArray(ID_BYTES)
      SecureRandom().nextBytes(bytes)
      bytes.toHex()
    }

    AsyncFunction("startAdvertising") { idHex: String, promise: Promise -> startAdvertising(idHex, promise) }
    Function("stopAdvertising") { stopAdvertising() }
    Function("startScanning") { startScanning() }
    Function("stopScanning") { stopScanning() }

    OnDestroy {
      stopAdvertising()
      stopScanning()
    }
  }

  @SuppressLint("MissingPermission") // JS asks for BLUETOOTH_ADVERTISE before calling this
  private fun startAdvertising(idHex: String, promise: Promise) {
    val advertiser = adapter?.bluetoothLeAdvertiser
      ?: return promise.reject("E_NO_ADVERTISER", "Bluetooth is off or this phone can't advertise", null)
    val id = idHex.hexToBytes()
    if (id.size != ID_BYTES) return promise.reject("E_BAD_ID", "rotating id must be $ID_BYTES bytes", null)

    stopAdvertising()
    val settings = AdvertiseSettings.Builder()
      .setAdvertiseMode(AdvertiseSettings.ADVERTISE_MODE_BALANCED)
      .setTxPowerLevel(AdvertiseSettings.ADVERTISE_TX_POWER_MEDIUM)
      .setConnectable(false)
      .build()
    val data = AdvertiseData.Builder()
      .setIncludeDeviceName(false)
      .setIncludeTxPowerLevel(false)
      .addServiceData(serviceUuid, id)
      .build()
    val callback = object : AdvertiseCallback() {
      override fun onStartSuccess(settingsInEffect: AdvertiseSettings?) = promise.resolve(null)
      override fun onStartFailure(errorCode: Int) {
        advertiseCallback = null
        promise.reject("E_ADVERTISE", "advertising failed (code $errorCode)", null)
      }
    }
    advertiseCallback = callback
    try {
      advertiser.startAdvertising(settings, data, callback)
    } catch (e: SecurityException) {
      advertiseCallback = null
      promise.reject("E_PERMISSION", "missing Bluetooth advertise permission", e)
    }
  }

  @SuppressLint("MissingPermission")
  private fun stopAdvertising() {
    val cb = advertiseCallback ?: return
    advertiseCallback = null
    try {
      adapter?.bluetoothLeAdvertiser?.stopAdvertising(cb)
    } catch (_: SecurityException) {
    }
  }

  @SuppressLint("MissingPermission") // JS asks for BLUETOOTH_SCAN before calling this
  private fun startScanning() {
    val scanner = adapter?.bluetoothLeScanner ?: throw IllegalStateException("Bluetooth is off")
    stopScanning()
    val filters = listOf(
      ScanFilter.Builder().setServiceData(serviceUuid, ByteArray(0)).build(), // other 0roboros phones
      ScanFilter.Builder().setServiceUuid(serviceUuid).build(), // UUID-only advertisers (nRF Connect)
    )
    val settings = ScanSettings.Builder().setScanMode(ScanSettings.SCAN_MODE_LOW_LATENCY).build()
    val callback = object : ScanCallback() {
      override fun onScanResult(callbackType: Int, result: ScanResult) = report(result)
      override fun onBatchScanResults(results: MutableList<ScanResult>) = results.forEach { report(it) }
      override fun onScanFailed(errorCode: Int) {
        sendEvent("onError", mapOf("message" to "scan failed (code $errorCode)"))
      }
    }
    scanCallback = callback
    scanner.startScan(filters, settings, callback)
  }

  @SuppressLint("MissingPermission")
  private fun stopScanning() {
    val cb = scanCallback ?: return
    scanCallback = null
    try {
      adapter?.bluetoothLeScanner?.stopScan(cb)
    } catch (_: SecurityException) {
    }
  }

  private fun report(result: ScanResult) {
    val data = result.scanRecord?.getServiceData(serviceUuid)
    val peerId = if (data != null && data.size == ID_BYTES) "r_${data.toHex()}" else "a_${result.device.address}"
    val now = System.currentTimeMillis()
    // Low-latency scans fire many times per second — forward each peer at most every few seconds.
    if (now - (lastSent[peerId] ?: 0L) < EMIT_EVERY_MS) return
    lastSent[peerId] = now
    sendEvent("onContact", mapOf("peerId" to peerId, "rssi" to result.rssi, "seenAt" to now.toDouble()))
  }

  companion object {
    const val SERVICE_UUID = "6f726f62-6f72-6f73-2d62-6c652d763031" // "oroboros-ble-v01"
    const val ID_BYTES = 8
    const val EMIT_EVERY_MS = 5_000L
  }
}

private fun ByteArray.toHex() = joinToString("") { "%02x".format(it) }

private fun String.hexToBytes(): ByteArray =
  if (length % 2 != 0) ByteArray(0) else chunked(2).map { it.toInt(16).toByte() }.toByteArray()
