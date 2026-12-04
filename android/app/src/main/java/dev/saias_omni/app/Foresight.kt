package dev.saias_omni.app

import android.Manifest
import android.annotation.SuppressLint
import android.app.AlarmManager
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.location.Location
import android.location.LocationManager
import android.media.AudioManager
import android.net.Uri
import android.os.Build
import android.os.PowerManager
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat
import androidx.core.content.ContextCompat
import androidx.work.Worker
import androidx.work.WorkerParameters
import com.getcapacitor.JSArray
import com.getcapacitor.JSObject
import org.json.JSONObject
import java.io.File
import java.util.Calendar
import java.util.Locale
import java.util.concurrent.CountDownLatch
import java.util.concurrent.Executors
import java.util.concurrent.TimeUnit

/**
 * The native half of Thinks ahead on the phone: what has to happen while the
 * app is closed. The journal and its rules stay in the shared JavaScript
 * (shared/foresight.mjs); this side only records place changes, delivers
 * scheduled suggestions when the user can be interrupted, and keeps what the
 * user did on a notification for the app to apply when it next opens.
 */
object Foresight {
    const val WORK = "omni-foresight-location"
    const val SIGNALS = "foresight-signals.jsonl"
    const val ACTIONS = "foresight-actions.jsonl"
    private const val CHANNEL = "omni-foresight"
    const val DELIVER = "dev.saias_omni.app.FORESIGHT_DELIVER"
    const val DISMISS = "dev.saias_omni.app.FORESIGHT_DISMISS"
    const val SILENCE = "dev.saias_omni.app.FORESIGHT_SILENCE"
    private const val RETRY_MS = 5 * 60_000L
    /** ~200 m: a place, not a street corner. */
    private const val CELL = 0.002
    /** A move shorter than this is the edge of a cell, not a change of place. */
    private const val MIN_MOVE_METRES = 300f

    private val french get() = Locale.getDefault().language == "fr"

    fun journal(context: Context) = File(context.filesDir, "foresight.json")

    @Synchronized fun writeJournal(context: Context, text: String) {
        val temp = File(context.filesDir, "foresight.json.tmp")
        temp.writeText(text)
        if (!temp.renameTo(journal(context))) {
            journal(context).writeText(text)
            temp.delete()
        }
    }

    @Synchronized fun append(context: Context, name: String, line: JSONObject) {
        File(context.filesDir, name).appendText(line.toString() + "\n")
    }

    /** Everything recorded in a native file since the last call, and the file emptied. */
    @Synchronized fun take(context: Context, name: String): JSArray {
        val file = File(context.filesDir, name)
        val out = JSArray()
        if (!file.exists()) return out
        file.readLines().filter { it.isNotBlank() }.forEach { line ->
            try { out.put(JSObject(line)) } catch (_: Exception) { /* a torn last line */ }
        }
        file.delete()
        return out
    }

    // -- location ------------------------------------------------------------

    @SuppressLint("MissingPermission")
    fun currentLocation(context: Context): Location? {
        if (ContextCompat.checkSelfPermission(context, Manifest.permission.ACCESS_COARSE_LOCATION) != PackageManager.PERMISSION_GRANTED) return null
        val manager = context.getSystemService(LocationManager::class.java) ?: return null
        val providers = listOf(LocationManager.NETWORK_PROVIDER, LocationManager.GPS_PROVIDER, LocationManager.PASSIVE_PROVIDER)
            .filter { runCatching { manager.isProviderEnabled(it) }.getOrDefault(false) }
        if (Build.VERSION.SDK_INT >= 30) {
            val executor = Executors.newSingleThreadExecutor()
            try {
                for (provider in providers.filter { it != LocationManager.PASSIVE_PROVIDER }) {
                    val latch = CountDownLatch(1)
                    var found: Location? = null
                    try {
                        manager.getCurrentLocation(provider, null, executor) { location -> found = location; latch.countDown() }
                        latch.await(20, TimeUnit.SECONDS)
                    } catch (_: Exception) { /* try the next provider */ }
                    found?.let { return it }
                }
            } finally { executor.shutdown() }
        }
        return providers.mapNotNull { runCatching { manager.getLastKnownLocation(it) }.getOrNull() }
            .maxByOrNull { it.time }
            ?.takeIf { System.currentTimeMillis() - it.time < 30 * 60_000L }
    }

    /** Record leaving one place and arriving at another, rounded to a cell so a position is never kept exactly. */
    @Synchronized fun recordPlace(context: Context, location: Location) {
        val prefs = context.getSharedPreferences("omni-foresight", Context.MODE_PRIVATE)
        val cell = String.format(Locale.US, "%.3f,%.3f",
            Math.round(location.latitude / CELL) * CELL, Math.round(location.longitude / CELL) * CELL)
        val last = prefs.getString("cell", null)
        if (last == cell) return
        if (last != null) {
            val parts = last.split(",").mapNotNull { it.toDoubleOrNull() }
            if (parts.size == 2) {
                val distance = FloatArray(1)
                Location.distanceBetween(parts[0], parts[1], location.latitude, location.longitude, distance)
                if (distance[0] < MIN_MOVE_METRES) return
            }
        }
        val now = System.currentTimeMillis()
        if (last != null) {
            append(context, SIGNALS, JSONObject().put("id", "loc-$now-leave").put("source", "location")
                .put("key", "leave:$last").put("label", "Left the place near ${last.replace(",", ", ")}").put("at", now))
        }
        append(context, SIGNALS, JSONObject().put("id", "loc-$now-arrive").put("source", "location")
            .put("key", "arrive:$cell").put("label", "Arrived at the place near ${cell.replace(",", ", ")}").put("at", now))
        prefs.edit().putString("cell", cell).apply()
    }

    /** Location switched off: no place is remembered natively either. */
    @Synchronized fun forgetPlaces(context: Context) {
        context.getSharedPreferences("omni-foresight", Context.MODE_PRIVATE).edit().remove("cell").apply()
        File(context.filesDir, SIGNALS).delete()
    }

    // -- delivery ------------------------------------------------------------

    private fun deliverIntent(context: Context, id: String) = Intent(context, ForesightReceiver::class.java)
        .setAction(DELIVER).setData(Uri.parse("omni-foresight://suggestion/${Uri.encode(id)}"))

    fun schedule(context: Context, id: String, text: String, due: Long, expires: Long) {
        val intent = deliverIntent(context, id).putExtra("id", id).putExtra("text", text).putExtra("expires", expires)
        val pending = PendingIntent.getBroadcast(context, 0, intent, PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE)
        // Inexact on purpose: no exact-alarm permission, and a few minutes either way is fine for an offer.
        context.getSystemService(AlarmManager::class.java)
            ?.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, maxOf(due, System.currentTimeMillis() + 1000), pending)
    }

    /** The alarm only: a notification already shown stays until the user answers it. */
    fun cancel(context: Context, id: String) {
        val pending = PendingIntent.getBroadcast(context, 0, deliverIntent(context, id), PendingIntent.FLAG_NO_CREATE or PendingIntent.FLAG_IMMUTABLE)
        if (pending != null) {
            context.getSystemService(AlarmManager::class.java)?.cancel(pending)
            pending.cancel()
        }
    }

    /** Screen on, no call, Do Not Disturb off, outside the user's quiet hours. */
    fun interruptible(context: Context): Boolean {
        val power = context.getSystemService(PowerManager::class.java)
        val audio = context.getSystemService(AudioManager::class.java)
        val notifications = context.getSystemService(NotificationManager::class.java)
        val filter = notifications?.currentInterruptionFilter ?: NotificationManager.INTERRUPTION_FILTER_UNKNOWN
        val disturb = filter == NotificationManager.INTERRUPTION_FILTER_ALL || filter == NotificationManager.INTERRUPTION_FILTER_UNKNOWN
        return power?.isInteractive == true && audio?.mode == AudioManager.MODE_NORMAL && disturb && !inQuietHours(context)
    }

    private fun inQuietHours(context: Context): Boolean {
        val quiet = runCatching { JSONObject(journal(context).readText()).optJSONObject("quiet") }.getOrNull() ?: return false
        fun minutes(text: String) = text.split(":").let { (it.getOrNull(0)?.toIntOrNull() ?: 0) * 60 + (it.getOrNull(1)?.toIntOrNull() ?: 0) }
        val from = minutes(quiet.optString("from", "22:00"))
        val to = minutes(quiet.optString("to", "07:00"))
        val now = Calendar.getInstance().let { it.get(Calendar.HOUR_OF_DAY) * 60 + it.get(Calendar.MINUTE) }
        if (from == to) return false
        return if (from < to) now in from until to else now >= from || now < to
    }

    fun deliver(context: Context, id: String, text: String, expires: Long) {
        val now = System.currentTimeMillis()
        if (now > expires) return
        if (interruptible(context) && notify(context, id, text)) {
            append(context, ACTIONS, JSONObject().put("action", "delivered").put("id", id).put("at", now))
        } else if (now + RETRY_MS < expires) {
            schedule(context, id, text, now + RETRY_MS, expires)
        }
    }

    @SuppressLint("MissingPermission") // checked on the first line, where Android 13 requires it
    private fun notify(context: Context, id: String, text: String): Boolean {
        if (Build.VERSION.SDK_INT >= 33 &&
            ContextCompat.checkSelfPermission(context, Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED) return false
        context.getSystemService(NotificationManager::class.java)?.createNotificationChannel(
            NotificationChannel(CHANNEL, if (french) "Anticipation" else "Thinks ahead", NotificationManager.IMPORTANCE_HIGH))
        val open = PendingIntent.getActivity(context, 0,
            Intent(context, MainActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP),
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE)
        fun answer(action: String) = PendingIntent.getBroadcast(context, 0,
            Intent(context, ForesightReceiver::class.java).setAction(action)
                .setData(Uri.parse("omni-foresight://$action/${Uri.encode(id)}")).putExtra("id", id),
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE)
        val notification = NotificationCompat.Builder(context, CHANNEL)
            .setSmallIcon(R.mipmap.ic_launcher)
            .setContentTitle("Omni")
            .setContentText(text)
            .setStyle(NotificationCompat.BigTextStyle().bigText(text))
            .setCategory(NotificationCompat.CATEGORY_RECOMMENDATION)
            .setContentIntent(open)
            .setAutoCancel(true)
            .addAction(0, if (french) "OK" else "Dismiss", answer(DISMISS))
            .addAction(0, if (french) "Ne plus suggérer" else "Don't suggest this again", answer(SILENCE))
            .build()
        return try {
            NotificationManagerCompat.from(context).notify(id.hashCode(), notification)
            true
        } catch (_: SecurityException) { false }
    }

    /** Alarms do not survive a restart: set them again from the journal. */
    fun reschedule(context: Context) {
        val suggestions = runCatching { JSONObject(journal(context).readText()).optJSONArray("suggestions") }.getOrNull() ?: return
        val now = System.currentTimeMillis()
        for (i in 0 until suggestions.length()) {
            val s = suggestions.optJSONObject(i) ?: continue
            if (s.optString("status") != "scheduled" || s.optLong("expires") < now) continue
            schedule(context, s.optString("id"), s.optString("text"), s.optLong("due"), s.optLong("expires"))
        }
    }
}

/** Every 15 minutes while location is on: where the phone is, as a place change. */
class ForesightWorker(context: Context, params: WorkerParameters) : Worker(context, params) {
    override fun doWork(): Result {
        Foresight.currentLocation(applicationContext)?.let { Foresight.recordPlace(applicationContext, it) }
        return Result.success()
    }
}

/** Alarms that deliver, and what the user tapped on a notification. Only this app can send these. */
class ForesightReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        val id = intent.getStringExtra("id") ?: return
        when (intent.action) {
            Foresight.DELIVER -> Foresight.deliver(context, id, intent.getStringExtra("text") ?: return, intent.getLongExtra("expires", 0L))
            Foresight.DISMISS, Foresight.SILENCE -> {
                Foresight.append(context, Foresight.ACTIONS, JSONObject().put("action", "dismiss").put("id", id)
                    .put("silence", intent.action == Foresight.SILENCE))
                NotificationManagerCompat.from(context).cancel(id.hashCode())
            }
        }
    }
}

/** After a restart, the scheduled suggestions are scheduled again. */
class ForesightBootReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        if (intent.action == Intent.ACTION_BOOT_COMPLETED) Foresight.reschedule(context)
    }
}
