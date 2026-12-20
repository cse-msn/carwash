package com.carwash.employee.data

import android.content.Context
import androidx.room.*
import kotlinx.coroutines.flow.Flow

enum class SyncState { PENDING, DONE, FAILED }

@Entity(tableName = "pending_service")
data class PendingService(
    @PrimaryKey val idempotencyKey: String,
    val vehicleId: Long,
    val customerName: String,
    val vehicleReg: String,
    val whatsappNumber: String?,
    val createdAtMs: Long,
    val capturedAtIso: String,
    val lat: Double?,
    val lng: Double?,
    val serviceId: String? = null,
    val serviceTimestamp: String? = null,
    val state: SyncState = SyncState.PENDING,
    val attempts: Int = 0,
    val lastError: String? = null,
)

@Entity(tableName = "pending_photo", indices = [Index("idempotencyKey")])
data class PendingPhoto(
    @PrimaryKey val photoKey: String,          // also used as the photo Idempotency-Key
    val idempotencyKey: String,                // parent service
    val filePath: String,
    val uploaded: Boolean = false,
)

@Entity(tableName = "cached_customer")
data class CachedCustomer(
    @PrimaryKey val customerId: Long,
    val name: String,
    val society: String?,
    val building: String?,
    val flat: String?,
    val vehiclesJson: String,
    val maskedMobile: String?,
    val whatsappNumber: String?,
    val searchText: String,
)

@Dao
interface PendingDao {
    @Insert suspend fun insertService(s: PendingService)
    @Insert suspend fun insertPhotos(p: List<PendingPhoto>)
    @Update suspend fun update(s: PendingService)
    @Query("UPDATE pending_photo SET uploaded = 1 WHERE photoKey = :key") suspend fun markUploaded(key: String)
    @Query("SELECT * FROM pending_service WHERE idempotencyKey = :k") suspend fun get(k: String): PendingService?
    @Query("SELECT * FROM pending_service WHERE idempotencyKey = :k") fun observe(k: String): Flow<PendingService?>
    @Query("SELECT * FROM pending_service WHERE state = 'PENDING' ORDER BY createdAtMs") suspend fun pending(): List<PendingService>
    @Query("SELECT * FROM pending_photo WHERE idempotencyKey = :k ORDER BY photoKey") suspend fun photos(k: String): List<PendingPhoto>
    @Query("SELECT * FROM pending_service ORDER BY createdAtMs DESC LIMIT 100") fun recent(): Flow<List<PendingService>>
    @Query("SELECT COUNT(*) FROM pending_service WHERE state != 'DONE'") fun unsyncedCount(): Flow<Int>
    @Query("UPDATE pending_service SET state = 'PENDING', attempts = 0, lastError = NULL WHERE idempotencyKey = :k AND state = 'FAILED'")
    suspend fun retry(k: String)
    @Query("SELECT * FROM pending_service WHERE state = 'DONE' AND createdAtMs < :before") suspend fun doneBefore(before: Long): List<PendingService>
    @Query("DELETE FROM pending_service WHERE idempotencyKey = :k") suspend fun deleteService(k: String)
    @Query("DELETE FROM pending_photo WHERE idempotencyKey = :k") suspend fun deletePhotos(k: String)
}

@Dao
interface CustomerCacheDao {
    @Upsert suspend fun upsert(items: List<CachedCustomer>)
    @Upsert suspend fun upsert(item: CachedCustomer)
    @Query("SELECT * FROM cached_customer WHERE customerId = :id") suspend fun get(id: Long): CachedCustomer?
    @Query("SELECT * FROM cached_customer WHERE searchText LIKE :pattern LIMIT 30")
    suspend fun search(pattern: String): List<CachedCustomer>
}

@Database(entities = [PendingService::class, PendingPhoto::class, CachedCustomer::class], version = 1, exportSchema = false)
@TypeConverters(Converters::class)
abstract class AppDb : RoomDatabase() {
    abstract fun pending(): PendingDao
    abstract fun customers(): CustomerCacheDao
    companion object {
        fun create(ctx: Context) = Room.databaseBuilder(ctx, AppDb::class.java, "carwash.db").build()
    }
}

class Converters {
    @TypeConverter fun toState(v: String) = SyncState.valueOf(v)
    @TypeConverter fun fromState(s: SyncState) = s.name
}
