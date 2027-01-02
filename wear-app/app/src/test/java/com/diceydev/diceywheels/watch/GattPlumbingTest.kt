package com.diceydev.diceywheels.watch

import com.diceydev.diceywheels.watch.NotificationQueue.Channel
import com.diceydev.diceywheels.watch.NotificationQueue.Item
import java.util.UUID
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class GattPlumbingTest {
    // Advertising size

    @Test
    fun bothPacketsFitLegacyAdvertising() {
        // Flags (3) + one 16-bit UUID (2 + 2).
        assertEquals(7, AdvertisingPacket.PRIMARY.sizeBytes)
        // One 128-bit UUID (2 + 16).
        assertEquals(18, AdvertisingPacket.SCAN_RESPONSE.sizeBytes)
        assertTrue(AdvertisingPacket.PRIMARY.sizeBytes <= AdvertisingPacket.MAX_BYTES)
        assertTrue(AdvertisingPacket.SCAN_RESPONSE.sizeBytes <= AdvertisingPacket.MAX_BYTES)
    }

    @Test
    fun packetsCarryTheServicesThePhoneScansFor() {
        assertEquals(listOf(BleProtocol.HEART_RATE_SERVICE_UUID), AdvertisingPacket.PRIMARY.serviceUuids)
        assertEquals(listOf(BleProtocol.COMPANION_SERVICE_UUID), AdvertisingPacket.SCAN_RESPONSE.serviceUuids)
    }

    @Test
    fun onlyTheBluetoothBaseUuidIsShortened() {
        val nearMiss = UUID.fromString("0000180d-0000-1000-8000-00805f9b34fc")
        assertEquals(18, AdvertisingPacket(listOf(nearMiss), connectable = false).sizeBytes)
        // Two full UUIDs are exactly the kind of packet Android rejects.
        val oversized = AdvertisingPacket(listOf(nearMiss, BleProtocol.COMPANION_SERVICE_UUID), connectable = true)
        assertTrue(oversized.sizeBytes > AdvertisingPacket.MAX_BYTES)
    }

    // Service registration

    private class Harness(services: List<String>, private val accept: (String) -> Boolean = { true }) {
        val log = ArrayList<String>()
        val queue = GattServiceQueue(
            services, add = { log.add(it); accept(it) }, onReady = { log.add("ready") }, onFailed = { log.add("failed") }
        )
    }

    @Test
    fun addsOneServiceAtATimeAndAdvertisesLast() {
        val h = Harness(listOf("hr", "battery", "companion"))
        h.queue.start()
        assertEquals(listOf("hr"), h.log)
        h.queue.onServiceAdded(true)
        assertEquals(listOf("hr", "battery"), h.log)
        h.queue.onServiceAdded(true)
        assertEquals(listOf("hr", "battery", "companion"), h.log)
        assertFalse(h.queue.finished)
        h.queue.onServiceAdded(true)
        assertEquals(listOf("hr", "battery", "companion", "ready"), h.log)
        assertTrue(h.queue.finished)
    }

    @Test
    fun repeatedStartOrCallbackCannotSkipAhead() {
        val h = Harness(listOf("hr", "battery"))
        h.queue.onServiceAdded(true)
        assertTrue(h.log.isEmpty())
        h.queue.start()
        h.queue.start()
        assertEquals(listOf("hr"), h.log)
        h.queue.onServiceAdded(true)
        h.queue.onServiceAdded(true)
        h.queue.onServiceAdded(true)
        assertEquals(listOf("hr", "battery", "ready"), h.log)
    }

    @Test
    fun neverAdvertisesAfterAFailure() {
        val refused = Harness(listOf("hr", "battery", "companion")) { it != "battery" }
        refused.queue.start()
        refused.queue.onServiceAdded(true)
        refused.queue.onServiceAdded(true)
        assertEquals(listOf("hr", "battery", "failed"), refused.log)

        val badStatus = Harness(listOf("hr", "battery"))
        badStatus.queue.start()
        badStatus.queue.onServiceAdded(false)
        badStatus.queue.onServiceAdded(true)
        assertEquals(listOf("hr", "failed"), badStatus.log)

        val silent = Harness(listOf("hr"))
        silent.queue.start()
        silent.queue.onTimeout()
        silent.queue.onServiceAdded(true)
        silent.queue.onTimeout()
        assertEquals(listOf("hr", "failed"), silent.log)
    }

    // Notifications

    private val sent = ArrayList<String>()
    private var accept = true
    private val outbox = NotificationQueue<String> { device, item ->
        sent.add("$device:${item.channel}:${item.payload[0]}")
        accept
    }

    private fun offer(channel: Channel, value: Int, now: Long = 0, device: String = "phone") =
        outbox.offer(device, Item(channel, byteArrayOf(value.toByte())), now)

    @Test
    fun waitsForEachNotificationAndLetsActionsJumpAhead() {
        offer(Channel.HEART_RATE, 70)
        offer(Channel.HEART_RATE, 71)
        offer(Channel.HEART_RATE, 72)
        assertTrue(offer(Channel.ACTION, 1))
        assertTrue(offer(Channel.ACTION, 2))
        assertEquals(listOf("phone:HEART_RATE:70"), sent)
        repeat(4) { outbox.onSent("phone", 10) }
        assertEquals(
            listOf("phone:HEART_RATE:70", "phone:ACTION:1", "phone:ACTION:2", "phone:HEART_RATE:72"), sent
        )
    }

    @Test
    fun devicesDoNotBlockEachOther() {
        offer(Channel.HEART_RATE, 70, device = "a")
        offer(Channel.HEART_RATE, 70, device = "b")
        assertEquals(listOf("a:HEART_RATE:70", "b:HEART_RATE:70"), sent)
    }

    @Test
    fun reportsARefusedActionAndRecovers() {
        accept = false
        assertFalse(offer(Channel.ACTION, 1))
        accept = true
        assertTrue(offer(Channel.ACTION, 2))
        assertEquals("phone:ACTION:2", sent.last())
    }

    @Test
    fun aLostCallbackOnlyStallsBriefly() {
        offer(Channel.HEART_RATE, 70, now = 0)
        offer(Channel.HEART_RATE, 71, now = 1_000)
        assertEquals(1, sent.size)
        offer(Channel.HEART_RATE, 72, now = 2_000)
        assertEquals("phone:HEART_RATE:72", sent.last())
        assertEquals(2, sent.size)
    }
}
