package com.carwash.employee.ui

import android.Manifest
import android.annotation.SuppressLint
import android.content.pm.PackageManager
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.camera.core.*
import androidx.camera.lifecycle.ProcessCameraProvider
import androidx.camera.view.PreviewView
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalLifecycleOwner
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.ui.viewinterop.AndroidView
import androidx.core.content.ContextCompat
import coil.compose.AsyncImage
import com.carwash.employee.data.AppGraph
import com.carwash.employee.data.CustomerDto
import com.carwash.employee.sync.ImageUtil
import com.google.android.gms.location.LocationServices
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.tasks.await
import kotlinx.coroutines.withContext
import java.io.File
import java.util.UUID

// UNTESTED: written without compiling. Verify on a real phone (camera behaviour differs by device).
private const val MAX_PHOTOS = 2

@SuppressLint("MissingPermission")
@Composable
fun CameraScreen(customerId: Long, vehicleId: Long, onCancel: () -> Unit, onSaved: (String) -> Unit) {
    val ctx = LocalContext.current
    val repo = AppGraph.repo
    val scope = rememberCoroutineScope()
    val lifecycle = LocalLifecycleOwner.current

    var granted by remember { mutableStateOf(ContextCompat.checkSelfPermission(ctx, Manifest.permission.CAMERA) == PackageManager.PERMISSION_GRANTED) }
    val askPerms = rememberLauncherForActivityResult(ActivityResultContracts.RequestMultiplePermissions()) {
        granted = it[Manifest.permission.CAMERA] == true || granted
    }
    LaunchedEffect(Unit) {
        if (!granted) askPerms.launch(arrayOf(Manifest.permission.CAMERA, Manifest.permission.ACCESS_FINE_LOCATION))
    }

    var customer by remember { mutableStateOf<CustomerDto?>(null) }
    LaunchedEffect(customerId) { customer = runCatching { repo.customer(customerId) }.getOrNull() }

    val photos = remember { mutableStateListOf<File>() }
    var busy by remember { mutableStateOf(false) }
    var error by remember { mutableStateOf<String?>(null) }
    val capture = remember { ImageCapture.Builder().setCaptureMode(ImageCapture.CAPTURE_MODE_MINIMIZE_LATENCY).build() }

    if (!granted) {
        Column(Modifier.fillMaxSize().padding(24.dp), verticalArrangement = Arrangement.Center) {
            Text("Camera permission is needed to take the cleaning photo.", fontSize = 18.sp)
            Button({ askPerms.launch(arrayOf(Manifest.permission.CAMERA)) }, Modifier.fillMaxWidth().padding(top = 16.dp)) { Text("ALLOW CAMERA") }
            TextButton(onCancel) { Text("Cancel") }
        }
        return
    }

    Column(Modifier.fillMaxSize()) {
        Box(Modifier.weight(1f).fillMaxWidth()) {
            AndroidView(factory = { c ->
                val view = PreviewView(c)
                val fut = ProcessCameraProvider.getInstance(c)
                fut.addListener({
                    val provider = fut.get()
                    val preview = Preview.Builder().build().also { it.setSurfaceProvider(view.surfaceProvider) }
                    provider.unbindAll()
                    provider.bindToLifecycle(lifecycle, CameraSelector.DEFAULT_BACK_CAMERA, preview, capture)
                }, ContextCompat.getMainExecutor(c))
                view
            }, modifier = Modifier.fillMaxSize())
        }
        Column(Modifier.padding(12.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
            error?.let { Text(it, color = MaterialTheme.colorScheme.error) }
            if (photos.isNotEmpty()) LazyRow(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                itemsIndexed(photos) { i, f ->
                    Column(horizontalAlignment = Alignment.CenterHorizontally) {
                        AsyncImage(f, contentDescription = "Photo ${i + 1}", modifier = Modifier.size(90.dp))
                        TextButton({ f.delete(); photos.removeAt(i) }) { Text("Retake") }
                    }
                }
            }
            if (photos.size < MAX_PHOTOS) Button({
                busy = true; error = null
                val raw = File(ctx.cacheDir, "raw-${UUID.randomUUID()}.jpg")
                capture.takePicture(ImageCapture.OutputFileOptions.Builder(raw).build(), ContextCompat.getMainExecutor(ctx),
                    object : ImageCapture.OnImageSavedCallback {
                        override fun onImageSaved(r: ImageCapture.OutputFileResults) {
                            scope.launch {
                                try {
                                    val small = File(ctx.cacheDir, "cap-${UUID.randomUUID()}.jpg")
                                    withContext(Dispatchers.IO) { ImageUtil.compress(raw, small); raw.delete() }
                                    photos.add(small)
                                } catch (e: Exception) { error = "Could not process the photo. Try again." }
                                busy = false
                            }
                        }
                        override fun onError(e: ImageCaptureException) { error = "Camera error. Try again."; busy = false }
                    })
            }, Modifier.fillMaxWidth().heightIn(min = 64.dp), enabled = !busy) {
                Text(if (photos.isEmpty()) "TAKE PHOTO" else "ADD SECOND PHOTO (optional)", fontSize = 18.sp)
            }
            Button({
                val c = customer ?: return@Button
                val v = c.vehicles.firstOrNull { it.vehicleId == vehicleId } ?: return@Button
                busy = true
                scope.launch {
                    val loc = runCatching {
                        if (ContextCompat.checkSelfPermission(ctx, Manifest.permission.ACCESS_FINE_LOCATION) == PackageManager.PERMISSION_GRANTED)
                            LocationServices.getFusedLocationProviderClient(ctx).lastLocation.await() else null
                    }.getOrNull()
                    try {
                        val key = withContext(Dispatchers.IO) { repo.enqueue(c, v, photos.toList(), loc?.latitude, loc?.longitude) }
                        onSaved(key)
                    } catch (e: Exception) { error = "Could not save on this phone. Free some storage and try again."; busy = false }
                }
            }, Modifier.fillMaxWidth().heightIn(min = 64.dp), enabled = photos.isNotEmpty() && customer != null && !busy) {
                Text("CONFIRM CLEANING", fontSize = 20.sp)
            }
            TextButton(onCancel, Modifier.fillMaxWidth()) { Text("Cancel") }
        }
    }
}
