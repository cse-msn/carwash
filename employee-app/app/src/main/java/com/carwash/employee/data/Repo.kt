package com.carwash.employee.data

import android.content.Context
import android.os.Build
import androidx.work.*
import com.carwash.employee.sync.UploadWorker
import kotlinx.serialization.encodeToString
import kotlinx.serialization.decodeFromString
import kotlinx.serialization.builtins.ListSerializer
import retrofit2.HttpException
import java.io.File
import java.io.IOException
import java.time.Instant
import java.util.UUID
import java.util.concurrent.TimeUnit

data class SearchOutcome(val results: List<CustomerDto>, val offline: Boolean)

class Repo(private val ctx: Context, val api: Api, val tokens: TokenStore, val db: AppDb) {

    suspend fun login(mobile: String, password: String, admin: Boolean = false) {
        val req = LoginRequest(mobile.trim(), password, "${Build.MANUFACTURER} ${Build.MODEL}".take(100))
        val r = if (admin) api.adminLogin(req) else api.login(req)
        tokens.save(r.accessToken, r.refreshToken)
        tokens.userName = r.user.name
        tokens.role = if (admin) (r.user.role ?: "ADMIN") else "EMPLOYEE"
        tokens.perms = r.user.permissions?.filter { (it.value as? kotlinx.serialization.json.JsonPrimitive)?.content == "true" }?.keys?.joinToString(",") ?: ""
    }

    suspend fun logout() {
        val rt = tokens.refresh
        tokens.clear()
        if (rt != null) runCatching { api.logout(RefreshRequest(rt)) }
    }

    /** Online first; on network failure fall back to customers seen before on this phone. */
    suspend fun search(q: String): SearchOutcome {
        return try {
            val res = api.search(q).results
            db.customers().upsert(res.map { it.toCache(existing = null) })
            SearchOutcome(res, offline = false)
        } catch (e: IOException) {
            val tokens = q.lowercase().split(Regex("\\s+")).filter { it.isNotBlank() }
            if (tokens.isEmpty()) return SearchOutcome(emptyList(), true)
            val longest = tokens.maxBy { it.length }
            val hits = db.customers().search("%$longest%").filter { c -> tokens.all { c.searchText.contains(it) } }
            SearchOutcome(hits.map { it.toDto() }, offline = true)
        }
    }

    /** Full details (incl. WhatsApp number). Cached for offline use. */
    suspend fun customer(id: Long): CustomerDto {
        return try {
            val c = api.customer(id)
            db.customers().upsert(c.toCache(existing = null))
            c
        } catch (e: IOException) {
            db.customers().get(id)?.toDto() ?: throw e
        }
    }

    suspend fun history(vehicleId: Long, cursor: String?) = api.history(vehicleId, cursor)

    /**
     * Saves the cleaning record + photos on the phone FIRST, then schedules upload.
     * The record is never lost if the network is down or the app is killed.
     */
    suspend fun enqueue(customer: CustomerDto, vehicle: VehicleDto, photos: List<File>, lat: Double?, lng: Double?): String {
        require(photos.isNotEmpty() && photos.size <= 3)
        val key = "svc-" + UUID.randomUUID().toString().replace("-", "")
        val dir = File(ctx.filesDir, "pending").apply { mkdirs() }
        val stored = photos.mapIndexed { i, f ->
            val dest = File(dir, "$key-$i.jpg")
            if (f.absolutePath != dest.absolutePath) { f.copyTo(dest, overwrite = true); f.delete() }
            PendingPhoto(photoKey = "ph-${key.removePrefix("svc-")}-$i", idempotencyKey = key, filePath = dest.absolutePath)
        }
        db.pending().insertService(
            PendingService(
                idempotencyKey = key, vehicleId = vehicle.vehicleId, customerName = customer.name, vehicleReg = vehicle.reg,
                whatsappNumber = customer.whatsappNumber, createdAtMs = System.currentTimeMillis(),
                capturedAtIso = Instant.now().toString(), lat = lat, lng = lng,
            )
        )
        db.pending().insertPhotos(stored)
        scheduleUpload()
        return key
    }

    fun scheduleUpload() {
        val req = OneTimeWorkRequestBuilder<UploadWorker>()
            .setConstraints(Constraints.Builder().setRequiredNetworkType(NetworkType.CONNECTED).build())
            .setBackoffCriteria(BackoffPolicy.EXPONENTIAL, 30, TimeUnit.SECONDS)
            .build()
        // APPEND: a new run is chained after any running one; each run processes every pending record.
        WorkManager.getInstance(ctx).enqueueUniqueWork("upload", ExistingWorkPolicy.APPEND_OR_REPLACE, req)
    }

    suspend fun retry(key: String) { db.pending().retry(key); scheduleUpload() }

    /** Local copies of finished uploads are removed after 24 h (the server keeps the photos for 30 days). */
    suspend fun cleanupLocal() {
        val cutoff = System.currentTimeMillis() - 24 * 3600_000L
        for (s in db.pending().doneBefore(cutoff)) {
            db.pending().photos(s.idempotencyKey).forEach { File(it.filePath).delete() }
            db.pending().deletePhotos(s.idempotencyKey)
            db.pending().deleteService(s.idempotencyKey)
        }
    }

    companion object {
        /** Treat as "try again later" (network, server, auth hiccup) vs "permanent client error". */
        fun isRetryable(e: Throwable): Boolean = when (e) {
            is IOException -> true
            is HttpException -> e.code() >= 500 || e.code() in setOf(401, 408, 429)
            else -> false
        }
    }
}

private fun CustomerDto.toCache(existing: CachedCustomer?): CachedCustomer {
    val text = buildString {
        append(name); append(' '); append(society.orEmpty()); append(' '); append(building.orEmpty()); append(' ')
        append(flat.orEmpty()); append(' '); append("${building.orEmpty()}-${flat.orEmpty()}"); append(' ')
        vehicles.forEach { append(it.reg); append(' ') }
    }.lowercase()
    return CachedCustomer(
        customerId, name, society, building, flat,
        AppJson.encodeToString(ListSerializer(VehicleDto.serializer()), vehicles),
        maskedMobile, whatsappNumber ?: existing?.whatsappNumber, text,
    )
}

private fun CachedCustomer.toDto() = CustomerDto(
    customerId, name, society, building, flat,
    AppJson.decodeFromString(ListSerializer(VehicleDto.serializer()), vehiclesJson), maskedMobile, whatsappNumber,
)
