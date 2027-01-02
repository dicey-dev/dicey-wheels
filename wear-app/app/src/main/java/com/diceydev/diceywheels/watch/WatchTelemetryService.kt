package com.diceydev.diceywheels.watch

import android.Manifest
import android.annotation.SuppressLint
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.bluetooth.BluetoothAdapter
import android.bluetooth.BluetoothDevice
import android.bluetooth.BluetoothGatt
import android.bluetooth.BluetoothGattCharacteristic
import android.bluetooth.BluetoothGattDescriptor
import android.bluetooth.BluetoothGattServer
import android.bluetooth.BluetoothGattServerCallback
import android.bluetooth.BluetoothGattService
import android.bluetooth.BluetoothManager
import android.bluetooth.BluetoothProfile
import android.bluetooth.BluetoothStatusCodes
import android.bluetooth.le.AdvertiseCallback
import android.bluetooth.le.AdvertiseData
import android.bluetooth.le.AdvertiseSettings
import android.bluetooth.le.BluetoothLeAdvertiser
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.content.pm.PackageManager
import android.content.pm.ServiceInfo
import android.hardware.Sensor
import android.hardware.SensorEvent
import android.hardware.SensorEventListener
import android.hardware.SensorManager
import android.os.BatteryManager
import android.os.Build
import android.os.Handler
import android.os.IBinder
import android.os.Looper
import android.os.ParcelUuid
import android.os.PowerManager
import android.os.SystemClock
import android.util.Log
import androidx.core.app.NotificationCompat
import androidx.core.app.ServiceCompat
import androidx.wear.ongoing.OngoingActivity
import androidx.wear.ongoing.Status
import com.diceydev.diceywheels.watch.NotificationQueue.Channel
import com.diceydev.diceywheels.watch.WatchState.Issue
import com.diceydev.diceywheels.watch.WatchState.Link
import kotlin.math.roundToInt
import kotlin.random.Random

/**
 * Foreground service that reads the watch's heart sensors and serves them over Bluetooth LE,
 * next to the Dicey Wheels companion service. It is started, not bound, so leaving the cockpit
 * does not end the broadcast. All mutable state is confined to the main thread.
 */
@SuppressLint("MissingPermission")
class WatchTelemetryService : Service(), SensorEventListener {
    private val main = Handler(Looper.getMainLooper())
    private val heart = HeartTracker()
    private var running = false
    private var receiversRegistered = false
    private var wakeLock: PowerManager.WakeLock? = null
    private var radio: Radio? = null
    private var radioFailures = 0
    private var lastSentHrAtMs = 0L
    private var ignoreHeartUntilMs = 0L
    private var lastTelemetryAtMs = 0L
    private var shownSummary: String? = null
    private val rideStart = RideStart()
    private val tileStore by lazy { WatchTileStateStore(this) }
    private var savedTile: WatchTileSnapshot? = null
    private var tileSavedAtMs = 0L

    // Random start: a restarted service must not repeat the sequence number the phone last saw.
    private var actionSeq = Random.nextInt(256)

    private val restartRadio = Runnable { startRadio() }

    private val receiver = object : BroadcastReceiver() {
        override fun onReceive(context: Context, intent: Intent) {
            when (intent.action) {
                Intent.ACTION_BATTERY_CHANGED -> onBattery(intent)
                BluetoothAdapter.ACTION_STATE_CHANGED ->
                    when (intent.getIntExtra(BluetoothAdapter.EXTRA_STATE, BluetoothAdapter.ERROR)) {
                        BluetoothAdapter.STATE_ON -> startRadio()
                        BluetoothAdapter.STATE_TURNING_OFF, BluetoothAdapter.STATE_OFF -> {
                            stopRadio()
                            update { it.copy(issue = Issue.BLUETOOTH_OFF, issueCode = 0) }
                        }
                    }
            }
        }
    }

    private val tick = object : Runnable {
        override fun run() {
            if (!running) return
            val now = SystemClock.elapsedRealtime()
            if (heart.expire(now)) publishHeart()
            if (now - lastSentHrAtMs >= 950L) sendHeartRate(now)
            if (lastTelemetryAtMs > 0L && now - lastTelemetryAtMs > TELEMETRY_FRESH_MS) {
                lastTelemetryAtMs = 0L
                update { it.copy(telemetry = it.telemetry.withoutReadings(), telemetryStale = true) }
            }
            if (rideStart.expire(now)) {
                Haptics.play(this@WatchTelemetryService, Haptics.Pattern.ERROR)
                update { it.copy(start = rideStart.phase) }
            }
            // The Bluetooth stack can refuse a notification outright; try again until time runs out.
            dispatchStart()
            if (state.riding && now - tileSavedAtMs >= TILE_SAVE_MS) saveTile()
            main.postDelayed(this, 1000L)
        }
    }

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        if (intent?.action == ACTION_STOP) {
            stopSelf()
            return START_NOT_STICKY
        }
        ensureChannel()
        if (!enterForeground()) {
            stopSelf()
            return START_NOT_STICKY
        }
        if (!running) {
            running = true
            instance = this
            acquireWakeLock()
            restore(this)
            update {
                WatchState(
                    broadcasting = true, batteryPct = it.batteryPct,
                    lastKnownRide = it.lastKnownRide, lastRideSec = it.lastRideSec
                )
            }
            registerReceivers()
            startSensors()
            startRadio()
            main.postDelayed(tick, 1000L)
        }
        if (intent?.action == ACTION_START_RIDE) armStart()
        return START_STICKY
    }

    override fun onDestroy() {
        running = false
        if (instance === this) instance = null
        main.removeCallbacksAndMessages(null)
        runCatching { getSystemService(SensorManager::class.java)?.unregisterListener(this) }
        if (receiversRegistered) runCatching { unregisterReceiver(receiver) }
        receiversRegistered = false
        stopRadio()
        heart.clear()
        runCatching { if (wakeLock?.isHeld == true) wakeLock?.release() }
        wakeLock = null
        ServiceCompat.stopForeground(this, ServiceCompat.STOP_FOREGROUND_REMOVE)
        state = WatchState(
            batteryPct = state.batteryPct, lastKnownRide = state.lastKnownRide, lastRideSec = state.lastRideSec
        )
        saveTile()
        DiceyTileService.requestUpdate(this)
        super.onDestroy()
    }

    // Sensors

    private fun startSensors() {
        val sensors = getSystemService(SensorManager::class.java) ?: return
        val heartRate = sensors.getDefaultSensor(Sensor.TYPE_HEART_RATE)
        val registered = heartRate != null && granted(Manifest.permission.BODY_SENSORS) &&
            sensors.registerListener(this, heartRate, SensorManager.SENSOR_DELAY_NORMAL, 0, main)
        update { it.copy(heartSensorAvailable = registered) }
        if (!registered) return
        // Optional hardware. Without a beat sensor there are simply no RR intervals.
        for ((type, delay) in listOf(
            Sensor.TYPE_HEART_BEAT to SensorManager.SENSOR_DELAY_FASTEST,
            Sensor.TYPE_LOW_LATENCY_OFFBODY_DETECT to SensorManager.SENSOR_DELAY_NORMAL
        )) {
            sensors.getDefaultSensor(type)?.let { sensors.registerListener(this, it, delay, 0, main) }
        }
    }

    override fun onSensorChanged(event: SensorEvent) {
        if (!running) return
        val now = SystemClock.elapsedRealtime()
        when (event.sensor.type) {
            Sensor.TYPE_HEART_RATE -> {
                if (now < ignoreHeartUntilMs) return
                val accepted = heart.onHeartRate(event.values.firstOrNull(), event.accuracy, now)
                publishHeart()
                if (accepted) sendHeartRate(now)
            }
            Sensor.TYPE_HEART_BEAT -> {
                if (now < ignoreHeartUntilMs) return
                heart.onBeat(event.timestamp, event.values.firstOrNull() ?: 0f, now)
                publishHeart()
            }
            Sensor.TYPE_LOW_LATENCY_OFFBODY_DETECT -> if (event.values.firstOrNull() == 0f) {
                // The optical sensor can trail for a few seconds after the watch comes off.
                ignoreHeartUntilMs = now + OFF_WRIST_HOLD_MS
                heart.clear()
                publishHeart()
            }
        }
    }

    override fun onAccuracyChanged(sensor: Sensor?, accuracy: Int) {
        if (!running || sensor?.type != Sensor.TYPE_HEART_RATE) return
        heart.onAccuracy(accuracy)
        publishHeart()
    }

    private fun publishHeart() = update { it.copy(bpm = heart.bpm, latestRrMs = heart.latestRrMs) }

    private fun sendHeartRate(now: Long) {
        val bpm = heart.bpm ?: return
        val link = radio ?: return
        if (link.heartSubscribers.isEmpty()) {
            heart.drainRr()
            return
        }
        lastSentHrAtMs = now
        val payload = BleProtocol.encodeHeartRateMeasurement(bpm, heart.drainRr())
        for (device in link.heartSubscribers) link.notify(device, Channel.HEART_RATE, payload)
    }

    private fun onBattery(intent: Intent) {
        val level = intent.getIntExtra(BatteryManager.EXTRA_LEVEL, -1)
        val scale = intent.getIntExtra(BatteryManager.EXTRA_SCALE, 100)
        if (level < 0 || scale <= 0) return
        val pct = (level * 100f / scale).roundToInt().coerceIn(0, 100)
        if (pct == state.batteryPct) return
        update { it.copy(batteryPct = pct) }
        radio?.run { for (device in batterySubscribers) notify(device, Channel.BATTERY, byteArrayOf(pct.toByte())) }
    }

    // Wrist actions

    private fun sendAction(code: Byte): Boolean {
        val link = radio ?: return false
        val payload = BleProtocol.encodeAction(code, ++actionSeq)
        var sent = false
        for (device in link.actionSubscribers) sent = link.notify(device, Channel.ACTION, payload) || sent
        return sent
    }

    /** One tap on START: sent now if the phone is listening, otherwise as soon as it is. */
    private fun armStart() {
        // With a ride under way the rider needs the phone back, not a second start.
        if (state.riding || state.phoneLost) return
        rideStart.arm(SystemClock.elapsedRealtime())
        update { it.copy(start = rideStart.phase) }
        dispatchStart()
    }

    private fun dispatchStart() {
        val companion = state.link == Link.COMPANION
        if (rideStart.onLink(companion, SystemClock.elapsedRealtime()) { sendAction(BleProtocol.ACTION_START) }) {
            Haptics.play(this, Haptics.Pattern.TAP)
        }
        if (state.start != rideStart.phase) update { it.copy(start = rideStart.phase) }
    }

    private fun cancelStart() {
        rideStart.cancel()
        update { it.copy(start = rideStart.phase) }
    }

    private fun onTelemetry(frame: BleProtocol.RideTelemetryFrame) {
        // Only announce changes the rider can feel happen, not the state found on connecting.
        val previous = if (lastTelemetryAtMs > 0L || state.telemetryStale) state.telemetry.rideState else frame.rideState
        lastTelemetryAtMs = SystemClock.elapsedRealtime()
        val answered = frame.rideState != BleProtocol.STATE_IDLE && rideStart.onRiding()
        update { it.withFrame(frame, System.currentTimeMillis()).copy(start = rideStart.phase) }
        if (previous == frame.rideState && !answered) return
        Haptics.play(
            this,
            when (frame.rideState) {
                BleProtocol.STATE_RECORDING -> Haptics.Pattern.RIDE_STARTED
                BleProtocol.STATE_IDLE -> Haptics.Pattern.RIDE_FINISHED
                else -> Haptics.Pattern.RIDE_PAUSED
            }
        )
    }

    // Tile

    private fun saveTile() {
        val snapshot = WatchTileSnapshot.of(state)
        savedTile = snapshot
        tileSavedAtMs = SystemClock.elapsedRealtime()
        tileStore.write(snapshot)
    }

    // Bluetooth

    private fun startRadio() {
        stopRadio()
        if (!running) return
        if (!hasBluetoothPermissions(this)) {
            update { it.copy(issue = Issue.PERMISSIONS, issueCode = 0) }
            return
        }
        val manager = getSystemService(BluetoothManager::class.java)
        val adapter = manager?.adapter
        if (adapter == null || !adapter.isEnabled) {
            update { it.copy(issue = Issue.BLUETOOTH_OFF, issueCode = 0) }
            return
        }
        val next = Radio(adapter)
        radio = next
        if (!next.open(manager)) onRadioFailed(Issue.GATT, 0)
    }

    private fun stopRadio() {
        main.removeCallbacks(restartRadio)
        val old = radio
        radio = null
        old?.close()
        onSubscribersChanged()
        update { it.copy(discoverable = false) }
    }

    /** Keeps trying while the rider wants to broadcast; the cockpit shows the problem meanwhile. */
    private fun onRadioFailed(issue: Issue, code: Int) {
        Log.w(TAG, "Radio setup failed: $issue ($code)")
        stopRadio()
        radioFailures++
        update { it.copy(issue = issue, issueCode = code) }
        main.postDelayed(restartRadio, (radioFailures * 2_000L).coerceAtMost(10_000L))
    }

    private fun onSubscribersChanged() {
        val link = when {
            radio?.actionSubscribers?.isNotEmpty() == true -> Link.COMPANION
            radio?.heartSubscribers?.isNotEmpty() == true -> Link.HEART_RATE_ONLY
            else -> Link.NONE
        }
        if (link != Link.COMPANION) lastTelemetryAtMs = 0L
        update { it.withLink(link) }
        dispatchStart()
    }

    private fun reconnect() {
        if (state.link == Link.COMPANION) return
        radioFailures = 0
        startRadio()
    }

    /** One GATT server plus its advertisement. Replaced as a whole whenever Bluetooth restarts. */
    private inner class Radio(private val adapter: BluetoothAdapter) : BluetoothGattServerCallback() {
        val heartSubscribers = LinkedHashSet<BluetoothDevice>()
        val batterySubscribers = LinkedHashSet<BluetoothDevice>()
        val actionSubscribers = LinkedHashSet<BluetoothDevice>()

        private var server: BluetoothGattServer? = null
        private var advertiser: BluetoothLeAdvertiser? = null
        private val held = HashSet<BluetoothDevice>()

        private val heartRate = notifying(BleProtocol.HEART_RATE_MEASUREMENT_UUID)
        private val battery = notifying(BleProtocol.BATTERY_LEVEL_UUID, BluetoothGattCharacteristic.PROPERTY_READ)
        private val action = notifying(BleProtocol.ACTION_NOTIFY_UUID)
        private val telemetry = BluetoothGattCharacteristic(
            BleProtocol.TELEMETRY_WRITE_UUID,
            BluetoothGattCharacteristic.PROPERTY_WRITE or BluetoothGattCharacteristic.PROPERTY_WRITE_NO_RESPONSE,
            BluetoothGattCharacteristic.PERMISSION_WRITE
        )

        private val serviceTimeout = Runnable { onServiceTimeout() }

        private val services = GattServiceQueue(
            listOf(
                service(BleProtocol.HEART_RATE_SERVICE_UUID, heartRate),
                service(BleProtocol.BATTERY_SERVICE_UUID, battery),
                service(BleProtocol.COMPANION_SERVICE_UUID, telemetry, action)
            ),
            add = { service ->
                main.removeCallbacks(serviceTimeout)
                main.postDelayed(serviceTimeout, SERVICE_TIMEOUT_MS)
                runCatching { server?.addService(service) == true }.getOrDefault(false)
            },
            onReady = {
                main.removeCallbacks(serviceTimeout)
                advertise()
            },
            onFailed = {
                main.removeCallbacks(serviceTimeout)
                onRadioFailed(Issue.GATT, 0)
            }
        )
        private val outbox = NotificationQueue<BluetoothDevice> { device, item -> send(device, item) }

        private val advertiseCallback = object : AdvertiseCallback() {
            override fun onStartSuccess(settingsInEffect: AdvertiseSettings?) = onMain {
                radioFailures = 0
                update { it.copy(discoverable = true, issue = null, issueCode = 0) }
            }

            override fun onStartFailure(errorCode: Int) = onMain {
                if (errorCode == ADVERTISE_FAILED_ALREADY_STARTED) onStartSuccess(null)
                else onRadioFailed(Issue.ADVERTISING, errorCode)
            }
        }

        fun open(manager: BluetoothManager): Boolean {
            server = runCatching { manager.openGattServer(this@WatchTelemetryService, this) }.getOrNull() ?: return false
            // A synchronous refusal reports through onFailed, which has already scheduled the retry.
            services.start()
            return true
        }

        fun close() {
            main.removeCallbacks(serviceTimeout)
            runCatching { advertiser?.stopAdvertising(advertiseCallback) }
            advertiser = null
            val open = server
            server = null
            for (device in held) runCatching { open?.cancelConnection(device) }
            runCatching { open?.close() }
            held.clear()
            heartSubscribers.clear()
            batterySubscribers.clear()
            actionSubscribers.clear()
            outbox.clear()
        }

        fun notify(device: BluetoothDevice, channel: Channel, payload: ByteArray) =
            outbox.offer(device, NotificationQueue.Item(channel, payload), SystemClock.elapsedRealtime())

        private fun onServiceTimeout() {
            if (radio === this) services.onTimeout()
        }

        /** Callbacks arrive on binder threads and may outlive this server. */
        private fun onMain(block: () -> Unit) {
            main.post { if (radio === this) block() }
        }

        private fun advertise() {
            val le = adapter.bluetoothLeAdvertiser ?: return onRadioFailed(Issue.ADVERTISING, 0)
            advertiser = le
            val settings = AdvertiseSettings.Builder()
                .setAdvertiseMode(AdvertiseSettings.ADVERTISE_MODE_BALANCED)
                .setTxPowerLevel(AdvertiseSettings.ADVERTISE_TX_POWER_MEDIUM)
                .setConnectable(AdvertisingPacket.PRIMARY.connectable)
                .setTimeout(0)
                .build()
            runCatching {
                le.startAdvertising(
                    settings, AdvertisingPacket.PRIMARY.toData(), AdvertisingPacket.SCAN_RESPONSE.toData(), advertiseCallback
                )
            }.onFailure { onRadioFailed(Issue.ADVERTISING, 0) }
        }

        @Suppress("DEPRECATION")
        private fun send(device: BluetoothDevice, item: NotificationQueue.Item): Boolean {
            val target = when (item.channel) {
                Channel.ACTION -> action
                Channel.HEART_RATE -> heartRate
                Channel.BATTERY -> battery
            }
            val open = server ?: return false
            return runCatching {
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                    open.notifyCharacteristicChanged(device, target, false, item.payload) == BluetoothStatusCodes.SUCCESS
                } else {
                    target.value = item.payload
                    open.notifyCharacteristicChanged(device, target, false)
                }
            }.getOrDefault(false)
        }

        private fun respond(device: BluetoothDevice, requestId: Int, status: Int, offset: Int = 0, value: ByteArray? = null) {
            runCatching { server?.sendResponse(device, requestId, status, offset, value) }
        }

        override fun onServiceAdded(status: Int, service: BluetoothGattService) = onMain {
            services.onServiceAdded(status == BluetoothGatt.GATT_SUCCESS)
        }

        override fun onNotificationSent(device: BluetoothDevice, status: Int) = onMain {
            outbox.onSent(device, SystemClock.elapsedRealtime())
        }

        override fun onConnectionStateChange(device: BluetoothDevice, status: Int, newState: Int) = onMain {
            // Connecting alone means nothing here; see WatchState.Link.
            if (newState != BluetoothProfile.STATE_DISCONNECTED) return@onMain
            heartSubscribers.remove(device)
            batterySubscribers.remove(device)
            actionSubscribers.remove(device)
            held.remove(device)
            outbox.remove(device)
            onSubscribersChanged()
        }

        override fun onCharacteristicReadRequest(
            device: BluetoothDevice, requestId: Int, offset: Int, characteristic: BluetoothGattCharacteristic
        ) = onMain {
            when {
                characteristic.uuid != BleProtocol.BATTERY_LEVEL_UUID ->
                    respond(device, requestId, BluetoothGatt.GATT_READ_NOT_PERMITTED)
                offset > 0 -> respond(device, requestId, BluetoothGatt.GATT_INVALID_OFFSET)
                else -> respond(
                    device, requestId, BluetoothGatt.GATT_SUCCESS, value = byteArrayOf(state.batteryPct.toByte())
                )
            }
        }

        override fun onCharacteristicWriteRequest(
            device: BluetoothDevice, requestId: Int, characteristic: BluetoothGattCharacteristic,
            preparedWrite: Boolean, responseNeeded: Boolean, offset: Int, value: ByteArray?
        ) = onMain {
            val frame = value?.takeIf {
                characteristic.uuid == BleProtocol.TELEMETRY_WRITE_UUID && !preparedWrite && offset == 0
            }?.let(BleProtocol::decodeTelemetry)
            if (responseNeeded) {
                respond(
                    device, requestId,
                    if (frame != null) BluetoothGatt.GATT_SUCCESS else BluetoothGatt.GATT_REQUEST_NOT_SUPPORTED
                )
            }
            if (frame != null && device in actionSubscribers) onTelemetry(frame)
        }

        override fun onExecuteWrite(device: BluetoothDevice, requestId: Int, execute: Boolean) = onMain {
            respond(device, requestId, BluetoothGatt.GATT_REQUEST_NOT_SUPPORTED)
        }

        override fun onDescriptorReadRequest(
            device: BluetoothDevice, requestId: Int, offset: Int, descriptor: BluetoothGattDescriptor
        ) = onMain {
            val subscribers = subscribersOf(descriptor)
            if (subscribers == null) {
                respond(device, requestId, BluetoothGatt.GATT_READ_NOT_PERMITTED)
            } else if (offset > 1) {
                respond(device, requestId, BluetoothGatt.GATT_INVALID_OFFSET)
            } else {
                val value = if (device in subscribers) BluetoothGattDescriptor.ENABLE_NOTIFICATION_VALUE
                else BluetoothGattDescriptor.DISABLE_NOTIFICATION_VALUE
                respond(device, requestId, BluetoothGatt.GATT_SUCCESS, offset, value.copyOfRange(offset, value.size))
            }
        }

        override fun onDescriptorWriteRequest(
            device: BluetoothDevice, requestId: Int, descriptor: BluetoothGattDescriptor,
            preparedWrite: Boolean, responseNeeded: Boolean, offset: Int, value: ByteArray?
        ) = onMain {
            val subscribers = subscribersOf(descriptor)
            val valid = subscribers != null && !preparedWrite && offset == 0 && value?.size == 2
            if (responseNeeded) {
                respond(device, requestId, if (valid) BluetoothGatt.GATT_SUCCESS else BluetoothGatt.GATT_REQUEST_NOT_SUPPORTED)
            }
            if (!valid) return@onMain
            if (value!![0].toInt() and 1 != 0) {
                subscribers!!.add(device)
                // Hold the link for our receivers, so another watch app letting go cannot drop it.
                if (held.add(device)) runCatching { server?.connect(device, false) }
            } else {
                subscribers!!.remove(device)
            }
            onSubscribersChanged()
            if (subscribers === heartSubscribers) sendHeartRate(SystemClock.elapsedRealtime())
        }

        private fun subscribersOf(descriptor: BluetoothGattDescriptor) =
            if (descriptor.uuid != BleProtocol.CCCD_UUID) null
            else when (descriptor.characteristic?.uuid) {
                BleProtocol.HEART_RATE_MEASUREMENT_UUID -> heartSubscribers
                BleProtocol.BATTERY_LEVEL_UUID -> batterySubscribers
                BleProtocol.ACTION_NOTIFY_UUID -> actionSubscribers
                else -> null
            }

        private fun notifying(uuid: java.util.UUID, extraProperties: Int = 0) = BluetoothGattCharacteristic(
            uuid,
            BluetoothGattCharacteristic.PROPERTY_NOTIFY or extraProperties,
            BluetoothGattCharacteristic.PERMISSION_READ
        ).apply {
            addDescriptor(
                BluetoothGattDescriptor(
                    BleProtocol.CCCD_UUID,
                    BluetoothGattDescriptor.PERMISSION_READ or BluetoothGattDescriptor.PERMISSION_WRITE
                )
            )
        }

        private fun service(uuid: java.util.UUID, vararg characteristics: BluetoothGattCharacteristic) =
            BluetoothGattService(uuid, BluetoothGattService.SERVICE_TYPE_PRIMARY).apply {
                characteristics.forEach(::addCharacteristic)
            }
    }

    // Platform plumbing

    private fun registerReceivers() {
        val filter = IntentFilter(Intent.ACTION_BATTERY_CHANGED).apply {
            addAction(BluetoothAdapter.ACTION_STATE_CHANGED)
        }
        // Both are protected system broadcasts. The battery level is sticky and arrives at once.
        registerReceiver(receiver, filter)
        receiversRegistered = true
    }

    private fun acquireWakeLock() {
        val power = getSystemService(PowerManager::class.java) ?: return
        wakeLock = power.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "DiceyWatch:Telemetry").apply {
            setReferenceCounted(false)
            acquire(12L * 60L * 60L * 1000L)
        }
    }

    private fun granted(permission: String) = checkSelfPermission(permission) == PackageManager.PERMISSION_GRANTED

    private fun enterForeground(): Boolean {
        val connected = ServiceInfo.FOREGROUND_SERVICE_TYPE_CONNECTED_DEVICE
        val types = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE &&
            granted(Manifest.permission.BODY_SENSORS)
        ) {
            // After a restart from the background the health type can be refused on its own.
            listOf(connected or ServiceInfo.FOREGROUND_SERVICE_TYPE_HEALTH, connected)
        } else {
            listOf(connected)
        }
        val notification = buildNotification(state.summary)
        return types.any { type ->
            runCatching { ServiceCompat.startForeground(this, NOTIFICATION_ID, notification, type) }
                .onFailure { Log.w(TAG, "Foreground service type $type refused", it) }
                .isSuccess
        }
    }

    private fun ensureChannel() {
        val channel = NotificationChannel(CHANNEL_ID, "Live broadcast", NotificationManager.IMPORTANCE_LOW).apply {
            description = "Keeps heart rate and ride controls connected while you ride."
            setShowBadge(false)
        }
        getSystemService(NotificationManager::class.java)?.createNotificationChannel(channel)
    }

    private fun buildNotification(text: String): Notification {
        val open = PendingIntent.getActivity(
            this, 0,
            Intent(this, MainActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK),
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        )
        val stop = PendingIntent.getService(
            this, 1,
            Intent(this, WatchTelemetryService::class.java).setAction(ACTION_STOP),
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        )
        val builder = NotificationCompat.Builder(this, CHANNEL_ID)
            .setContentTitle("Dicey Watch")
            .setContentText(text)
            .setSmallIcon(R.drawable.ic_stat_dicey)
            .setColor(CarbonChrono.EMERALD)
            .setOngoing(true)
            .setOnlyAlertOnce(true)
            .setCategory(NotificationCompat.CATEGORY_WORKOUT)
            .setForegroundServiceBehavior(NotificationCompat.FOREGROUND_SERVICE_IMMEDIATE)
            .setContentIntent(open)
            .addAction(R.drawable.ic_stat_dicey, "Stop", stop)
        // Puts a tappable Dicey icon on the watch face for the way back into the cockpit.
        OngoingActivity.Builder(applicationContext, NOTIFICATION_ID, builder)
            .setStaticIcon(R.drawable.ic_stat_dicey)
            .setTouchIntent(open)
            .setStatus(Status.Builder().addTemplate(text).build())
            .build()
            .apply(applicationContext)
        return builder.build()
    }

    private fun update(transform: (WatchState) -> WatchState) {
        if (!running) return
        state = transform(state)
        val summary = state.summary
        if (summary != shownSummary) {
            shownSummary = summary
            // Posting is a no-op when the rider declined notifications.
            getSystemService(NotificationManager::class.java)?.notify(NOTIFICATION_ID, buildNotification(summary))
        }
        if (WatchTileSnapshot.of(state).differsFrom(savedTile)) {
            saveTile()
            DiceyTileService.requestUpdate(this)
        }
    }

    companion object {
        private const val TAG = "DiceyWatch"
        private const val CHANNEL_ID = "dicey_watch_telemetry"
        private const val NOTIFICATION_ID = 5001
        private const val ACTION_STOP = "com.diceydev.diceywheels.watch.ACTION_STOP"
        private const val ACTION_START_RIDE = "com.diceydev.diceywheels.watch.ACTION_START_RIDE"
        /** How old the elapsed time may be if the process dies mid-ride. */
        private const val TILE_SAVE_MS = 15_000L
        private const val SERVICE_TIMEOUT_MS = 5_000L
        private const val TELEMETRY_FRESH_MS = 6_000L
        private const val OFF_WRIST_HOLD_MS = 5_000L

        private var instance: WatchTelemetryService? = null
        private val listeners = LinkedHashSet<(WatchState) -> Unit>()

        /** Main thread only, like everything that reads or observes it. */
        var state = WatchState()
            private set(next) {
                if (field == next) return
                field = next
                listeners.toList().forEach { it(next) }
            }

        fun addListener(listener: (WatchState) -> Unit) {
            listeners.add(listener)
            listener(state)
        }

        fun removeListener(listener: (WatchState) -> Unit) {
            listeners.remove(listener)
        }

        fun start(context: Context) =
            context.startForegroundService(Intent(context, WatchTelemetryService::class.java))

        /** Starts broadcasting if need be and begins a ride once the phone listens. */
        fun startRide(context: Context) = context.startForegroundService(
            Intent(context, WatchTelemetryService::class.java).setAction(ACTION_START_RIDE)
        )

        /** Cancels a start that is still waiting, and the broadcast too if nobody is using it. */
        fun cancelStart(context: Context) {
            instance?.cancelStart()
            if (state.link == Link.NONE) stop(context)
        }

        /** Advertises afresh, or starts broadcasting, to get a lost phone back. */
        fun reconnect(context: Context) {
            instance?.reconnect() ?: start(context)
        }

        /** For a phone that will not come back. The ride itself stays on the phone. */
        fun forgetRide(context: Context) {
            state = state.copy(lastKnownRide = null)
            WatchTileStateStore(context).write(WatchTileSnapshot.of(state))
            DiceyTileService.requestUpdate(context)
            stop(context)
        }

        /** Picks up the last known ride after the process was killed. */
        fun restore(context: Context) {
            if (instance?.running == true && state.broadcasting) return
            val saved = WatchTileStateStore(context).read()
            state = state.copy(
                lastKnownRide = saved.ride?.takeUnless { it.expired(System.currentTimeMillis()) },
                lastRideSec = saved.lastRideSec
            )
        }

        /** Stores current numbers for the Tile. Returns false when no service is running. */
        fun saveTileSnapshot(): Boolean = instance?.saveTile() != null

        fun stop(context: Context) = context.stopService(Intent(context, WatchTelemetryService::class.java))

        /** Returns false when no companion phone is listening for wrist actions. */
        fun sendAction(code: Byte): Boolean = instance?.sendAction(code) == true

        fun bluetoothPermissions(): List<String> =
            if (Build.VERSION.SDK_INT < Build.VERSION_CODES.S) emptyList()
            else listOf(Manifest.permission.BLUETOOTH_ADVERTISE, Manifest.permission.BLUETOOTH_CONNECT)

        fun hasBluetoothPermissions(context: Context) = bluetoothPermissions().all {
            context.checkSelfPermission(it) == PackageManager.PERMISSION_GRANTED
        }
    }
}

private fun AdvertisingPacket.toData(): AdvertiseData = AdvertiseData.Builder()
    .setIncludeDeviceName(false)
    .apply { serviceUuids.forEach { addServiceUuid(ParcelUuid(it)) } }
    .build()
