package com.carwash.employee.ui

import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.clickable
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.carwash.employee.data.*
import kotlinx.coroutines.launch
import retrofit2.HttpException
import java.io.IOException
import java.time.LocalDate
import java.time.ZoneId

private fun manageErr(e: Throwable): String = when {
    e is HttpException && e.code() == 403 -> "You do not have permission for this."
    e is HttpException && e.code() == 409 -> "This mobile number or vehicle number already exists."
    e is HttpException && e.code() == 400 -> "Please check the values (10-digit mobile, vehicle number, password at least 8 characters)."
    e is IOException -> "No internet. Please try again."
    else -> "Something went wrong. Please try again."
}

@Composable
private fun <T> Picker(label: String, items: List<T>, selected: T?, name: (T) -> String, onPick: (T?) -> Unit) {
    var open by remember { mutableStateOf(false) }
    Box {
        OutlinedButton({ open = true }, Modifier.fillMaxWidth()) { Text("$label: ${selected?.let(name) ?: "none"}") }
        DropdownMenu(open, { open = false }) {
            DropdownMenuItem({ Text("none") }, { onPick(null); open = false })
            items.forEach { DropdownMenuItem({ Text(name(it)) }, { onPick(it); open = false }) }
        }
    }
}

/** Create (id == null) or edit a customer. */
@Composable
fun CustomerFormScreen(id: Long?, onDone: () -> Unit) {
    val api = AppGraph.repo.api
    val scope = rememberCoroutineScope()
    var name by remember { mutableStateOf("") }
    var mobile by remember { mutableStateOf("") }
    var alt by remember { mutableStateOf("") }
    var society by remember { mutableStateOf<Society?>(null) }
    var building by remember { mutableStateOf("") }
    var flat by remember { mutableStateOf("") }
    var address by remember { mutableStateOf("") }
    var lang by remember { mutableStateOf("EN") }
    var active by remember { mutableStateOf(true) }
    var optIn by remember { mutableStateOf(true) }
    var remEnabled by remember { mutableStateOf(true) }
    var vehicles by remember { mutableStateOf<List<AdminVehicle>>(emptyList()) }
    var newReg by remember { mutableStateOf("") }
    var pkg by remember { mutableStateOf<PackageDto?>(null) }
    var price by remember { mutableStateOf("") }
    var allowance by remember { mutableStateOf("") }
    var start by remember { mutableStateOf(LocalDate.now(ZoneId.of("Asia/Kolkata")).toString()) }
    var societies by remember { mutableStateOf<List<Society>>(emptyList()) }
    var packages by remember { mutableStateOf<List<PackageDto>>(emptyList()) }
    var err by remember { mutableStateOf<String?>(null) }
    var info by remember { mutableStateOf<String?>(null) }
    var busy by remember { mutableStateOf(false) }
    var newSociety by remember { mutableStateOf(false) }

    LaunchedEffect(id) {
        try {
            societies = api.societies().societies
            if (id == null) packages = api.packages().packages
            else {
                val c = api.adminCustomer(id)
                name = c.name; mobile = c.mobile; alt = c.alternativeMobile.orEmpty(); building = c.buildingNumber.orEmpty()
                flat = c.flatNumber.orEmpty(); address = c.address.orEmpty(); lang = c.preferredLanguage ?: "EN"
                active = c.status == "ACTIVE"; optIn = c.whatsappOptIn ?: true; remEnabled = c.reminderEnabled ?: true
                vehicles = c.vehicles; society = societies.firstOrNull { it.societyId == c.societyId }
            }
        } catch (e: Exception) { err = manageErr(e) }
    }
    val mobileOk = mobile.length == 10 && mobile[0] in '6'..'9'
    val altOk = alt.isEmpty() || (alt.length == 10 && alt[0] in '6'..'9')
    val subOk = id != null || pkg == null || (price.toBigDecimalOrNull() != null && allowance.toIntOrNull() != null && Regex("^\\d{4}-\\d{2}-\\d{2}$").matches(start))
    val valid = name.isNotBlank() && mobileOk && altOk && subOk && (society != null || (building.isBlank() && flat.isBlank()))

    Column(Modifier.fillMaxSize().padding(16.dp).verticalScroll(rememberScrollState()), verticalArrangement = Arrangement.spacedBy(8.dp)) {
        TextButton(onDone) { Text("‹ Back") }
        Text(if (id == null) "Add customer" else "Edit customer", fontSize = 22.sp)
        err?.let { Text(it, color = MaterialTheme.colorScheme.error) }
        info?.let { Text(it) }
        OutlinedTextField(name, { name = it.take(100) }, label = { Text("Name") }, singleLine = true, modifier = Modifier.fillMaxWidth())
        OutlinedTextField(mobile, { mobile = it.filter(Char::isDigit).take(10) }, label = { Text("Mobile (10 digits, WhatsApp)") }, singleLine = true,
            isError = mobile.isNotEmpty() && !mobileOk, keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Phone), modifier = Modifier.fillMaxWidth())
        OutlinedTextField(alt, { alt = it.filter(Char::isDigit).take(10) }, label = { Text("Alternative mobile (optional)") }, singleLine = true,
            isError = !altOk, keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Phone), modifier = Modifier.fillMaxWidth())
        Picker("Society", societies, society, { it.name }) { society = it }
        TextButton({ newSociety = true }) { Text("+ New society") }
        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            OutlinedTextField(building, { building = it.take(20) }, label = { Text("Building") }, singleLine = true, modifier = Modifier.weight(1f))
            OutlinedTextField(flat, { flat = it.take(20) }, label = { Text("Flat") }, singleLine = true, modifier = Modifier.weight(1f))
        }
        OutlinedTextField(address, { address = it.take(300) }, label = { Text("Address (optional)") }, modifier = Modifier.fillMaxWidth())
        Text("Reminder language")
        Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
            listOf("EN" to "English", "HI" to "Hindi", "MR" to "Marathi").forEach { (c, n) -> FilterChip(lang == c, { lang = c }, label = { Text(n) }) }
        }
        if (id != null) {
            Row { Switch(active, { active = it }); Text("  Active customer") }
            Row { Switch(optIn, { optIn = it }); Text("  Agreed to WhatsApp messages") }
            Row { Switch(remEnabled, { remEnabled = it }); Text("  Payment reminders on") }
            Text("Vehicles", fontSize = 18.sp)
            vehicles.forEach { Text("• ${it.registrationNumber}") }
            OutlinedTextField(newReg, { newReg = it.uppercase().take(15) }, label = { Text("Add vehicle number") }, singleLine = true, modifier = Modifier.fillMaxWidth())
            OutlinedButton(onClick = {
                scope.launch {
                    try { api.addVehicle(id, NewVehicle(newReg)); vehicles = api.adminCustomer(id).vehicles; newReg = ""; err = null; info = "Vehicle added." }
                    catch (e: Exception) { err = manageErr(e) }
                }
            }, enabled = newReg.length >= 4, modifier = BigButton) { Text("ADD VEHICLE") }
        } else {
            OutlinedTextField(newReg, { newReg = it.uppercase().take(15) }, label = { Text("Vehicle number (e.g. MH12AB1234)") }, singleLine = true, modifier = Modifier.fillMaxWidth())
            Picker("Package", packages, pkg, { "${it.name} ₹${it.monthlyPrice}" }) { p -> pkg = p; if (p != null) { price = p.monthlyPrice.substringBefore('.'); allowance = p.complimentaryServices.toString() } }
            if (pkg != null) {
                OutlinedTextField(price, { price = it.filter { c -> c.isDigit() || c == '.' } }, label = { Text("Monthly price for this customer (₹)") }, singleLine = true, modifier = Modifier.fillMaxWidth())
                OutlinedTextField(allowance, { allowance = it.filter(Char::isDigit).take(2) }, label = { Text("Free store services per month") }, singleLine = true, modifier = Modifier.fillMaxWidth())
                OutlinedTextField(start, { start = it.take(10) }, label = { Text("Start date (YYYY-MM-DD)") }, singleLine = true, modifier = Modifier.fillMaxWidth())
            }
        }
        Button(onClick = {
            busy = true
            scope.launch {
                try {
                    if (id == null) {
                        api.createCustomer(CreateCustomerRequest(name.trim(), mobile, alt.ifBlank { null }, society?.societyId, building.ifBlank { null }, flat.ifBlank { null }, address.ifBlank { null },
                            if (newReg.isBlank()) emptyList() else listOf(NewVehicle(newReg)),
                            pkg?.let { NewSubscription(it.packageId, price, allowance.toInt(), start) }, lang))
                    } else {
                        api.updateCustomer(id, UpdateCustomerRequest(name.trim(), mobile, alt.ifBlank { null }, society?.societyId, building.ifBlank { null }, flat.ifBlank { null },
                            address.ifBlank { null }, if (active) "ACTIVE" else "INACTIVE", lang, optIn, remEnabled).toJson())
                    }
                    onDone()
                } catch (e: Exception) { err = manageErr(e) } finally { busy = false }
            }
        }, enabled = valid && !busy, modifier = BigButton) { Text("SAVE") }
    }
    if (newSociety) {
        var sn by remember { mutableStateOf("") }
        AlertDialog({ newSociety = false }, title = { Text("New society") },
            text = { OutlinedTextField(sn, { sn = it.take(100) }, label = { Text("Society name") }, singleLine = true) },
            confirmButton = { TextButton(enabled = sn.isNotBlank(), onClick = {
                scope.launch {
                    try { api.createSociety(SocietyRequest(sn.trim())); societies = api.societies().societies; society = societies.firstOrNull { it.name == sn.trim() } }
                    catch (e: Exception) { err = manageErr(e) }
                    newSociety = false
                }
            }) { Text("ADD") } },
            dismissButton = { TextButton({ newSociety = false }) { Text("Cancel") } })
    }
}

@Composable
fun EmployeesScreen(onBack: () -> Unit) {
    val api = AppGraph.repo.api
    val scope = rememberCoroutineScope()
    var list by remember { mutableStateOf<List<Employee>>(emptyList()) }
    var err by remember { mutableStateOf<String?>(null) }
    var edit by remember { mutableStateOf<Employee?>(null) }
    var adding by remember { mutableStateOf(false) }
    fun load() = scope.launch { try { list = api.employees().employees; err = null } catch (e: Exception) { err = manageErr(e) } }
    LaunchedEffect(Unit) { load() }
    Column(Modifier.fillMaxSize().padding(16.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
        TextButton(onBack) { Text("‹ Back") }
        Text("Employees", fontSize = 22.sp)
        err?.let { Text(it, color = MaterialTheme.colorScheme.error) }
        Button({ adding = true }, BigButton) { Text("ADD EMPLOYEE") }
        LazyColumn { items(list) { e ->
            ListItem(headlineContent = { Text(e.name) }, supportingContent = { Text("${e.mobile} · ${e.status}") }, modifier = Modifier.clickable { edit = e })
            HorizontalDivider()
        } }
    }
    if (adding) EmployeeDialog(null, { adding = false }) { n, m, p, _ ->
        scope.launch { try { api.createEmployee(NewEmployee(n, m, p!!)); load() } catch (e: Exception) { err = manageErr(e) }; adding = false }
    }
    edit?.let { e ->
        EmployeeDialog(e, { edit = null }) { n, _, p, active ->
            scope.launch {
                try { api.updateEmployee(e.employeeId, EmployeeUpdate(n, if (active) "ACTIVE" else "INACTIVE", p)); load() } catch (x: Exception) { err = manageErr(x) }
                edit = null
            }
        }
    }
}

@Composable
private fun EmployeeDialog(e: Employee?, onDismiss: () -> Unit, onSave: (name: String, mobile: String, password: String?, active: Boolean) -> Unit) {
    var name by remember { mutableStateOf(e?.name.orEmpty()) }
    var mobile by remember { mutableStateOf(e?.mobile.orEmpty()) }
    var pass by remember { mutableStateOf("") }
    var active by remember { mutableStateOf(e?.status != "INACTIVE") }
    val mobileOk = mobile.length == 10 && mobile[0] in '6'..'9'
    val passOk = if (e == null) pass.length >= 8 else pass.isEmpty() || pass.length >= 8
    AlertDialog(onDismiss, title = { Text(if (e == null) "Add employee" else "Edit ${e.name}") },
        text = {
            Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                OutlinedTextField(name, { name = it.take(100) }, label = { Text("Name") }, singleLine = true)
                OutlinedTextField(mobile, { mobile = it.filter(Char::isDigit).take(10) }, label = { Text("Mobile (login)") }, singleLine = true, enabled = e == null,
                    keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Phone))
                OutlinedTextField(pass, { pass = it.take(100) }, label = { Text(if (e == null) "Password (min 8)" else "New password (leave empty to keep)") }, singleLine = true,
                    visualTransformation = PasswordVisualTransformation(), keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Password))
                if (e != null) Row { Switch(active, { active = it }); Text("  Active (off = cannot log in)") }
            }
        },
        confirmButton = { TextButton(enabled = name.isNotBlank() && (e != null || mobileOk) && passOk, onClick = { onSave(name.trim(), mobile, pass.ifEmpty { null }, active) }) { Text("SAVE") } },
        dismissButton = { TextButton(onDismiss) { Text("Cancel") } })
}
