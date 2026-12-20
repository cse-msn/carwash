package com.carwash.employee.data

import okhttp3.MultipartBody
import retrofit2.http.*

interface Api {
    @POST("api/auth/employee/login") suspend fun login(@Body body: LoginRequest): LoginResponse
    @POST("api/auth/admin/login") suspend fun adminLogin(@Body body: LoginRequest): LoginResponse

    @GET("api/admin/dashboard") suspend fun dashboard(): DashboardDto
    @GET("api/admin/customers/{id}") suspend fun adminCustomer(@Path("id") id: Long): AdminCustomer
    @POST("api/admin/customers") suspend fun createCustomer(@Body b: CreateCustomerRequest): IdResponse
    @PUT("api/admin/customers/{id}") suspend fun updateCustomer(@Path("id") id: Long, @Body b: kotlinx.serialization.json.JsonObject)
    @POST("api/admin/customers/{id}/vehicles") suspend fun addVehicle(@Path("id") id: Long, @Body b: NewVehicle): IdResponse
    @GET("api/admin/societies") suspend fun societies(): SocietiesResponse
    @POST("api/admin/societies") suspend fun createSociety(@Body b: SocietyRequest): IdResponse
    @GET("api/admin/packages") suspend fun packages(): PackagesResponse
    @GET("api/admin/employees") suspend fun employees(): EmployeesResponse
    @POST("api/admin/employees") suspend fun createEmployee(@Body b: NewEmployee): IdResponse
    @PUT("api/admin/employees/{id}") suspend fun updateEmployee(@Path("id") id: Long, @Body b: EmployeeUpdate)
    @GET("api/payments/outstanding") suspend fun outstanding(@Query("status") status: String = "DUE", @Query("limit") limit: Int = 100): OutstandingResponse
    @GET("api/payments/customer/{id}") suspend fun ledger(@Path("id") id: Long): LedgerResponse
    @POST("api/payments") suspend fun pay(@Body b: PaymentRequest): PaymentResult
    @POST("api/payments/{id}/reverse") suspend fun reversePayment(@Path("id") id: Long, @Body b: ReasonRequest)

    @GET("api/reminders/queue") suspend fun reminderQueue(): QueueResponse
    @POST("api/reminders/run") suspend fun reminderRun(): RunResponse
    @POST("api/reminders/claim") suspend fun reminderClaim(): retrofit2.Response<ClaimResponse>
    @POST("api/reminders/{id}/opened") suspend fun reminderOpened(@Path("id") id: Long): Reminder
    @POST("api/reminders/{id}/confirm-sent") suspend fun reminderSent(@Path("id") id: Long, @Body b: ConfirmRequest): Reminder
    @POST("api/reminders/{id}/skip") suspend fun reminderSkip(@Path("id") id: Long, @Body b: ReasonRequest): Reminder
    @POST("api/reminders/{id}/fail") suspend fun reminderFail(@Path("id") id: Long, @Body b: ReasonRequest): Reminder
    @POST("api/auth/logout") suspend fun logout(@Body body: RefreshRequest)

    @GET("api/customers/search") suspend fun search(@Query("q") q: String): SearchResponse
    @GET("api/customers/{id}") suspend fun customer(@Path("id") id: Long): CustomerDto

    @POST("api/services") suspend fun createService(@Body body: CreateServiceRequest): CreateServiceResponse

    @Multipart
    @POST("api/services/{id}/photos")
    suspend fun uploadPhoto(
        @Path("id") serviceId: String,
        @Header("Idempotency-Key") key: String,
        @Part file: MultipartBody.Part,
    ): PhotoUploadResponse

    @GET("api/vehicles/{id}/history")
    suspend fun history(
        @Path("id") vehicleId: Long,
        @Query("cursor") cursor: String? = null,
        @Query("limit") limit: Int = 30,
    ): HistoryResponse
}
