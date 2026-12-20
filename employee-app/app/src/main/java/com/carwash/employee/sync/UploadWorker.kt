package com.carwash.employee.sync

import android.content.Context
import androidx.work.CoroutineWorker
import androidx.work.WorkerParameters
import com.carwash.employee.data.*
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.MultipartBody
import okhttp3.RequestBody.Companion.asRequestBody
import retrofit2.HttpException
import java.io.File

/**
 * Uploads every PENDING record: (1) create the service record (idempotent key),
 * (2) upload each photo not yet uploaded (idempotent per photo key). Safe to run repeatedly / concurrently killed.
 * Network/5xx/401 => Result.retry() with exponential backoff. Other 4xx => record marked FAILED (visible in Uploads screen).
 */
class UploadWorker(ctx: Context, params: WorkerParameters) : CoroutineWorker(ctx, params) {
    override suspend fun doWork(): Result {
        val repo = AppGraph.repo
        val dao = repo.db.pending()
        var needRetry = false

        for (s0 in dao.pending()) {
            var s = s0
            try {
                if (s.serviceId == null) {
                    val r = repo.api.createService(
                        CreateServiceRequest(s.idempotencyKey, s.vehicleId, s.capturedAtIso, if (s.lat != null && s.lng != null) GpsDto(s.lat!!, s.lng!!) else null)
                    )
                    s = s.copy(serviceId = r.serviceId, serviceTimestamp = r.serviceTimestamp)
                    dao.update(s)
                }
                for (p in dao.photos(s.idempotencyKey).filter { !it.uploaded }) {
                    val f = File(p.filePath)
                    if (!f.exists()) { dao.markUploaded(p.photoKey); continue } // file gone: nothing left to send
                    val part = MultipartBody.Part.createFormData("file", f.name, f.asRequestBody("image/jpeg".toMediaType()))
                    repo.api.uploadPhoto(s.serviceId!!, p.photoKey, part)
                    dao.markUploaded(p.photoKey)
                }
                dao.update(s.copy(state = SyncState.DONE, lastError = null))
            } catch (e: Throwable) {
                if (Repo.isRetryable(e)) {
                    dao.update(s.copy(attempts = s.attempts + 1, lastError = describe(e)))
                    needRetry = true
                } else {
                    dao.update(s.copy(state = SyncState.FAILED, attempts = s.attempts + 1, lastError = describe(e)))
                }
            }
        }
        repo.cleanupLocal()
        return if (needRetry) Result.retry() else Result.success()
    }

    private fun describe(e: Throwable) = when (e) {
        is HttpException -> "Server said ${e.code()}"
        else -> e.javaClass.simpleName
    }
}
