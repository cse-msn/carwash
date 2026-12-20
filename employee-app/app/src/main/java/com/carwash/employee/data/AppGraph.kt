package com.carwash.employee.data

import android.content.Context

/** Tiny service locator (keeps the app dependency-injection-free). */
object AppGraph {
    lateinit var repo: Repo
        private set

    fun init(ctx: Context) {
        val app = ctx.applicationContext
        val tokens = TokenStore(app)
        repo = Repo(app, Net.api(tokens), tokens, AppDb.create(app))
    }
}
