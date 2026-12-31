package com.diceydev.diceywheels.watch

import android.content.Context
import android.os.Build
import android.os.VibrationEffect
import android.os.Vibrator
import android.os.VibratorManager

/** Distinct enough to tell apart through a jacket sleeve without looking. */
object Haptics {
    enum class Pattern(internal val timings: LongArray) {
        TAP(longArrayOf(0, 25)),
        HIGHLIGHT(longArrayOf(0, 30, 70, 30)),
        ARMED(longArrayOf(0, 60)),
        ERROR(longArrayOf(0, 35, 50, 35, 50, 35)),
        RIDE_STARTED(longArrayOf(0, 80)),
        RIDE_PAUSED(longArrayOf(0, 60, 100, 60)),
        RIDE_FINISHED(longArrayOf(0, 180))
    }

    @Suppress("DEPRECATION")
    fun play(context: Context, pattern: Pattern) {
        runCatching {
            val vibrator = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
                context.getSystemService(VibratorManager::class.java)?.defaultVibrator
            } else {
                context.getSystemService(Vibrator::class.java)
            }
            vibrator?.vibrate(VibrationEffect.createWaveform(pattern.timings, -1))
        }
    }
}
