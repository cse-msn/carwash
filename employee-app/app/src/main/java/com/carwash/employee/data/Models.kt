package com.carwash.employee.data

import kotlinx.serialization.Serializable

// NOTE: UNTESTED - written without a compiler. Build in Android Studio and fix any errors.

@Serializable data class LoginRequest(val mobile: String, val password: String, val device: String? = null)
@Serializable data class UserDto(val id: Long, val name: String, val role: String? = null, val permissions: kotlinx.serialization.json.JsonObject? = null)
@Serializable data class LoginResponse(val accessToken: String, val refreshToken: String, val expiresInSec: Int = 900, val user: UserDto)
@Serializable data class RefreshRequest(val refreshToken: String)
@Serializable data class RefreshResponse(val accessToken: String, val refreshToken: String, val expiresInSec: Int = 900)

@Serializable data class VehicleDto(val vehicleId: Long, val reg: String)
@Serializable data class CustomerDto(
    val customerId: Long,
    val name: String,
    val society: String? = null,
    val building: String? = null,
    val flat: String? = null,
    val vehicles: List<VehicleDto> = emptyList(),
    val maskedMobile: String? = null,
    val whatsappNumber: String? = null,
)
@Serializable data class SearchResponse(val results: List<CustomerDto>)

@Serializable data class GpsDto(val lat: Double, val lng: Double)
@Serializable data class CreateServiceRequest(
    val idempotencyKey: String,
    val vehicleId: Long,
    val clientCapturedAt: String? = null,
    val gps: GpsDto? = null,
)
@Serializable data class CreateServiceResponse(
    val serviceId: String,
    val serviceTimestamp: String,
    val vehicleId: Long,
    val customerId: Long,
    val alreadyCleanedToday: Boolean = false,
)
@Serializable data class PhotoUploadResponse(val photoId: String, val duplicate: Boolean = false)

@Serializable data class HistoryPhoto(
    val photoId: String,
    val status: String,
    val url: String? = null,
    val thumbUrl: String? = null,
    val message: String? = null,
)
@Serializable data class HistoryItem(
    val serviceId: String,
    val timestamp: String,
    val employeeName: String,
    val vehicleRegistration: String,
    val photos: List<HistoryPhoto> = emptyList(),
)
@Serializable data class HistoryResponse(val items: List<HistoryItem>, val nextCursor: String? = null)

// ---------- Admin ----------
@Serializable data class DashboardDto(
    val cleaningsToday: Int = 0, val cleaningsThisWeek: Int = 0, val cleaningsThisMonth: Int = 0,
    val totalOutstanding: String = "0", val customersWithDues: Int = 0,
    val collectedThisMonth: String = "0", val billedThisMonth: String = "0", val activeCustomers: Int = 0,
)
@Serializable data class OutstandingRow(
    val customerId: Long, val name: String, val society: String? = null, val building: String? = null, val flat: String? = null,
    val `package`: String? = null, val outstanding: String, val lastPaymentDate: String? = null,
)
@Serializable data class OutstandingResponse(val rows: List<OutstandingRow>)
@Serializable data class LedgerEntry(
    val at: String, val kind: String, val id: Long, val description: String? = null, val amount: String,
    val date: String? = null, val mode: String? = null, val reference: String? = null, val balance: String,
)
@Serializable data class LedgerResponse(val outstanding: String, val totalBilled: String, val totalPaid: String, val entries: List<LedgerEntry>)
@Serializable data class PaymentRequest(val customerId: Long, val amount: String, val mode: String, val reference: String? = null, val notes: String? = null)
@Serializable data class PaymentResult(val paymentId: Long, val previousOutstanding: String, val outstanding: String)
@Serializable data class ReasonRequest(val reason: String)

@Serializable data class RemCustomer(val customerId: Long, val name: String, val society: String? = null, val flat: String? = null, val mobile: String)
@Serializable data class Reminder(
    val reminderId: Long, val status: String, val customer: RemCustomer, val language: String? = null,
    val outstanding: String, val message: String? = null, val waUrl: String? = null,
)
@Serializable data class RemSummary(val total: Int = 0, val done: Int = 0, val remaining: Int = 0, val byStatus: Map<String, Int> = emptyMap())
@Serializable data class ClaimResponse(
    val reminderId: Long, val status: String, val customer: RemCustomer, val language: String? = null,
    val outstanding: String, val message: String? = null, val waUrl: String? = null, val progress: RemSummary? = null,
)
@Serializable data class QueueResponse(val summary: RemSummary)
@Serializable data class RunResponse(val created: Int = 0, val summary: RemSummary? = null)
@Serializable data class ConfirmRequest(val messageText: String? = null)

// ---------- Admin: customers, employees ----------
@Serializable data class AdminVehicle(val vehicleId: Long, val registrationNumber: String, val make: String? = null, val model: String? = null, val status: String? = null)
@Serializable data class AdminCustomer(
    val customerId: Long, val name: String, val mobile: String, val alternativeMobile: String? = null,
    val societyId: Long? = null, val society: String? = null, val buildingNumber: String? = null, val flatNumber: String? = null,
    val address: String? = null, val status: String = "ACTIVE", val preferredLanguage: String? = null,
    val whatsappOptIn: Boolean? = null, val reminderEnabled: Boolean? = null, val vehicles: List<AdminVehicle> = emptyList(),
)
@Serializable data class Society(val societyId: Long, val name: String)
@Serializable data class SocietiesResponse(val societies: List<Society>)
@Serializable data class SocietyRequest(val name: String)
@Serializable data class IdResponse(val societyId: Long? = null, val customerId: Long? = null, val employeeId: Long? = null, val vehicleId: Long? = null)
@Serializable data class PackageDto(val packageId: Long, val name: String, val monthlyPrice: String, val complimentaryServices: Int = 0)
@Serializable data class PackagesResponse(val packages: List<PackageDto>)
@Serializable data class NewVehicle(val registrationNumber: String)
@Serializable data class NewSubscription(val packageId: Long, val negotiatedPrice: String, val complimentaryAllowance: Int, val startDate: String)
@Serializable data class CreateCustomerRequest(
    val name: String, val mobile: String, val alternativeMobile: String? = null, val societyId: Long? = null,
    val buildingNumber: String? = null, val flatNumber: String? = null, val address: String? = null,
    val vehicles: List<NewVehicle> = emptyList(), val subscription: NewSubscription? = null, val preferredLanguage: String = "EN",
)
/** Sent as a JsonObject so nulls are transmitted (null = clear the field on the server). */
fun UpdateCustomerRequest.toJson() = kotlinx.serialization.json.buildJsonObject {
    fun s(k: String, v: String?) = put(k, if (v == null) kotlinx.serialization.json.JsonNull else kotlinx.serialization.json.JsonPrimitive(v))
    s("name", name); s("mobile", mobile); s("alternativeMobile", alternativeMobile); s("buildingNumber", buildingNumber)
    s("flatNumber", flatNumber); s("address", address); s("status", status); s("preferredLanguage", preferredLanguage)
    put("societyId", if (societyId == null) kotlinx.serialization.json.JsonNull else kotlinx.serialization.json.JsonPrimitive(societyId))
    put("whatsappOptIn", kotlinx.serialization.json.JsonPrimitive(whatsappOptIn)); put("reminderEnabled", kotlinx.serialization.json.JsonPrimitive(reminderEnabled))
}
data class UpdateCustomerRequest(
    val name: String, val mobile: String, val alternativeMobile: String?, val societyId: Long?, val buildingNumber: String?,
    val flatNumber: String?, val address: String?, val status: String, val preferredLanguage: String, val whatsappOptIn: Boolean, val reminderEnabled: Boolean,
)
@Serializable data class Employee(val employeeId: Long, val name: String, val mobile: String, val status: String)
@Serializable data class EmployeesResponse(val employees: List<Employee>)
@Serializable data class NewEmployee(val name: String, val mobile: String, val password: String)
@Serializable data class EmployeeUpdate(val name: String? = null, val status: String? = null, val newPassword: String? = null)
