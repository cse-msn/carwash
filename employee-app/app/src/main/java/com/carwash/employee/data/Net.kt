package com.carwash.employee.data

import com.carwash.employee.BuildConfig
import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.serialization.json.Json
import kotlinx.serialization.encodeToString
import kotlinx.serialization.decodeFromString
import okhttp3.*
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.RequestBody.Companion.toRequestBody
import retrofit2.Retrofit
import retrofit2.converter.kotlinx.serialization.asConverterFactory
import java.util.concurrent.TimeUnit

val AppJson = Json { ignoreUnknownKeys = true; explicitNulls = false; encodeDefaults = true }

/** Emits when the refresh token is rejected: UI must return to the login screen. */
val sessionExpired = MutableSharedFlow<Unit>(extraBufferCapacity = 1)

private class AuthInterceptor(private val tokens: TokenStore) : Interceptor {
    override fun intercept(chain: Interceptor.Chain): Response {
        val b = chain.request().newBuilder()
        // Never attach the token to login/refresh calls.
        if (!chain.request().url.encodedPath.contains("/auth/")) tokens.access?.let { b.header("Authorization", "Bearer $it") }
        return chain.proceed(b.build())
    }
}

/** On 401: rotate the refresh token once (synchronized) and retry. Refresh rejected => session expired. */
private class RefreshAuthenticator(private val tokens: TokenStore, private val baseUrl: String) : Authenticator {
    private val plain = OkHttpClient.Builder().connectTimeout(15, TimeUnit.SECONDS).readTimeout(20, TimeUnit.SECONDS).build()

    @Synchronized
    override fun authenticate(route: Route?, response: Response): Request? {
        if (response.request.url.encodedPath.contains("/auth/")) return null
        if (responseCount(response) >= 2) return null
        val sentWith = response.request.header("Authorization")?.removePrefix("Bearer ")
        // Another thread may already have refreshed.
        val current = tokens.access
        if (current != null && current != sentWith) return response.request.newBuilder().header("Authorization", "Bearer $current").build()

        val refresh = tokens.refresh ?: return null
        val body = AppJson.encodeToString(RefreshRequest(refresh)).toRequestBody("application/json".toMediaType())
        val call = plain.newCall(Request.Builder().url(baseUrl + "api/auth/refresh").post(body).build())
        try {
            call.execute().use { r ->
                if (r.code == 401 || r.code == 403) { tokens.clear(); sessionExpired.tryEmit(Unit); return null }
                if (!r.isSuccessful) return null // server trouble: keep the session, caller will retry later
                val out = AppJson.decodeFromString<RefreshResponse>(r.body!!.string())
                tokens.save(out.accessToken, out.refreshToken)
                return response.request.newBuilder().header("Authorization", "Bearer ${out.accessToken}").build()
            }
        } catch (e: java.io.IOException) { return null }
    }

    private fun responseCount(r: Response): Int { var n = 1; var p = r.priorResponse; while (p != null) { n++; p = p.priorResponse }; return n }
}

object Net {
    fun baseUrl(): String = BuildConfig.API_BASE_URL.trimEnd('/') + "/"

    fun api(tokens: TokenStore): Api {
        val client = OkHttpClient.Builder()
            .connectTimeout(15, TimeUnit.SECONDS).readTimeout(30, TimeUnit.SECONDS).writeTimeout(60, TimeUnit.SECONDS)
            .addInterceptor(AuthInterceptor(tokens))
            .authenticator(RefreshAuthenticator(tokens, baseUrl()))
            .build() // no body logging: requests carry tokens and customer data
        return Retrofit.Builder().baseUrl(baseUrl()).client(client)
            .addConverterFactory(AppJson.asConverterFactory("application/json".toMediaType()))
            .build().create(Api::class.java)
    }
}
