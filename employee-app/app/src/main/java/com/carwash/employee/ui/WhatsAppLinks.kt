package com.carwash.employee.ui

import android.content.Context
import android.content.Intent
import android.net.Uri
import androidx.core.content.FileProvider
import java.io.File
import java.net.URLEncoder
import java.time.Instant
import java.time.ZoneId
import java.time.format.DateTimeFormatter
import java.util.Locale

object WhatsAppLinks {
    private val IST = ZoneId.of("Asia/Kolkata")

    /** "9876543210" / "+91 98765 43210" / "919876543210" -> "919876543210". Returns null if not a valid Indian mobile. */
    fun normalizeNumber(raw: String?): String? {
        val d = raw.orEmpty().filter { it.isDigit() }
        val ten = when {
            d.length == 10 -> d
            d.length == 12 && d.startsWith("91") -> d.substring(2)
            d.length == 11 && d.startsWith("0") -> d.substring(1)
            else -> return null
        }
        return if (ten[0] in '6'..'9') "91$ten" else null
    }

    fun message(serviceTimestampIso: String, vehicleReg: String): String {
        val t = Instant.parse(serviceTimestampIso).atZone(IST)
        val date = DateTimeFormatter.ofPattern("dd MMM yyyy", Locale.ENGLISH).format(t)
        val time = DateTimeFormatter.ofPattern("hh:mm a", Locale.ENGLISH).format(t)
        return "Hello! Your car cleaning has been completed.\n\nDate: $date\nTime: $time\nVehicle: $vehicleReg\n\nThank you for choosing us!"
    }

    fun url(number: String, text: String): String =
        "https://wa.me/$number?text=" + URLEncoder.encode(text, "UTF-8").replace("+", "%20")

    /** Opens the chat with the text pre-filled. The employee still has to press Send. */
    fun openChat(ctx: Context, number: String, text: String) {
        ctx.startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(url(number, text))).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
    }

    /** Shares the photo through the Android share sheet (WhatsApp can be picked there). */
    fun sharePhoto(ctx: Context, photo: File, text: String) {
        val uri = FileProvider.getUriForFile(ctx, "${ctx.packageName}.fileprovider", photo)
        val send = Intent(Intent.ACTION_SEND).apply {
            type = "image/jpeg"; putExtra(Intent.EXTRA_STREAM, uri); putExtra(Intent.EXTRA_TEXT, text)
            addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
        }
        ctx.startActivity(Intent.createChooser(send, null).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
    }
}
