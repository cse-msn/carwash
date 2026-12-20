package com.carwash.employee.data

import android.content.Context
import androidx.security.crypto.EncryptedSharedPreferences
import androidx.security.crypto.MasterKey

/** Tokens live only in EncryptedSharedPreferences (Keystore-backed). Never logged. */
class TokenStore(context: Context) {
    private val prefs = EncryptedSharedPreferences.create(
        context, "secure_session",
        MasterKey.Builder(context).setKeyScheme(MasterKey.KeyScheme.AES256_GCM).build(),
        EncryptedSharedPreferences.PrefKeyEncryptionScheme.AES256_SIV,
        EncryptedSharedPreferences.PrefValueEncryptionScheme.AES256_GCM,
    )
    var access: String?
        get() = prefs.getString("access", null)
        set(v) { prefs.edit().putString("access", v).apply() }
    var refresh: String?
        get() = prefs.getString("refresh", null)
        set(v) { prefs.edit().putString("refresh", v).apply() }
    var userName: String?
        get() = prefs.getString("name", null)
        set(v) { prefs.edit().putString("name", v).apply() }

    var role: String?
        get() = prefs.getString("role", null)
        set(v) { prefs.edit().putString("role", v).apply() }
    /** Comma-separated permission keys for ADMIN (UI hint only - the server enforces them). */
    var perms: String
        get() = prefs.getString("perms", "") ?: ""
        set(v) { prefs.edit().putString("perms", v).apply() }
    val isAdmin get() = role == "ADMIN" || role == "SUPER_ADMIN"
    fun can(p: String) = role == "SUPER_ADMIN" || perms.split(",").contains(p)

    val loggedIn get() = refresh != null
    fun save(access: String, refresh: String) { prefs.edit().putString("access", access).putString("refresh", refresh).apply() }
    fun clear() { prefs.edit().clear().apply() }
}
