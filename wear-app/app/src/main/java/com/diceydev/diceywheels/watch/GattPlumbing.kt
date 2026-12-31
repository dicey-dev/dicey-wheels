package com.diceydev.diceywheels.watch

import java.util.UUID

/** What goes into one legacy advertising packet, kept separate from Android so its size is testable. */
data class AdvertisingPacket(val serviceUuids: List<UUID>, val connectable: Boolean) {
    /** Mirrors Android's own size check. Exceeding [MAX_BYTES] fails with ADVERTISE_FAILED_DATA_TOO_LARGE. */
    val sizeBytes: Int
        get() {
            val flags = if (connectable) 3 else 0
            val (short, full) = serviceUuids.partition(::is16Bit)
            return flags +
                (if (short.isEmpty()) 0 else 2 + short.size * 2) +
                (if (full.isEmpty()) 0 else 2 + full.size * 16)
        }

    companion object {
        const val MAX_BYTES = 31

        /**
         * The Bluetooth name is never included: "Galaxy Watch7 (XXXX)" alone can overflow the packet.
         * The phone identifies us by the companion UUID in the scan response instead.
         */
        val PRIMARY = AdvertisingPacket(listOf(BleProtocol.HEART_RATE_SERVICE_UUID), connectable = true)
        val SCAN_RESPONSE = AdvertisingPacket(listOf(BleProtocol.COMPANION_SERVICE_UUID), connectable = false)

        private const val BASE_LSB = -0x7fffff7fa064cb05L // 8000-00805f9b34fb

        private fun is16Bit(uuid: UUID) =
            uuid.leastSignificantBits == BASE_LSB &&
                (uuid.mostSignificantBits and 0xFFFFL) == 0x1000L &&
                (uuid.mostSignificantBits ushr 48) == 0L
    }
}

/**
 * Registers GATT services strictly one at a time.
 *
 * BluetoothGattServer tracks a single pending service, so calling addService() again before
 * onServiceAdded() silently loses services. [onReady] (start advertising) runs only once every
 * service is confirmed.
 */
class GattServiceQueue<T>(
    services: List<T>,
    private val add: (T) -> Boolean,
    private val onReady: () -> Unit,
    private val onFailed: () -> Unit
) {
    private val waiting = ArrayDeque(services)
    private var inFlight = false
    var finished = false
        private set

    fun start() = next()

    fun onServiceAdded(success: Boolean) {
        if (finished || !inFlight) return
        inFlight = false
        if (success) next() else fail()
    }

    /** A callback that never arrives must not leave the watch half registered. */
    fun onTimeout() {
        if (!finished) fail()
    }

    private fun next() {
        if (finished || inFlight) return
        val service = waiting.removeFirstOrNull()
        if (service == null) {
            finished = true
            onReady()
            return
        }
        inFlight = true
        if (!add(service)) fail()
    }

    private fun fail() {
        finished = true
        onFailed()
    }
}

/**
 * One outstanding notification per device, as Android requires (wait for onNotificationSent()).
 *
 * Wrist actions jump ahead and are never dropped by newer readings. Readings of the same kind are
 * replaced, so a slow link delivers the latest value rather than a backlog.
 */
class NotificationQueue<D : Any>(private val send: (D, Item) -> Boolean) {
    class Item(val channel: Channel, val payload: ByteArray)
    enum class Channel { ACTION, HEART_RATE, BATTERY }

    private class Lane {
        val waiting = ArrayDeque<Item>()
        var sentAtMs: Long? = null
    }

    private val lanes = HashMap<D, Lane>()

    /** Returns false only when the item was rejected outright by the Bluetooth stack. */
    fun offer(device: D, item: Item, nowMs: Long): Boolean {
        val lane = lanes.getOrPut(device) { Lane() }
        if (item.channel == Channel.ACTION) {
            val firstReading = lane.waiting.indexOfFirst { it.channel != Channel.ACTION }
            lane.waiting.add(if (firstReading < 0) lane.waiting.size else firstReading, item)
        } else {
            lane.waiting.removeAll { it.channel == item.channel }
            lane.waiting.addLast(item)
        }
        val sentAt = lane.sentAtMs
        if (sentAt != null && nowMs - sentAt < STUCK_MS) return true
        lane.sentAtMs = null
        return item !in pump(device, lane, nowMs)
    }

    fun onSent(device: D, nowMs: Long) {
        val lane = lanes[device] ?: return
        lane.sentAtMs = null
        pump(device, lane, nowMs)
    }

    fun remove(device: D) {
        lanes.remove(device)
    }

    fun clear() = lanes.clear()

    /** Sends the next deliverable item and returns those the stack refused. */
    private fun pump(device: D, lane: Lane, nowMs: Long): List<Item> {
        val refused = ArrayList<Item>()
        while (true) {
            val item = lane.waiting.removeFirstOrNull() ?: return refused
            if (send(device, item)) {
                lane.sentAtMs = nowMs
                return refused
            }
            refused.add(item)
        }
    }

    private companion object {
        const val STUCK_MS = 2_000L
    }
}
