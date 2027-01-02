package com.diceydev.diceywheels.watch

/** Carbon Chrono colours. Each means the same thing on the Tile, the cockpit, the phone and the HUD. */
object CarbonChrono {
    const val CANVAS = 0xFF07080A.toInt()
    const val BEZEL = 0xFF141820.toInt()
    const val SURFACE = 0xFF23282F.toInt()
    const val TICK = 0xFF606773.toInt()

    const val TEXT = 0xFFF4F6FA.toInt()
    const val TEXT_SECONDARY = 0xFFA5ACB8.toInt()

    /** Live bike, and the one primary action. */
    const val EMERALD = 0xFF34D399.toInt()
    const val ON_EMERALD = 0xFF04140D.toInt()
    /** Recording and the shift light. */
    const val CRIMSON = 0xFFEF4444.toInt()
    const val CRIMSON_DIM = 0xFFC4434C.toInt()
    const val CRIMSON_TRACK = 0xFF5B1F26.toInt()
    /** White on this stays readable, unlike on [CRIMSON]. */
    const val CRIMSON_FILL = 0xFFB91C1C.toInt()
    /** Highlights only. */
    const val GOLD = 0xFFF59E0B.toInt()
    const val ON_GOLD = 0xFF1A1102.toInt()
    /** Warnings only, always with words. */
    const val ORANGE = 0xFFF97316.toInt()
    const val PAUSED = 0xFF8E98A8.toInt()
    const val HEART = 0xFFF43F5E.toInt()
}
