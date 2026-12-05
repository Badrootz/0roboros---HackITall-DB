package com.team0roboros.ble

import android.content.Context
import android.content.SharedPreferences
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import android.util.Base64
import org.json.JSONObject
import java.security.KeyStore
import java.security.SecureRandom
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale
import java.util.TimeZone
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.Mac
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec
import javax.crypto.spec.SecretKeySpec

/**
 * What the background service must remember across restarts (app closed, reboot), in app-private storage.
 * The device token is encrypted with an Android Keystore key (the key never leaves the secure hardware).
 */
internal class BleStore(context: Context) {
  private val prefs: SharedPreferences = context.getSharedPreferences("oroboros_ble", Context.MODE_PRIVATE)

  data class Contact(val seenAt: Long, val rssi: Int)

  var enabled: Boolean
    get() = prefs.getBoolean("enabled", false)
    set(v) = prefs.edit().putBoolean("enabled", v).apply()

  var apiUrl: String
    get() = prefs.getString("api_url", "") ?: ""
    set(v) = prefs.edit().putString("api_url", v.trimEnd('/')).apply()

  var rotateMin: Int
    get() = prefs.getInt("rotate_min", 15)
    set(v) = prefs.edit().putInt("rotate_min", v.coerceIn(1, 60)).apply()

  /** Last rotating id the backend confirmed (so each id is sent once). */
  var lastPostedId: String?
    get() = prefs.getString("last_posted_id", null)
    set(v) = prefs.edit().putString("last_posted_id", v).apply()

  var token: String?
    get() = prefs.getString("token", null)?.let { runCatching { decrypt(it) }.getOrNull() }
    set(v) = prefs.edit().putString("token", v?.let { encrypt(it) }).apply()

  // ---- rotating ids ----

  /**
   * The id on air now and the start of its interval: HMAC-SHA256(today's random key, interval number),
   * first 8 bytes. Same id for the whole interval (a service restart doesn't change it); ids of different
   * intervals can't be linked without the day key, which never leaves the phone.
   */
  fun currentId(now: Long): Pair<String, Long> {
    val rotMs = rotateMin * 60_000L
    val slot = now / rotMs
    val validFrom = slot * rotMs
    val mac = Mac.getInstance("HmacSHA256")
    mac.init(SecretKeySpec(dayKey(validFrom), "HmacSHA256"))
    val id = mac.doFinal("oroboros-rid-$slot".toByteArray()).copyOf(ID_BYTES)
    return id.toHex() to validFrom
  }

  private fun dayKey(at: Long): ByteArray {
    val day = utcDay(at)
    val saved = prefs.getString("day_key", null)?.split(':')
    if (saved != null && saved.size == 2 && saved[0] == day) return Base64.decode(saved[1], Base64.NO_WRAP)
    val key = ByteArray(32).also { SecureRandom().nextBytes(it) }
    prefs.edit().putString("day_key", "$day:${Base64.encodeToString(key, Base64.NO_WRAP)}").apply()
    return key
  }

  // ---- contacts not sent yet (survive a restart / no internet) ----

  fun loadPending(): Map<String, Contact> {
    val json = runCatching { JSONObject(prefs.getString("pending", "{}") ?: "{}") }.getOrNull() ?: return emptyMap()
    return json.keys().asSequence().associateWith {
      val c = json.getJSONObject(it)
      Contact(c.getLong("t"), c.getInt("rssi"))
    }
  }

  fun savePending(pending: Map<String, Contact>) {
    val json = JSONObject()
    pending.forEach { (peer, c) -> json.put(peer, JSONObject().put("t", c.seenAt).put("rssi", c.rssi)) }
    prefs.edit().putString("pending", json.toString()).apply()
  }

  // ---- token encryption (AES-GCM, Android Keystore) ----

  private fun key(): SecretKey {
    val ks = KeyStore.getInstance("AndroidKeyStore").apply { load(null) }
    (ks.getKey(KEY_ALIAS, null) as SecretKey?)?.let { return it }
    val gen = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore")
    gen.init(
      KeyGenParameterSpec.Builder(KEY_ALIAS, KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT)
        .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
        .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
        .build(),
    )
    return gen.generateKey()
  }

  private fun encrypt(plain: String): String {
    val c = Cipher.getInstance("AES/GCM/NoPadding")
    c.init(Cipher.ENCRYPT_MODE, key())
    return Base64.encodeToString(c.iv + c.doFinal(plain.toByteArray()), Base64.NO_WRAP)
  }

  private fun decrypt(stored: String): String {
    val b = Base64.decode(stored, Base64.NO_WRAP)
    val c = Cipher.getInstance("AES/GCM/NoPadding")
    c.init(Cipher.DECRYPT_MODE, key(), GCMParameterSpec(128, b, 0, 12))
    return String(c.doFinal(b, 12, b.size - 12))
  }

  companion object {
    const val ID_BYTES = 8
    private const val KEY_ALIAS = "oroboros_ble_token"
  }
}

internal fun ByteArray.toHex() = joinToString("") { "%02x".format(it) }

internal fun utcDay(ms: Long): String =
  SimpleDateFormat("yyyy-MM-dd", Locale.US).apply { timeZone = TimeZone.getTimeZone("UTC") }.format(Date(ms))

internal fun iso(ms: Long): String =
  SimpleDateFormat("yyyy-MM-dd'T'HH:mm:ss.SSS'Z'", Locale.US).apply { timeZone = TimeZone.getTimeZone("UTC") }.format(Date(ms))
