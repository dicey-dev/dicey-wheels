package com.diceydev.diceywheels.watch

import android.content.Context
import androidx.concurrent.futures.CallbackToFutureAdapter
import androidx.wear.protolayout.ActionBuilders
import androidx.wear.protolayout.ColorBuilders.argb
import androidx.wear.protolayout.DeviceParametersBuilders.DeviceParameters
import androidx.wear.protolayout.DimensionBuilders.dp
import androidx.wear.protolayout.DimensionBuilders.expand
import androidx.wear.protolayout.LayoutElementBuilders
import androidx.wear.protolayout.LayoutElementBuilders.Box
import androidx.wear.protolayout.LayoutElementBuilders.Column
import androidx.wear.protolayout.LayoutElementBuilders.Image
import androidx.wear.protolayout.LayoutElementBuilders.LayoutElement
import androidx.wear.protolayout.LayoutElementBuilders.Row
import androidx.wear.protolayout.LayoutElementBuilders.Spacer
import androidx.wear.protolayout.ModifiersBuilders.Background
import androidx.wear.protolayout.ModifiersBuilders.Clickable
import androidx.wear.protolayout.ModifiersBuilders.Corner
import androidx.wear.protolayout.ModifiersBuilders.Modifiers
import androidx.wear.protolayout.ResourceBuilders
import androidx.wear.protolayout.TimelineBuilders.Timeline
import androidx.wear.protolayout.material.Chip
import androidx.wear.protolayout.material.ChipColors
import androidx.wear.protolayout.material.Text
import androidx.wear.protolayout.material.Typography
import androidx.wear.tiles.EventBuilders
import androidx.wear.tiles.RequestBuilders
import androidx.wear.tiles.TileBuilders.Tile
import androidx.wear.tiles.TileService
import com.google.common.util.concurrent.ListenableFuture

/**
 * A glance and one action, never a live gauge: the system redraws Tiles far too rarely for speed.
 * Everything shown comes from [WatchTileStateStore], so it also works with the app closed.
 */
class DiceyTileService : TileService() {
    override fun onTileRequest(requestParams: RequestBuilders.TileRequest): ListenableFuture<Tile> {
        val live = WatchTelemetryService.saveTileSnapshot()
        val model = TileModel.resolve(WatchTileStateStore(this).read(), live, System.currentTimeMillis())
        return ready(DiceyTileLayout.tile(this, model, requestParams.deviceConfiguration))
    }

    override fun onTileResourcesRequest(
        requestParams: RequestBuilders.ResourcesRequest
    ): ListenableFuture<ResourceBuilders.Resources> = ready(DiceyTileLayout.resources())

    /** The elapsed time should be current at the moment the rider swipes here. */
    @Suppress("OVERRIDE_DEPRECATION")
    override fun onTileEnterEvent(requestParams: EventBuilders.TileEnterEvent) = requestUpdate(this)

    private fun <T : Any> ready(value: T): ListenableFuture<T> =
        CallbackToFutureAdapter.getFuture { it.set(value); "dicey-tile" }

    companion object {
        /** Safe to call anywhere, including on devices without a Tile host. */
        fun requestUpdate(context: Context) {
            runCatching { getUpdater(context.applicationContext).requestUpdate(DiceyTileService::class.java) }
        }
    }
}

object DiceyTileLayout {
    private const val RESOURCES_VERSION = "1"
    private const val HEART = "heart"
    private const val PLAY = "play"
    /** Keeps the elapsed time and "2m ago" roughly right while a Tile stays on screen. */
    private const val REFRESH_MS = 60_000L

    fun tile(context: Context, model: TileModel, device: DeviceParameters): Tile {
        val ages = model.kind == TileModel.Kind.RECORDING || model.kind == TileModel.Kind.LOST ||
            model.kind == TileModel.Kind.CONNECTING
        return Tile.Builder()
            .setResourcesVersion(RESOURCES_VERSION)
            .setFreshnessIntervalMillis(if (ages) REFRESH_MS else 0L)
            .setTileTimeline(Timeline.fromLayoutElement(layout(context, model, device)))
            .build()
    }

    fun resources(): ResourceBuilders.Resources = ResourceBuilders.Resources.Builder()
        .setVersion(RESOURCES_VERSION)
        .addIdToImageMapping(HEART, image(R.drawable.ic_tile_heart))
        .addIdToImageMapping(PLAY, image(R.drawable.ic_tile_play))
        .build()

    fun layout(context: Context, model: TileModel, device: DeviceParameters): LayoutElement {
        val clock = model.kind in listOf(TileModel.Kind.RECORDING, TileModel.Kind.PAUSED, TileModel.Kind.LOST)
        val column = Column.Builder()
            .setHorizontalAlignment(LayoutElementBuilders.HORIZONTAL_ALIGN_CENTER)
            .addContent(status(context, model))
            .addContent(gap(4f))
            .addContent(
                text(
                    context, model.headline,
                    if (clock) Typography.TYPOGRAPHY_DISPLAY2 else Typography.TYPOGRAPHY_TITLE3,
                    if (model.kind == TileModel.Kind.LOST) CarbonChrono.TEXT_SECONDARY else CarbonChrono.TEXT
                )
            )
        model.bpm?.let { column.addContent(heartRate(context, it)) }
        model.detail?.let {
            column.addContent(text(context, it, Typography.TYPOGRAPHY_CAPTION1, CarbonChrono.TEXT_SECONDARY))
        }
        column.addContent(gap(10f)).addContent(button(context, model, device))

        return Box.Builder()
            .setWidth(expand())
            .setHeight(expand())
            .setModifiers(Modifiers.Builder().setBackground(background(CarbonChrono.CANVAS, 0f)).build())
            .addContent(column.build())
            .build()
    }

    private fun status(context: Context, model: TileModel): LayoutElement = Row.Builder()
        .setVerticalAlignment(LayoutElementBuilders.VERTICAL_ALIGN_CENTER)
        .addContent(
            Box.Builder().setWidth(dp(8f)).setHeight(dp(8f))
                .setModifiers(Modifiers.Builder().setBackground(background(model.accent, 4f)).build())
                .build()
        )
        .addContent(Spacer.Builder().setWidth(dp(6f)).build())
        .addContent(
            text(
                context, model.status, Typography.TYPOGRAPHY_BUTTON,
                // Emerald is a lamp, not a text colour: the dot carries it.
                if (model.accent == CarbonChrono.EMERALD) CarbonChrono.TEXT else model.accent
            )
        )
        .build()

    private fun heartRate(context: Context, bpm: Int): LayoutElement = Row.Builder()
        .setVerticalAlignment(LayoutElementBuilders.VERTICAL_ALIGN_CENTER)
        .addContent(
            Image.Builder().setResourceId(HEART).setWidth(dp(16f)).setHeight(dp(16f))
                .setColorFilter(
                    LayoutElementBuilders.ColorFilter.Builder().setTint(argb(CarbonChrono.HEART)).build()
                )
                .build()
        )
        .addContent(Spacer.Builder().setWidth(dp(5f)).build())
        .addContent(text(context, bpm.toString(), Typography.TYPOGRAPHY_TITLE3, CarbonChrono.TEXT))
        .build()

    private fun button(context: Context, model: TileModel, device: DeviceParameters): LayoutElement {
        val primary = model.action == TileModel.Action.START_RIDE
        val fill = if (primary) CarbonChrono.EMERALD else CarbonChrono.SURFACE
        val content = if (primary) CarbonChrono.ON_EMERALD else CarbonChrono.TEXT
        return Chip.Builder(context, clickable(context, model.action), device)
            .setWidth(dp(device.screenWidthDp * if (primary) 0.74f else 0.68f))
            .setHorizontalAlignment(LayoutElementBuilders.HORIZONTAL_ALIGN_CENTER)
            .setChipColors(ChipColors(argb(fill), argb(content)))
            .setPrimaryLabelContent(model.button)
            .apply { if (primary) setIconContent(PLAY) }
            .setContentDescription(model.button)
            .build()
    }

    private fun clickable(context: Context, action: TileModel.Action): Clickable {
        val activity = ActionBuilders.AndroidActivity.Builder()
            .setPackageName(context.packageName)
            .setClassName(MainActivity::class.java.name)
        when (action) {
            TileModel.Action.START_RIDE ->
                activity.addKeyToExtraMapping(MainActivity.EXTRA_AUTO_START_RIDE, ActionBuilders.booleanExtra(true))
            TileModel.Action.RECONNECT ->
                activity.addKeyToExtraMapping(MainActivity.EXTRA_RECONNECT, ActionBuilders.booleanExtra(true))
            TileModel.Action.OPEN -> Unit
        }
        return Clickable.Builder()
            .setId(action.name)
            .setOnClick(ActionBuilders.LaunchAction.Builder().setAndroidActivity(activity.build()).build())
            .build()
    }

    private fun text(context: Context, value: String, typography: Int, color: Int): LayoutElement =
        Text.Builder(context, value).setTypography(typography).setColor(argb(color)).setMaxLines(1).build()

    private fun gap(height: Float) = Spacer.Builder().setHeight(dp(height)).build()

    private fun background(color: Int, radius: Float) = Background.Builder()
        .setColor(argb(color))
        .setCorner(Corner.Builder().setRadius(dp(radius)).build())
        .build()

    private fun image(drawable: Int) = ResourceBuilders.ImageResource.Builder()
        .setAndroidResourceByResId(
            ResourceBuilders.AndroidImageResourceByResId.Builder().setResourceId(drawable).build()
        )
        .build()
}
