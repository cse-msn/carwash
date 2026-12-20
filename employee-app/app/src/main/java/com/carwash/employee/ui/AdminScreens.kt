package com.carwash.employee.ui

import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.carwash.employee.data.*
import kotlinx.coroutines.launch
import retrofit2.HttpException
import java.io.IOException

// Admin screens share the employee app. The server enforces every permission; hiding buttons here is only a convenience.

private val Big = Modifier.fillMaxWidth().heightIn(min = 56.dp)

private fun adminErr(e: Throwable): String = when {
    e is HttpException && e.code() == 403 -> "You do not have permission for this."
    e is HttpException && e.code() == 409 -> "That action is no longer possible (already done or taken by someone else)."
    e is HttpException && e.code() == 400 -> "Please check the values you entered."
    e is IOException -> "No internet. Please try again."
    else -> "Something went wrong. Please try again."
}
private fun rupees(s: String): String {
    val n = s.toBigDecimalOrNull() ?: return "₹$s"
    return "₹" + (if (n.stripTrailingZeros().scale() <= 0) n.setScale(0).toPlainString() else n.setScale(2).toPlainString())
}

@Composable
fun AdminHomeScreen(onOutstanding: () -> Unit, onReminders: () -> Unit, onAddCustomer: () -> Unit, onEmployees: () -> Unit, onCustomer: (Long) -> Unit, onLogout: () -> Unit) {
    val repo = AppGraph.repo
    val scope = rememberCoroutineScope()
    var d by remember { mutableStateOf<DashboardDto?>(null) }
    var msg by remember { mutableStateOf<String?>(null) }
    var q by remember { mutableStateOf("") }
    var found by remember { mutableStateOf<List<CustomerDto>>(emptyList()) }
    LaunchedEffect(Unit) {
        if (repo.tokens.can("dashboard")) try { d = repo.api.dashboard() } catch (e: Exception) { msg = adminErr(e) }
    }
    Column(Modifier.fillMaxSize().padding(16.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
        Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween) {
            Text("Admin: ${repo.tokens.userName ?: ""}", fontSize = 20.sp)
            TextButton(onClick = { scope.launch { repo.logout(); onLogout() } }) { Text("Logout") }
        }
        msg?.let { Text(it, color = MaterialTheme.colorScheme.error) }
        d?.let {
            Card(Modifier.fillMaxWidth()) {
                Column(Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
                    Text("Cleanings: today ${it.cleaningsToday} · week ${it.cleaningsThisWeek} · month ${it.cleaningsThisMonth}")
                    Text("Outstanding: ${rupees(it.totalOutstanding)} from ${it.customersWithDues} customers", fontSize = 18.sp)
                    Text("This month: billed ${rupees(it.billedThisMonth)} · collected ${rupees(it.collectedThisMonth)}")
                    Text("Active customers: ${it.activeCustomers}")
                }
            }
        }
        if (repo.tokens.can("payments")) Button(onOutstanding, Big) { Text("Payments / Outstanding") }
        if (repo.tokens.can("reminders")) Button(onReminders, Big) { Text("WhatsApp reminders") }
        if (repo.tokens.can("customers")) Button(onAddCustomer, Big) { Text("Add customer") }
        if (repo.tokens.can("employees")) Button(onEmployees, Big) { Text("Employees") }
        OutlinedTextField(q, {
            q = it
            if (it.trim().length >= 2) scope.launch { try { found = repo.api.search(it.trim()).results } catch (_: Exception) { found = emptyList() } } else found = emptyList()
        }, label = { Text("Find customer (flat, name, vehicle)") }, singleLine = true, modifier = Modifier.fillMaxWidth())
        LazyColumn { items(found) { c ->
            ListItem(headlineContent = { Text(c.name) }, supportingContent = { Text(listOfNotNull(c.society, c.building, c.flat).joinToString(" · ")) },
                modifier = Modifier.clickable { onCustomer(c.customerId) })
        } }
    }
}

@Composable
fun OutstandingScreen(onOpen: (Long) -> Unit, onBack: () -> Unit) {
    val repo = AppGraph.repo
    var rows by remember { mutableStateOf<List<OutstandingRow>?>(null) }
    var err by remember { mutableStateOf<String?>(null) }
    LaunchedEffect(Unit) { try { rows = repo.api.outstanding().rows } catch (e: Exception) { err = adminErr(e) } }
    Column(Modifier.fillMaxSize().padding(16.dp)) {
        TextButton(onBack) { Text("‹ Back") }
        Text("Customers who owe money", fontSize = 20.sp)
        err?.let { Text(it, color = MaterialTheme.colorScheme.error) }
        if (rows == null && err == null) CircularProgressIndicator()
        rows?.let { r ->
            if (r.isEmpty()) Text("Nobody owes anything.")
            LazyColumn { items(r) { x ->
                ListItem(
                    headlineContent = { Text("${x.name} - ${rupees(x.outstanding)}") },
                    supportingContent = { Text(listOfNotNull(x.society, x.building, x.flat, x.`package`).joinToString(" · ")) },
                    modifier = Modifier.clickable { onOpen(x.customerId) })
                HorizontalDivider()
            } }
        }
    }
}

@Composable
fun AdminCustomerScreen(id: Long, onEdit: () -> Unit, onPhotos: (Long) -> Unit, onBack: () -> Unit) {
    val repo = AppGraph.repo
    val scope = rememberCoroutineScope()
    var cust by remember { mutableStateOf<CustomerDto?>(null) }
    var led by remember { mutableStateOf<LedgerResponse?>(null) }
    var err by remember { mutableStateOf<String?>(null) }
    var payDlg by remember { mutableStateOf(false) }
    var revDlg by remember { mutableStateOf<LedgerEntry?>(null) }
    var info by remember { mutableStateOf<String?>(null) }
    fun load() = scope.launch {
        try { cust = repo.api.customer(id); if (repo.tokens.can("payments")) led = repo.api.ledger(id) } catch (e: Exception) { err = adminErr(e) }
    }
    LaunchedEffect(id) { load() }
    Column(Modifier.fillMaxSize().padding(16.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
        TextButton(onBack) { Text("‹ Back") }
        cust?.let { Text(it.name, fontSize = 22.sp); Text(listOfNotNull(it.society, it.building, it.flat).joinToString(" · ")) }
        err?.let { Text(it, color = MaterialTheme.colorScheme.error) }
        info?.let { Text(it) }
        if (repo.tokens.can("customers")) OutlinedButton(onEdit, Big) { Text("EDIT CUSTOMER") }
        cust?.vehicles?.forEach { v -> OutlinedButton({ onPhotos(v.vehicleId) }, Big) { Text("Photos: ${v.reg}") } }
        led?.let { l ->
            Text("Outstanding: ${rupees(l.outstanding)}", fontSize = 20.sp)
            Text("Billed ${rupees(l.totalBilled)} · Paid ${rupees(l.totalPaid)}")
            Button({ payDlg = true }, Big) { Text("RECORD PAYMENT") }
            LazyColumn(Modifier.weight(1f)) { items(l.entries.reversed()) { e ->
                ListItem(
                    headlineContent = { Text("${e.kind}: ${rupees(e.amount)}  → balance ${rupees(e.balance)}") },
                    supportingContent = { Text(listOfNotNull(e.date ?: e.at.take(10), e.mode, e.reference, e.description).joinToString(" · ")) },
                    modifier = if (e.kind == "PAYMENT" && repo.tokens.can("reverse_payment")) Modifier.clickable { revDlg = e } else Modifier)
                HorizontalDivider()
            } }
            if (repo.tokens.can("reverse_payment")) Text("Tap a payment to reverse it (kept in history).", fontSize = 12.sp)
        }
    }
    if (payDlg) PaymentDialog(onDismiss = { payDlg = false }) { amount, mode, ref ->
        scope.launch {
            try {
                val r = repo.api.pay(PaymentRequest(id, amount, mode, ref.ifBlank { null }))
                info = "Saved. Outstanding ${rupees(r.previousOutstanding)} → ${rupees(r.outstanding)}"; err = null; payDlg = false; load()
            } catch (e: Exception) { err = adminErr(e); payDlg = false }
        }
    }
    revDlg?.let { e ->
        var reason by remember(e) { mutableStateOf("") }
        AlertDialog(onDismissRequest = { revDlg = null }, title = { Text("Reverse payment of ${rupees(e.amount.removePrefix("-"))}?") },
            text = { OutlinedTextField(reason, { reason = it }, label = { Text("Reason (required)") }) },
            confirmButton = { TextButton(enabled = reason.trim().length >= 3, onClick = {
                scope.launch { try { repo.api.reversePayment(e.id, ReasonRequest(reason.trim())); info = "Payment reversed."; err = null; load() } catch (x: Exception) { err = adminErr(x) }; revDlg = null }
            }) { Text("REVERSE") } },
            dismissButton = { TextButton({ revDlg = null }) { Text("Cancel") } })
    }
}

@Composable
private fun PaymentDialog(onDismiss: () -> Unit, onSave: (String, String, String) -> Unit) {
    var amount by remember { mutableStateOf("") }
    var mode by remember { mutableStateOf("UPI") }
    var ref by remember { mutableStateOf("") }
    val valid = Regex("^\\d{1,8}(\\.\\d{1,2})?$").matches(amount) && (amount.toBigDecimalOrNull()?.signum() ?: 0) > 0
    AlertDialog(onDismissRequest = onDismiss, title = { Text("Record payment") },
        text = {
            Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                OutlinedTextField(amount, { amount = it.filter { c -> c.isDigit() || c == '.' } }, label = { Text("Amount (₹)") }, singleLine = true,
                    keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Decimal))
                Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                    listOf("CASH", "UPI", "BANK_TRANSFER").forEach { m -> FilterChip(mode == m, { mode = m }, label = { Text(m.replace("_", " ")) }) }
                }
                OutlinedTextField(ref, { ref = it.take(100) }, label = { Text("Reference (optional)") }, singleLine = true)
            }
        },
        confirmButton = { TextButton(enabled = valid, onClick = { onSave(amount, mode, ref.trim()) }) { Text("SAVE") } },
        dismissButton = { TextButton(onDismiss) { Text("Cancel") } })
}

@Composable
fun RemindersScreen(onBack: () -> Unit) {
    val repo = AppGraph.repo
    val ctx = LocalContext.current
    val scope = rememberCoroutineScope()
    var sum by remember { mutableStateOf<RemSummary?>(null) }
    var cur by remember { mutableStateOf<ClaimResponse?>(null) }
    var text by remember { mutableStateOf("") }
    var err by remember { mutableStateOf<String?>(null) }
    var empty by remember { mutableStateOf(false) }
    var busy by remember { mutableStateOf(false) }
    fun refresh() = scope.launch { try { sum = repo.api.reminderQueue().summary } catch (e: Exception) { err = adminErr(e) } }
    fun next() = scope.launch {
        busy = true; err = null
        try {
            val r = repo.api.reminderClaim()
            if (r.code() == 204) { cur = null; empty = true } else if (r.isSuccessful) { cur = r.body(); text = cur?.message.orEmpty(); empty = false } else throw HttpException(r)
            refresh()
        } catch (e: Exception) { err = adminErr(e) } finally { busy = false }
    }
    fun finish(call: suspend (Long) -> Unit) = scope.launch {
        val c = cur ?: return@launch
        busy = true
        try { call(c.reminderId); cur = null; err = null; next() } catch (e: Exception) { err = adminErr(e) } finally { busy = false }
    }
    LaunchedEffect(Unit) { refresh() }
    Column(Modifier.fillMaxSize().padding(16.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
        TextButton(onBack) { Text("‹ Back") }
        Text("WhatsApp reminders", fontSize = 22.sp)
        sum?.let { Text("Today: ${it.done} of ${it.total} done · ${it.remaining} left") }
        err?.let { Text(it, color = MaterialTheme.colorScheme.error) }
        val c = cur
        if (c == null) {
            if (empty) Text("No more reminders in the queue.")
            Button({ next() }, Big, enabled = !busy) { Text("GET NEXT CUSTOMER") }
            OutlinedButton({ scope.launch { try { val r = repo.api.reminderRun(); sum = r.summary; err = null } catch (e: Exception) { err = adminErr(e) } } }, Big) { Text("Create today's queue now") }
        } else {
            Card(Modifier.fillMaxWidth()) {
                Column(Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                    Text(c.customer.name, fontSize = 20.sp)
                    Text(listOfNotNull(c.customer.society, c.customer.flat).joinToString(" · "))
                    Text("Owes ${rupees(c.outstanding)} · language ${c.language ?: "EN"}")
                    OutlinedTextField(text, { text = it.take(1500) }, label = { Text("Message (you can edit)") }, modifier = Modifier.fillMaxWidth(), minLines = 4)
                }
            }
            Button(onClick = {
                scope.launch {
                    try { repo.api.reminderOpened(c.reminderId) } catch (_: Exception) { }
                    WhatsAppLinks.openChat(ctx, "91${c.customer.mobile}", text)
                }
            }, modifier = Big) { Text("OPEN WHATSAPP") }
            Text("After you press Send in WhatsApp, come back and tap SENT.", fontSize = 12.sp)
            Button({ finish { repo.api.reminderSent(it, ConfirmRequest(text.trim().ifBlank { null })) } }, Big, enabled = !busy) { Text("SENT ✓") }
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                OutlinedButton({ finish { repo.api.reminderSkip(it, ReasonRequest("Skipped by admin")) } }, Modifier.weight(1f), enabled = !busy) { Text("SKIP") }
                OutlinedButton({ finish { repo.api.reminderFail(it, ReasonRequest("Could not send")) } }, Modifier.weight(1f), enabled = !busy) { Text("FAILED") }
            }
        }
    }
}
