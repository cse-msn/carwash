package com.carwash.employee

import android.app.Application
import com.carwash.employee.data.AppGraph

class CarwashApp : Application() {
    override fun onCreate() {
        super.onCreate()
        AppGraph.init(this)
    }
}
