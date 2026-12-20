package com.carwash.employee

import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.compose.material3.MaterialTheme
import androidx.compose.runtime.*
import androidx.navigation.NavHostController
import androidx.navigation.compose.*
import com.carwash.employee.data.AppGraph
import com.carwash.employee.data.sessionExpired
import com.carwash.employee.ui.*

class MainActivity : ComponentActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        setContent { MaterialTheme { AppNav() } }
    }
}

@Composable
fun AppNav() {
    val nav = rememberNavController()
    val repo = AppGraph.repo
    val start = if (!repo.tokens.loggedIn) "login" else if (repo.tokens.isAdmin) "admin" else "search"

    LaunchedEffect(Unit) {
        sessionExpired.collect { nav.navigate("login") { popUpTo(0) } }
    }
    // Try to send anything left over from earlier (e.g. app was killed offline).
    LaunchedEffect(Unit) { if (repo.tokens.loggedIn && !repo.tokens.isAdmin) repo.scheduleUpload() }

    NavHost(nav, startDestination = start) {
        composable("login") { LoginScreen { admin -> nav.navigate(if (admin) "admin" else "search") { popUpTo(0) } } }
        composable("admin") {
            AdminHomeScreen(
                onOutstanding = { nav.navigate("admin/outstanding") }, onReminders = { nav.navigate("admin/reminders") },
                onAddCustomer = { nav.navigate("admin/newcustomer") }, onEmployees = { nav.navigate("admin/employees") },
                onCustomer = { nav.navigate("admin/customer/$it") }, onLogout = { nav.navigate("login") { popUpTo(0) } },
            )
        }
        composable("admin/outstanding") { OutstandingScreen(onOpen = { nav.navigate("admin/customer/$it") }, onBack = { nav.popBackStack() }) }
        composable("admin/customer/{id}") { e ->
            val cid = e.arguments!!.getString("id")!!.toLong()
            AdminCustomerScreen(cid, onEdit = { nav.navigate("admin/editcustomer/$cid") }, onPhotos = { v -> nav.navigate("history/$v") }) { nav.popBackStack() }
        }
        composable("admin/newcustomer") { CustomerFormScreen(null) { nav.popBackStack() } }
        composable("admin/editcustomer/{id}") { e -> CustomerFormScreen(e.arguments!!.getString("id")!!.toLong()) { nav.popBackStack() } }
        composable("admin/employees") { EmployeesScreen { nav.popBackStack() } }
        composable("admin/reminders") { RemindersScreen { nav.popBackStack() } }
        composable("search") {
            SearchScreen(
                onOpen = { nav.navigate("customer/$it") },
                onUploads = { nav.navigate("uploads") },
                onLogout = { nav.navigate("login") { popUpTo(0) } },
            )
        }
        composable("customer/{id}") { e ->
            val id = e.arguments?.getString("id")!!.toLong()
            CustomerScreen(id, onBack = { nav.popBackStack() },
                onHistory = { v -> nav.navigate("history/$v") },
                onCapture = { v -> nav.navigate("camera/$id/$v") })
        }
        composable("history/{vid}") { e -> HistoryScreen(e.arguments!!.getString("vid")!!.toLong()) { nav.popBackStack() } }
        composable("camera/{cid}/{vid}") { e ->
            CameraScreen(
                e.arguments!!.getString("cid")!!.toLong(), e.arguments!!.getString("vid")!!.toLong(),
                onCancel = { nav.popBackStack() },
                onSaved = { key -> nav.navigate("success/$key") { popUpTo("search") } },
            )
        }
        composable("success/{key}") { e -> SuccessScreen(e.arguments!!.getString("key")!!) { nav.popBackStack("search", false) } }
        composable("uploads") { UploadsScreen { nav.popBackStack() } }
    }
}
