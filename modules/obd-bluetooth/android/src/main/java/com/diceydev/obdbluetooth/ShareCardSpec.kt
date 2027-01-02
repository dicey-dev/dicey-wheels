package com.diceydev.obdbluetooth

import android.graphics.Color
import org.json.JSONArray
import org.json.JSONObject

data class RoutePoint(
  val x: Float,
  val y: Float,
  val color: Int,
  val segment: Int,
  val highlight: Boolean,
  val lat: Double? = null,
  val lon: Double? = null
)

data class CardStat(val label: String, val value: String, val unit: String, val accentColor: Int?)

data class ProfileBar(val norm: Float, val color: Int)

/** Parsed form of the JSON built by src/export/shareCard.ts. Every field is optional. */
data class ShareCardSpec(
  val format: String,
  val style: String,
  val width: Int,
  val height: Int,
  val title: String,
  val dateLabel: String,
  val bikeLabel: String,
  val brandLabel: String,
  val isSimulated: Boolean,
  val photoUri: String?,
  val routePoints: List<RoutePoint>,
  val mapBounds: GeoBounds?,
  val stats: List<CardStat>,
  val secondaryPills: List<CardStat>,
  val profileBars: List<ProfileBar>,
  val profileLabel: String?
) {
  val isWide: Boolean get() = format == "wide_16_9"

  /** A real map needs every point placed; a partial set would tear the route, so it keeps using x/y. */
  val hasGeoRoute: Boolean
    get() = routePoints.size >= 2 && routePoints.all { it.lat != null && it.lon != null }

  companion object {
    const val MAX_PROFILE_BARS = 48

    fun parse(json: String): ShareCardSpec {
      val spec = JSONObject(json)
      val format = spec.optString("format", "story_9_16")
      val isWide = format == "wide_16_9"
      return ShareCardSpec(
        format = if (isWide) format else "story_9_16",
        style = spec.optString("style", "obsidian"),
        width = spec.optInt("width", if (isWide) 1200 else 1080).coerceIn(320, 2160),
        height = spec.optInt("height", if (isWide) 675 else 1920).coerceIn(320, 2400),
        title = spec.text("title") ?: "Motorcycle Ride",
        dateLabel = spec.text("dateLabel").orEmpty(),
        bikeLabel = spec.text("bikeLabel") ?: "Motorcycle",
        brandLabel = spec.text("brandLabel") ?: "DICEY WHEELS",
        isSimulated = spec.optBoolean("isSimulated", false),
        photoUri = spec.text("backgroundPhotoUri"),
        routePoints = spec.optJSONArray("routePoints").mapObjects(::parsePoint),
        mapBounds = spec.optJSONObject("mapBounds")?.let(::parseBounds),
        stats = spec.optJSONArray("stats").mapObjects(::parseStat),
        secondaryPills = spec.optJSONArray("secondaryPills").mapObjects(::parseStat),
        profileBars = spec.optJSONArray("profileBars").mapObjects(::parseBar).take(MAX_PROFILE_BARS),
        profileLabel = spec.text("profileLabel")
      )
    }

    private fun parsePoint(obj: JSONObject): RoutePoint {
      val lat = obj.finite("lat")?.takeIf { it in -90.0..90.0 }
      val lon = obj.finite("lon")?.takeIf { it in -180.0..180.0 }
      return RoutePoint(
        x = (obj.finite("x") ?: 0.5).toFloat().coerceIn(0f, 1f),
        y = (obj.finite("y") ?: 0.5).toFloat().coerceIn(0f, 1f),
        color = parseColor(obj.text("color"), CarbonChrono.EMERALD),
        segment = obj.optInt("segment", 0),
        highlight = obj.optBoolean("highlight", false),
        lat = lat.takeIf { lon != null },
        lon = lon.takeIf { lat != null }
      )
    }

    private fun parseBounds(obj: JSONObject): GeoBounds? {
      return GeoBounds(
        obj.finite("minLat") ?: return null,
        obj.finite("maxLat") ?: return null,
        obj.finite("minLon") ?: return null,
        obj.finite("maxLon") ?: return null
      ).takeIf { it.isValid && it.maxLon <= 180.0 }
    }

    private fun parseStat(obj: JSONObject) = CardStat(
      label = obj.text("label").orEmpty(),
      value = obj.text("value") ?: "—",
      unit = obj.text("unit").orEmpty(),
      accentColor = obj.text("accentColor")?.let { parseColor(it, CarbonChrono.WHITE) }
    )

    private fun parseBar(obj: JSONObject) = ProfileBar(
      norm = (obj.finite("norm") ?: 0.0).toFloat().coerceIn(0f, 1f),
      color = parseColor(obj.text("color"), CarbonChrono.EMERALD)
    )

    private fun parseColor(value: String?, fallback: Int): Int {
      if (value == null) return fallback
      if (value.startsWith("#")) {
        val hex = value.drop(1).toLongOrNull(16)
        return when {
          hex == null -> fallback
          value.length == 7 -> (hex or 0xFF000000L).toInt()
          value.length == 9 -> hex.toInt()
          else -> fallback
        }
      }
      return runCatching { Color.parseColor(value) }.getOrDefault(fallback)
    }

    private fun JSONObject.text(key: String): String? =
      if (isNull(key)) null else optString(key, "").takeIf { it.isNotBlank() }

    private fun JSONObject.finite(key: String): Double? =
      if (isNull(key)) null else optDouble(key, Double.NaN).takeIf { it.isFinite() }

    private fun <T> JSONArray?.mapObjects(transform: (JSONObject) -> T): List<T> {
      if (this == null) return emptyList()
      return (0 until length()).mapNotNull { i -> optJSONObject(i)?.let(transform) }
    }
  }
}
