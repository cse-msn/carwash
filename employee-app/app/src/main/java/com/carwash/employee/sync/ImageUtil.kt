package com.carwash.employee.sync

import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.Matrix
import androidx.exifinterface.media.ExifInterface
import java.io.File
import java.io.FileOutputStream

object ImageUtil {
    const val MAX_SIDE = 1600
    const val QUALITY = 80

    /** Pure helper: scale so the longest side is <= max (never upscales). */
    fun scaledSize(w: Int, h: Int, max: Int = MAX_SIDE): Pair<Int, Int> {
        val longest = maxOf(w, h)
        if (longest <= max) return w to h
        val f = max.toDouble() / longest
        return maxOf(1, Math.round(w * f).toInt()) to maxOf(1, Math.round(h * f).toInt())
    }

    /** Pure helper: EXIF orientation -> clockwise degrees. */
    fun rotationDegrees(orientation: Int): Int = when (orientation) {
        ExifInterface.ORIENTATION_ROTATE_90 -> 90
        ExifInterface.ORIENTATION_ROTATE_180 -> 180
        ExifInterface.ORIENTATION_ROTATE_270 -> 270
        else -> 0
    }

    /** Decode (down-sampled), apply EXIF rotation, scale to 1600px, write JPEG q80 to [dest]. */
    fun compress(src: File, dest: File) {
        val bounds = BitmapFactory.Options().apply { inJustDecodeBounds = true }
        BitmapFactory.decodeFile(src.absolutePath, bounds)
        var sample = 1
        while (maxOf(bounds.outWidth, bounds.outHeight) / (sample * 2) >= MAX_SIDE) sample *= 2
        val decoded = BitmapFactory.decodeFile(src.absolutePath, BitmapFactory.Options().apply { inSampleSize = sample })
            ?: error("Cannot decode photo")
        val deg = rotationDegrees(ExifInterface(src.absolutePath).getAttributeInt(ExifInterface.TAG_ORIENTATION, ExifInterface.ORIENTATION_NORMAL))
        val (w, h) = scaledSize(decoded.width, decoded.height)
        val m = Matrix().apply { if (deg != 0) postRotate(deg.toFloat()) }
        val scaled = Bitmap.createScaledBitmap(decoded, w, h, true)
        val out = Bitmap.createBitmap(scaled, 0, 0, scaled.width, scaled.height, m, true)
        FileOutputStream(dest).use { out.compress(Bitmap.CompressFormat.JPEG, QUALITY, it) }
        if (scaled !== decoded) decoded.recycle()
        if (out !== scaled) scaled.recycle()
        out.recycle()
    }
}
