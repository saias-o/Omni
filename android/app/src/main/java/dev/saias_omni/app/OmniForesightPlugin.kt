package dev.saias_omni.app

import android.Manifest
import android.content.ContentUris
import android.os.Build
import android.provider.CalendarContract
import androidx.work.ExistingPeriodicWorkPolicy
import androidx.work.PeriodicWorkRequestBuilder
import androidx.work.WorkManager
import com.getcapacitor.*
import com.getcapacitor.annotation.CapacitorPlugin
import com.getcapacitor.annotation.Permission
import com.getcapacitor.annotation.PermissionCallback
import kotlinx.coroutines.*
import java.util.concurrent.TimeUnit

/** Thinks ahead for the WebView: see Foresight.kt for what runs with the app closed. */
@CapacitorPlugin(name = "OmniForesight", permissions = [
    Permission(alias = "location", strings = [Manifest.permission.ACCESS_COARSE_LOCATION, Manifest.permission.ACCESS_FINE_LOCATION]),
    Permission(alias = "background", strings = [Manifest.permission.ACCESS_BACKGROUND_LOCATION]),
    Permission(alias = "calendar", strings = [Manifest.permission.READ_CALENDAR]),
    Permission(alias = "notifications", strings = [Manifest.permission.POST_NOTIFICATIONS]),
])
class OmniForesightPlugin : Plugin() {
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.IO)
    private val aliases = listOf("location", "background", "calendar", "notifications")

    private fun io(call: PluginCall, block: () -> Unit) {
        scope.launch {
            try { block() } catch (e: Exception) { call.reject(e.message ?: "Thinks ahead failed", e) }
        }
    }

    @PluginMethod fun readJournal(call: PluginCall) = io(call) {
        val file = Foresight.journal(context)
        call.resolve(JSObject().put("text", if (file.exists()) file.readText() else ""))
    }

    @PluginMethod fun writeJournal(call: PluginCall) = io(call) {
        val text = call.getString("text") ?: error("Missing journal")
        require(text.length <= 4 * 1024 * 1024) { "Journal too large" }
        Foresight.writeJournal(context, text)
        call.resolve()
    }

    @PluginMethod fun configure(call: PluginCall) {
        val work = WorkManager.getInstance(context)
        if (call.getBoolean("location") == true) {
            work.enqueueUniquePeriodicWork(Foresight.WORK, ExistingPeriodicWorkPolicy.KEEP,
                PeriodicWorkRequestBuilder<ForesightWorker>(15, TimeUnit.MINUTES).build())
        } else {
            work.cancelUniqueWork(Foresight.WORK)
            Foresight.forgetPlaces(context)
        }
        call.resolve()
    }

    @PluginMethod fun takeSignals(call: PluginCall) = io(call) {
        call.resolve(JSObject().put("signals", Foresight.take(context, Foresight.SIGNALS)))
    }

    @PluginMethod fun takeActions(call: PluginCall) = io(call) {
        call.resolve(JSObject().put("actions", Foresight.take(context, Foresight.ACTIONS)))
    }

    @PluginMethod fun schedule(call: PluginCall) {
        val id = call.getString("id")
        val text = call.getString("text")
        if (id.isNullOrBlank() || text.isNullOrBlank()) { call.reject("Missing suggestion"); return }
        Foresight.schedule(context, id, text, call.data.optLong("due"), call.data.optLong("expires"))
        call.resolve()
    }

    @PluginMethod fun cancel(call: PluginCall) {
        call.getString("id")?.let { Foresight.cancel(context, it) }
        call.resolve()
    }

    @PluginMethod fun events(call: PluginCall) {
        if (getPermissionState("calendar") != PermissionState.GRANTED) { call.reject("Calendar permission not granted"); return }
        io(call) {
            val uri = CalendarContract.Instances.CONTENT_URI.buildUpon().also {
                ContentUris.appendId(it, call.data.optLong("from"))
                ContentUris.appendId(it, call.data.optLong("to"))
            }.build()
            val projection = arrayOf(CalendarContract.Instances.EVENT_ID, CalendarContract.Instances.TITLE,
                CalendarContract.Instances.BEGIN, CalendarContract.Instances.END, CalendarContract.Instances.EVENT_LOCATION)
            val events = JSArray()
            context.contentResolver.query(uri, projection, null, null, "${CalendarContract.Instances.BEGIN} ASC")?.use { c ->
                while (c.moveToNext() && events.length() < 100) {
                    val event = JSObject().put("id", "${c.getLong(0)}@${c.getLong(2)}").put("title", c.getString(1) ?: "(untitled)")
                        .put("start", c.getLong(2)).put("end", c.getLong(3))
                    c.getString(4)?.takeIf { it.isNotBlank() }?.let { event.put("location", it) }
                    events.put(event)
                }
            }
            call.resolve(JSObject().put("events", events))
        }
    }

    private fun states(): JSObject {
        val out = JSObject()
        for (alias in aliases) {
            out.put(alias, when {
                // Not a runtime permission before Android 13 (notifications) or 10 (background location).
                alias == "notifications" && Build.VERSION.SDK_INT < 33 -> "granted"
                alias == "background" && Build.VERSION.SDK_INT < 29 -> getPermissionState("location").toString()
                else -> getPermissionState(alias).toString()
            })
        }
        return out
    }

    @PluginMethod fun permissions(call: PluginCall) { call.resolve(states()) }

    @PluginMethod fun request(call: PluginCall) {
        val alias = call.getString("permission")
        if (alias !in aliases) { call.reject("Unknown permission"); return }
        if ((alias == "notifications" && Build.VERSION.SDK_INT < 33) || (alias == "background" && Build.VERSION.SDK_INT < 29)) {
            call.resolve(states()); return
        }
        requestPermissionForAlias(alias!!, call, "permissionResult")
    }

    @PermissionCallback private fun permissionResult(call: PluginCall) { call.resolve(states()) }
}
