package com.carwash.employee.ui

import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import coil.compose.AsyncImage
import com.carwash.employee.data.*
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import retrofit2.HttpException
import java.io.File
import java.io.IOException
import java.time.Instant
import java.time.ZoneId
import java.time.format.DateTimeFormatter
import java.util.Locale

// UNTESTED UI: written without compiling. Fix any compile errors in Android Studio.

val BigButton = Modifier.fillMaxWidth().heightIn(min = 64.dp)
private val Ist = ZoneId.of("Asia/Kolkata")
fun fmt(iso: String): String =
    DateTimeFormatter.ofPattern("dd MMM yyyy, hh:mm a", Locale.ENGLISH).format(Instant.parse(iso).atZone(Ist))

fun friendly(e: Throwable): String = when {
    e is HttpException && e.code() == 401 -> "Wrong mobile number or password."
    e is HttpException && e.code() == 429 -> "Too many attempts. Please wait a few minutes."
    e is IOException -> "No internet. Please try again."
    else -> "Something went wrong. Please try again."
}

@Composable
fun LoginScreen(onDone: (admin: Boolean) -> Unit) {
    val repo = AppGraph.repo
    val scope = rememberCoroutineScope()
    var mobile by remember { mutableStateOf("") }
    var pass by remember { mutableStateOf("") }
    var busy by remember { mutableStateOf(false) }
    var admin by remember { mutableStateOf(false) }
    var error by remember { mutableStateOf<String?>(null) }
    Column(Modifier.fillMaxSize().padding(24.dp), verticalArrangement = Arrangement.Center) {
        Text("Car Cleaning", fontSize = 32.sp)
        Spacer(Modifier.height(16.dp))
        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            FilterChip(!admin, { admin = false }, label = { Text("Employee") })
            FilterChip(admin, { admin = true }, label = { Text("Admin") })
        }
        Spacer(Modifier.height(16.dp))
        OutlinedTextField(mobile, { mobile = it.filter(Char::isDigit).take(10) }, label = { Text("Mobile number") },
            keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Phone), singleLine = true, modifier = Modifier.fillMaxWidth())
        Spacer(Modifier.height(12.dp))
        OutlinedTextField(pass, { pass = it }, label = { Text("Password") }, visualTransformation = PasswordVisualTransformation(),
            keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Password), singleLine = true, modifier = Modifier.fillMaxWidth())
        error?.let { Text(it, color = MaterialTheme.colorScheme.error, modifier = Modifier.padding(top = 8.dp)) }
        Spacer(Modifier.height(20.dp))
        Button(onClick = {
            busy = true; error = null
            scope.launch {
                try { repo.login(mobile, pass, admin); onDone(admin) } catch (e: Exception) { error = friendly(e) } finally { busy = false }
            }
        }, enabled = !busy && mobile.length == 10 && pass.isNotEmpty(), modifier = BigButton) {
            if (busy) CircularProgressIndicator(Modifier.size(24.dp)) else Text("LOGIN", fontSize = 20.sp)
        }
    }
}

@Composable
fun SearchScreen(onOpen: (Long) -> Unit, onUploads: () -> Unit, onLogout: () -> Unit) {
    val repo = AppGraph.repo
    val scope = rememberCoroutineScope()
    var q by remember { mutableStateOf("") }
    var out by remember { mutableStateOf(SearchOutcome(emptyList(), false)) }
    var error by remember { mutableStateOf<String?>(null) }
    val unsynced by repo.db.pending().unsyncedCount().collectAsState(initial = 0)

    // 300 ms debounce; LaunchedEffect cancels the previous search when q changes.
    LaunchedEffect(q) {
        error = null
        if (q.isBlank()) { out = SearchOutcome(emptyList(), false); return@LaunchedEffect }
        delay(300)
        try { out = repo.search(q.trim()) } catch (e: Exception) { error = friendly(e) }
    }
    Column(Modifier.fillMaxSize().padding(16.dp)) {
        Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween, verticalAlignment = Alignment.CenterVertically) {
            Text("Hello ${repo.tokens.userName.orEmpty()}", fontSize = 18.sp)
            TextButton(onClick = { scope.launch { repo.logout(); onLogout() } }) { Text("Logout") }
        }
        OutlinedTextField(q, { q = it }, label = { Text("Flat, building, name, mobile or vehicle number") },
            singleLine = true, modifier = Modifier.fillMaxWidth())
        if (out.offline) Text("Offline - showing customers saved on this phone", color = MaterialTheme.colorScheme.tertiary)
        error?.let { Text(it, color = MaterialTheme.colorScheme.error) }
        if (unsynced > 0) {
            OutlinedButton(onClick = onUploads, modifier = Modifier.fillMaxWidth().padding(vertical = 8.dp)) {
                Text("$unsynced cleaning(s) waiting to upload - tap to view")
            }
        } else TextButton(onClick = onUploads) { Text("Upload status") }
        LazyColumn(verticalArrangement = Arrangement.spacedBy(8.dp)) {
            items(out.results, key = { it.customerId }) { c ->
                Card(onClick = { onOpen(c.customerId) }, modifier = Modifier.fillMaxWidth()) {
                    Column(Modifier.padding(16.dp)) {
                        Text(c.name, fontSize = 20.sp)
                        Text(listOfNotNull(c.society, c.building?.let { "Bldg $it" }, c.flat?.let { "Flat $it" }).joinToString(" - "))
                        Text(c.vehicles.joinToString("   ") { it.reg })
                    }
                }
            }
            if (q.isNotBlank() && out.results.isEmpty() && error == null) item { Text("No matching customer.") }
        }
    }
}

@Composable
fun CustomerScreen(id: Long, onBack: () -> Unit, onHistory: (Long) -> Unit, onCapture: (Long) -> Unit) {
    val repo = AppGraph.repo
    var c by remember { mutableStateOf<CustomerDto?>(null) }
    var error by remember { mutableStateOf<String?>(null) }
    var vehicleId by remember { mutableStateOf<Long?>(null) }
    LaunchedEffect(id) {
        try { c = repo.customer(id); vehicleId = c!!.vehicles.firstOrNull()?.vehicleId } catch (e: Exception) { error = friendly(e) }
    }
    Column(Modifier.fillMaxSize().padding(16.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
        TextButton(onClick = onBack) { Text("< Back") }
        error?.let { Text(it, color = MaterialTheme.colorScheme.error) }
        c?.let { cu ->
            Text(cu.name, fontSize = 26.sp)
            Text(listOfNotNull(cu.society, cu.building?.let { "Bldg $it" }, cu.flat?.let { "Flat $it" }).joinToString(" - "), fontSize = 18.sp)
            if (cu.vehicles.isEmpty()) Text("No vehicle on file. Ask the admin to add one.")
            cu.vehicles.forEach { v ->
                val selected = vehicleId == v.vehicleId
                if (selected) Button({ vehicleId = v.vehicleId }, BigButton.heightIn(min = 48.dp)) { Text(v.reg, fontSize = 20.sp) }
                else OutlinedButton({ vehicleId = v.vehicleId }, BigButton.heightIn(min = 48.dp)) { Text(v.reg, fontSize = 20.sp) }
            }
            Spacer(Modifier.height(8.dp))
            Button({ onHistory(vehicleId!!) }, BigButton, enabled = vehicleId != null) { Text("HISTORY", fontSize = 20.sp) }
            Button({ onCapture(vehicleId!!) }, BigButton, enabled = vehicleId != null) { Text("TAKE TODAY'S PHOTO", fontSize = 20.sp) }
        }
    }
}

@Composable
fun HistoryScreen(vehicleId: Long, onBack: () -> Unit) {
    val repo = AppGraph.repo
    val scope = rememberCoroutineScope()
    var items by remember { mutableStateOf<List<HistoryItem>>(emptyList()) }
    var cursor by remember { mutableStateOf<String?>(null) }
    var loaded by remember { mutableStateOf(false) }
    var error by remember { mutableStateOf<String?>(null) }
    var big by remember { mutableStateOf<String?>(null) }
    fun load() = scope.launch {
        try {
            val r = repo.history(vehicleId, cursor)
            items = items + r.items; cursor = r.nextCursor; loaded = true; error = null
        } catch (e: Exception) { error = friendly(e) }
    }
    LaunchedEffect(vehicleId) { load() }
    Column(Modifier.fillMaxSize().padding(16.dp)) {
        TextButton(onClick = onBack) { Text("< Back") }
        error?.let { Text(it, color = MaterialTheme.colorScheme.error) }
        if (loaded && items.isEmpty()) Text("No cleaning recorded yet.")
        LazyColumn(verticalArrangement = Arrangement.spacedBy(12.dp)) {
            items(items, key = { it.serviceId }) { h ->
                Card(Modifier.fillMaxWidth()) {
                    Column(Modifier.padding(12.dp)) {
                        Text(fmt(h.timestamp), fontSize = 18.sp)
                        Text("By ${h.employeeName}")
                        h.photos.forEach { p ->
                            if (p.status == "ACTIVE" && p.thumbUrl != null)
                                AsyncImage(p.thumbUrl, contentDescription = "Cleaning photo (tap to enlarge)", modifier = Modifier.fillMaxWidth().heightIn(max = 220.dp).padding(top = 8.dp).clickable { big = p.url ?: p.thumbUrl })
                            else Text(p.message ?: "Photo unavailable.", modifier = Modifier.padding(top = 8.dp))
                        }
                    }
                }
            }
            if (cursor != null) item { OutlinedButton({ load() }, Modifier.fillMaxWidth()) { Text("Load older") } }
        }
    }
    big?.let { BigPhoto(it) { big = null } }
}

@Composable
private fun BigPhoto(url: String, onClose: () -> Unit) {
    androidx.compose.ui.window.Dialog(onClose) { AsyncImage(url, contentDescription = "Cleaning photo", modifier = Modifier.fillMaxWidth().clickable { onClose() }) }
}

@Composable
fun SuccessScreen(key: String, onDone: () -> Unit) {
    val ctx = LocalContext.current
    val repo = AppGraph.repo
    val scope = rememberCoroutineScope()
    val rec by repo.db.pending().observe(key).collectAsState(initial = null)
    var photo by remember { mutableStateOf<File?>(null) }
    LaunchedEffect(key) { photo = repo.db.pending().photos(key).firstOrNull()?.let { File(it.filePath) } }
    val r = rec
    Column(Modifier.fillMaxSize().padding(24.dp), verticalArrangement = Arrangement.Center, horizontalAlignment = Alignment.CenterHorizontally) {
        when (r?.state) {
            SyncState.DONE -> Text("Cleaning successfully recorded!", fontSize = 26.sp)
            SyncState.FAILED -> Text("Could not upload: ${r.lastError}. See Upload status.", color = MaterialTheme.colorScheme.error)
            else -> Text("Saved on this phone - will upload automatically.", fontSize = 22.sp)
        }
        Spacer(Modifier.height(24.dp))
        if (r != null) {
            val number = WhatsAppLinks.normalizeNumber(r.whatsappNumber)
            // The message needs the SERVER time; before upload we use the time captured on the phone.
            val text = WhatsAppLinks.message(r.serviceTimestamp ?: r.capturedAtIso, r.vehicleReg)
            Button({ WhatsAppLinks.openChat(ctx, number!!, text) }, BigButton, enabled = number != null) { Text("SEND WHATSAPP MESSAGE", fontSize = 18.sp) }
            Spacer(Modifier.height(12.dp))
            OutlinedButton({ photo?.let { WhatsAppLinks.sharePhoto(ctx, it, text) } }, BigButton, enabled = photo?.exists() == true) { Text("SHARE PHOTO", fontSize = 18.sp) }
            if (number == null) Text("No valid WhatsApp number for this customer.", modifier = Modifier.padding(top = 8.dp))
        }
        Spacer(Modifier.height(24.dp))
        Button(onDone, BigButton) { Text("DONE", fontSize = 20.sp) }
    }
}

@Composable
fun UploadsScreen(onBack: () -> Unit) {
    val repo = AppGraph.repo
    val scope = rememberCoroutineScope()
    val list by repo.db.pending().recent().collectAsState(initial = emptyList())
    Column(Modifier.fillMaxSize().padding(16.dp)) {
        TextButton(onClick = onBack) { Text("< Back") }
        Text("Upload status", fontSize = 24.sp)
        LazyColumn(verticalArrangement = Arrangement.spacedBy(8.dp), modifier = Modifier.padding(top = 8.dp)) {
            items(list, key = { it.idempotencyKey }) { s ->
                Card(Modifier.fillMaxWidth()) {
                    Column(Modifier.padding(12.dp)) {
                        Text("${s.vehicleReg} - ${s.customerName}")
                        Text(fmt(s.capturedAtIso))
                        Text(when (s.state) { SyncState.DONE -> "Uploaded"; SyncState.PENDING -> "Waiting to upload (tries: ${s.attempts})"; SyncState.FAILED -> "FAILED: ${s.lastError}" })
                        if (s.state == SyncState.FAILED) OutlinedButton({ scope.launch { repo.retry(s.idempotencyKey) } }) { Text("Retry") }
                    }
                }
            }
        }
    }
}
