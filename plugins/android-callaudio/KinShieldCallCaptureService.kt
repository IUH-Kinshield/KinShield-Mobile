package click.kinshield.mobile.callaudio

import android.annotation.SuppressLint
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.media.AudioDeviceInfo
import android.media.AudioFormat
import android.media.AudioManager
import android.media.AudioRecord
import android.media.MediaRecorder
import android.media.audiofx.AcousticEchoCanceler
import android.media.audiofx.NoiseSuppressor
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.IBinder
import android.os.Looper
import android.os.ParcelFileDescriptor
import android.speech.RecognitionListener
import android.speech.RecognizerIntent
import android.speech.SpeechRecognizer
import androidx.core.app.NotificationCompat
import java.io.OutputStream
import java.util.concurrent.atomic.AtomicBoolean
import kotlin.math.abs
import kotlin.math.log10
import kotlin.math.sqrt

class KinShieldCallCaptureService : Service() {

    companion object {
        const val EXTRA_AUTO_SPEAKERPHONE = "autoSpeakerphone"
        const val EXTRA_PREFERRED_SOURCE = "preferredSource"

        private const val CHANNEL_ID = "kinshield_call_audio_capture"
        private const val CHANNEL_NAME = "Bảo vệ cuộc gọi KinShield"
        private const val NOTIFICATION_ID = 41031

        private const val SAMPLE_RATE = 16000
        private const val CHANNEL_CONFIG = AudioFormat.CHANNEL_IN_MONO
        private const val AUDIO_FORMAT = AudioFormat.ENCODING_PCM_16BIT
        private const val CHUNK_SAMPLES = 1600 // 100ms at 16kHz
        private const val CHUNK_BYTES = CHUNK_SAMPLES * 2

        private const val ZERO_FALLBACK_WINDOW_MS = 2500L
        private const val LEVEL_EMIT_INTERVAL_MS = 300L
        private const val STT_RESTART_DELAY_MS = 280L
        private const val STT_WATCHDOG_MS = 22000L
        private const val SPEAKERPHONE_GAIN = 2.5f
    }

    private data class AudioSourceOption(
        val name: String,
        val value: Int,
    )

    private val running = AtomicBoolean(false)
    private val mainHandler = Handler(Looper.getMainLooper())
    private val pipeLock = Any()

    private var captureThread: Thread? = null
    private var speechRecognizer: SpeechRecognizer? = null
    private var pipeReadFd: ParcelFileDescriptor? = null
    private var pipeWriteFd: ParcelFileDescriptor? = null
    private var pipeWriteStream: OutputStream? = null
    private var previousSpeakerphone: Boolean = false
    private var speakerphoneOverridden: Boolean = false
    private var sttRestartScheduled: Boolean = false

    @Volatile
    private var sttPipeActive: Boolean = false

    @Volatile
    private var lastSttActivityMs: Long = 0L

    @Volatile
    private var preferredSourceName: String? = null

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        val autoSpeaker = intent?.getBooleanExtra(EXTRA_AUTO_SPEAKERPHONE, true) ?: true
        preferredSourceName = intent?.getStringExtra(EXTRA_PREFERRED_SOURCE)
        KinShieldCallAudioStore.autoSpeakerphone = autoSpeaker

        try {
            startMicrophoneForeground()
        } catch (err: Exception) {
            KinShieldCallAudioStore.isCaptureActive = false
            KinShieldCallAudioStore.emitStatus("error", "FGS_MICROPHONE_FAILED: ${err.message}")
            stopSelf()
            return START_NOT_STICKY
        }

        if (autoSpeaker) {
            applySpeakerphone(true)
        }

        if (running.compareAndSet(false, true)) {
            KinShieldCallAudioStore.isCaptureActive = true
            KinShieldCallAudioStore.isSilencedByOs = false
            KinShieldCallAudioStore.emitStatus("started")
            startPipeSpeechRecognizerIfSupported()
            startCaptureLoop()
        }

        return START_STICKY
    }

    override fun onDestroy() {
        running.set(false)
        KinShieldCallAudioStore.isCaptureActive = false
        KinShieldCallAudioStore.sttPipeActive = false
        sttPipeActive = false

        mainHandler.removeCallbacksAndMessages(null)
        closePipeSafely()
        destroySpeechRecognizerOnMain()

        try {
            captureThread?.interrupt()
            captureThread?.join(600)
        } catch (_: Exception) {
        }
        captureThread = null

        if (speakerphoneOverridden) {
            applySpeakerphone(previousSpeakerphone, restore = true)
            speakerphoneOverridden = false
        }

        KinShieldCallAudioStore.activeAudioSource = "NONE"
        KinShieldCallAudioStore.emitStatus("stopped")
        super.onDestroy()
    }

    private fun startMicrophoneForeground() {
        val manager = getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            val channel = NotificationChannel(
                CHANNEL_ID,
                CHANNEL_NAME,
                NotificationManager.IMPORTANCE_LOW,
            ).apply {
                description = "Giữ kết nối micro chế độ 1 máy để phân tích cuộc gọi nghi ngờ lừa đảo"
            }
            manager.createNotificationChannel(channel)
        }

        val openIntent = Intent(Intent.ACTION_VIEW, Uri.parse("kinshield://calls")).apply {
            setPackage(packageName)
            addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP)
        }
        val pendingFlags = PendingIntent.FLAG_UPDATE_CURRENT or
            (if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) PendingIntent.FLAG_IMMUTABLE else 0)
        val pendingIntent = PendingIntent.getActivity(this, NOTIFICATION_ID, openIntent, pendingFlags)

        val notification: Notification = NotificationCompat.Builder(this, CHANNEL_ID)
            .setSmallIcon(applicationInfo.icon)
            .setContentTitle("KinShield • Đang bảo vệ cuộc gọi")
            .setContentText("Bật loa ngoài để nghe rõ người gọi. Chạm để mở màn hình cảnh báo.")
            .setOngoing(true)
            .setPriority(NotificationCompat.PRIORITY_LOW)
            .setContentIntent(pendingIntent)
            .build()

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
            startForeground(
                NOTIFICATION_ID,
                notification,
                ServiceInfo.FOREGROUND_SERVICE_TYPE_MICROPHONE,
            )
        } else {
            startForeground(NOTIFICATION_ID, notification)
        }
    }

    private fun applySpeakerphone(enable: Boolean, restore: Boolean = false) {
        try {
            val audioManager = getSystemService(Context.AUDIO_SERVICE) as AudioManager
            if (!restore && !speakerphoneOverridden) {
                @Suppress("DEPRECATION")
                previousSpeakerphone = audioManager.isSpeakerphoneOn
                speakerphoneOverridden = true
            }
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
                if (enable) {
                    val speaker = audioManager.availableCommunicationDevices.firstOrNull {
                        it.type == AudioDeviceInfo.TYPE_BUILTIN_SPEAKER
                    }
                    if (speaker != null) {
                        audioManager.setCommunicationDevice(speaker)
                    }
                } else {
                    audioManager.clearCommunicationDevice()
                }
            }
            @Suppress("DEPRECATION")
            audioManager.isSpeakerphoneOn = enable
        } catch (_: Exception) {
            // Some OEMs restrict speakerphone changes outside active calls.
        }
    }

    private fun buildSourceOrder(): List<AudioSourceOption> {
        val base = mutableListOf(
            AudioSourceOption("VOICE_RECOGNITION", MediaRecorder.AudioSource.VOICE_RECOGNITION),
        )
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.N) {
            base.add(AudioSourceOption("UNPROCESSED", MediaRecorder.AudioSource.UNPROCESSED))
        }
        base.add(AudioSourceOption("CAMCORDER", MediaRecorder.AudioSource.CAMCORDER))
        base.add(AudioSourceOption("MIC", MediaRecorder.AudioSource.MIC))
        base.add(AudioSourceOption("VOICE_COMMUNICATION", MediaRecorder.AudioSource.VOICE_COMMUNICATION))

        val preferred = preferredSourceName?.uppercase()?.trim()
        if (!preferred.isNullOrEmpty()) {
            val match = base.firstOrNull { it.name == preferred }
            if (match != null) {
                base.remove(match)
                base.add(0, match)
            }
        }
        return base
    }

    private fun disableAudioEffects(sessionId: Int): Pair<AcousticEchoCanceler?, NoiseSuppressor?> {
        var aec: AcousticEchoCanceler? = null
        var ns: NoiseSuppressor? = null
        try {
            if (AcousticEchoCanceler.isAvailable()) {
                aec = AcousticEchoCanceler.create(sessionId)
                aec?.enabled = false
            }
        } catch (_: Exception) {
            aec = null
        }
        try {
            if (NoiseSuppressor.isAvailable()) {
                ns = NoiseSuppressor.create(sessionId)
                ns?.enabled = false
            }
        } catch (_: Exception) {
            ns = null
        }
        return Pair(aec, ns)
    }

    @SuppressLint("MissingPermission")
    private fun createAudioRecord(source: Int): AudioRecord? {
        val minBuf = AudioRecord.getMinBufferSize(SAMPLE_RATE, CHANNEL_CONFIG, AUDIO_FORMAT)
        if (minBuf <= 0) return null
        val bufferSize = maxOf(minBuf * 2, CHUNK_BYTES * 4)
        return try {
            val recorder = AudioRecord(
                source,
                SAMPLE_RATE,
                CHANNEL_CONFIG,
                AUDIO_FORMAT,
                bufferSize,
            )
            if (recorder.state != AudioRecord.STATE_INITIALIZED) {
                recorder.release()
                null
            } else {
                recorder
            }
        } catch (_: Exception) {
            null
        }
    }

    private fun audioModeName(): String {
        return try {
            val am = getSystemService(Context.AUDIO_SERVICE) as AudioManager
            when (am.mode) {
                AudioManager.MODE_IN_CALL -> "MODE_IN_CALL"
                AudioManager.MODE_IN_COMMUNICATION -> "MODE_IN_COMMUNICATION"
                AudioManager.MODE_RINGTONE -> "MODE_RINGTONE"
                AudioManager.MODE_CALL_SCREENING -> "MODE_CALL_SCREENING"
                else -> "MODE_NORMAL"
            }
        } catch (_: Exception) {
            "UNKNOWN"
        }
    }

    private fun startCaptureLoop() {
        captureThread = Thread({
            val sources = buildSourceOrder()
            var sourceIndex = 0
            var attemptedAllSources = false
            val pcmShort = ShortArray(CHUNK_SAMPLES)
            val pcmBytes = ByteArray(CHUNK_BYTES)

            while (running.get()) {
                val option = sources[sourceIndex % sources.size]
                val recorder = createAudioRecord(option.value)
                if (recorder == null) {
                    sourceIndex += 1
                    if (sourceIndex >= sources.size) {
                        KinShieldCallAudioStore.emitStatus("error", "AUDIO_RECORD_INIT_FAILED")
                        break
                    }
                    continue
                }

                val (aecEffect, nsEffect) = disableAudioEffects(recorder.audioSessionId)

                var startedOk = false
                try {
                    recorder.startRecording()
                    startedOk = recorder.recordingState == AudioRecord.RECORDSTATE_RECORDING
                } catch (_: Exception) {
                    startedOk = false
                }

                if (!startedOk) {
                    try {
                        aecEffect?.release()
                    } catch (_: Exception) {
                    }
                    try {
                        nsEffect?.release()
                    } catch (_: Exception) {
                    }
                    try {
                        recorder.release()
                    } catch (_: Exception) {
                    }
                    sourceIndex += 1
                    if (sourceIndex >= sources.size) {
                        KinShieldCallAudioStore.emitStatus("error", "AUDIO_RECORD_START_FAILED")
                        break
                    }
                    continue
                }

                KinShieldCallAudioStore.activeAudioSource = option.name
                var zeroSinceMs = System.currentTimeMillis()
                var lastLevelEmitMs = 0L
                var sawNonZeroOnThisSource = false
                var rotateSource = false

                while (running.get() && !rotateSource) {
                    val readCount = try {
                        recorder.read(pcmShort, 0, pcmShort.size)
                    } catch (_: Exception) {
                        -1
                    }
                    if (readCount <= 0) {
                        if (readCount < 0) {
                            rotateSource = true
                        }
                        continue
                    }

                    var sumSq = 0.0
                    var peak = 0
                    val gain = if (KinShieldCallAudioStore.autoSpeakerphone) SPEAKERPHONE_GAIN else 1.0f
                    for (i in 0 until readCount) {
                        val rawSample = pcmShort[i].toInt()
                        val rawAbs = abs(rawSample)
                        if (rawAbs > peak) peak = rawAbs
                        sumSq += rawSample.toDouble() * rawSample.toDouble()

                        val boosted = if (gain > 1.0f) {
                            (rawSample * gain).toInt().coerceIn(-32768, 32767)
                        } else {
                            rawSample
                        }
                        pcmBytes[i * 2] = (boosted and 0xFF).toByte()
                        pcmBytes[i * 2 + 1] = ((boosted shr 8) and 0xFF).toByte()
                    }

                    val byteCount = readCount * 2
                    writeToSpeechPipe(pcmBytes, byteCount)

                    val now = System.currentTimeMillis()
                    val rms = sqrt(sumSq / readCount)
                    val rmsDb = if (rms > 1.0) {
                        (20.0 * log10(rms / 32768.0)).coerceIn(-96.0, 0.0)
                    } else {
                        -96.0
                    }

                    val osClientSilenced = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                        try {
                            recorder.activeRecordingConfiguration?.isClientSilenced == true
                        } catch (_: Exception) {
                            false
                        }
                    } else {
                        false
                    }

                    if (peak > 0 && !osClientSilenced) {
                        sawNonZeroOnThisSource = true
                        zeroSinceMs = now
                        if (KinShieldCallAudioStore.isSilencedByOs) {
                            KinShieldCallAudioStore.isSilencedByOs = false
                        }
                    } else {
                        val zeroDuration = now - zeroSinceMs
                        val shouldRotateNow = osClientSilenced ||
                            (!sawNonZeroOnThisSource && zeroDuration >= ZERO_FALLBACK_WINDOW_MS)
                        if (shouldRotateNow && !attemptedAllSources) {
                            if (sourceIndex + 1 < sources.size) {
                                sourceIndex += 1
                                rotateSource = true
                            } else {
                                attemptedAllSources = true
                                KinShieldCallAudioStore.isSilencedByOs = true
                                KinShieldCallAudioStore.emitStatus(
                                    "silenced",
                                    if (osClientSilenced) "OS_CLIENT_SILENCED" else "OS_ZERO_BUFFERS",
                                )
                            }
                        } else if (osClientSilenced || zeroDuration >= ZERO_FALLBACK_WINDOW_MS * 2) {
                            KinShieldCallAudioStore.isSilencedByOs = true
                        }
                    }

                    // Watchdog: if real voice energy is present but recognizer stalled, rotate pipe.
                    if (
                        Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU &&
                        sttPipeActive &&
                        rmsDb > -42.0 &&
                        lastSttActivityMs > 0L &&
                        now - lastSttActivityMs > STT_WATCHDOG_MS
                    ) {
                        lastSttActivityMs = now
                        schedulePipeSpeechRestart()
                    }

                    if (now - lastLevelEmitMs >= LEVEL_EMIT_INTERVAL_MS) {
                        lastLevelEmitMs = now
                        KinShieldCallAudioStore.emitAudioLevel(
                            rmsDb = rmsDb,
                            peak = peak,
                            audioSource = option.name,
                            audioMode = audioModeName(),
                            isSilencedByOs = KinShieldCallAudioStore.isSilencedByOs,
                            sttActive = sttPipeActive,
                        )
                    }
                }

                try {
                    recorder.stop()
                } catch (_: Exception) {
                }
                try {
                    aecEffect?.release()
                } catch (_: Exception) {
                }
                try {
                    nsEffect?.release()
                } catch (_: Exception) {
                }
                try {
                    recorder.release()
                } catch (_: Exception) {
                }
            }
        }, "KinShieldCallAudioThread").apply {
            isDaemon = true
            start()
        }
    }

    private fun writeToSpeechPipe(bytes: ByteArray, length: Int) {
        synchronized(pipeLock) {
            val out = pipeWriteStream ?: return
            try {
                out.write(bytes, 0, length)
            } catch (_: Exception) {
                // Pipe closed by recognizer segment end; close write end cleanly.
                closePipeLocked()
            }
        }
    }

    private fun closePipeSafely() {
        synchronized(pipeLock) {
            closePipeLocked()
        }
    }

    private fun closePipeLocked() {
        try {
            pipeWriteStream?.close()
        } catch (_: Exception) {
        }
        pipeWriteStream = null
        try {
            pipeWriteFd?.close()
        } catch (_: Exception) {
        }
        pipeWriteFd = null
        try {
            pipeReadFd?.close()
        } catch (_: Exception) {
        }
        pipeReadFd = null
    }

    private fun startPipeSpeechRecognizerIfSupported() {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU) {
            sttPipeActive = false
            KinShieldCallAudioStore.sttPipeActive = false
            return
        }
        mainHandler.post {
            if (!running.get()) return@post
            startPipeSpeechRecognizerOnMain()
        }
    }

    private fun schedulePipeSpeechRestart() {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU) return
        mainHandler.post {
            if (!running.get() || sttRestartScheduled) return@post
            sttRestartScheduled = true
            closePipeSafely()
            destroySpeechRecognizerDirect()
            mainHandler.postDelayed({
                sttRestartScheduled = false
                if (running.get()) {
                    startPipeSpeechRecognizerOnMain()
                }
            }, STT_RESTART_DELAY_MS)
        }
    }

    private fun startPipeSpeechRecognizerOnMain() {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU) return
        if (!running.get()) return
        if (!SpeechRecognizer.isRecognitionAvailable(this)) {
            sttPipeActive = false
            KinShieldCallAudioStore.sttPipeActive = false
            KinShieldCallAudioStore.emitStatus("error", "SPEECH_RECOGNIZER_UNAVAILABLE")
            return
        }

        destroySpeechRecognizerDirect()
        closePipeSafely()

        try {
            val pipe = ParcelFileDescriptor.createPipe()
            val readFd = pipe[0]
            val writeFd = pipe[1]
            synchronized(pipeLock) {
                pipeReadFd = readFd
                pipeWriteFd = writeFd
                pipeWriteStream = ParcelFileDescriptor.AutoCloseOutputStream(writeFd)
            }

            val recognizer = SpeechRecognizer.createSpeechRecognizer(this)
            speechRecognizer = recognizer
            lastSttActivityMs = System.currentTimeMillis()
            sttPipeActive = true
            KinShieldCallAudioStore.sttPipeActive = true

            recognizer.setRecognitionListener(object : RecognitionListener {
                override fun onReadyForSpeech(params: Bundle?) {
                    lastSttActivityMs = System.currentTimeMillis()
                }

                override fun onBeginningOfSpeech() {
                    lastSttActivityMs = System.currentTimeMillis()
                }

                override fun onRmsChanged(rmsdB: Float) {}
                override fun onBufferReceived(buffer: ByteArray?) {}

                override fun onEndOfSpeech() {
                    lastSttActivityMs = System.currentTimeMillis()
                }

                override fun onPartialResults(partialResults: Bundle?) {
                    lastSttActivityMs = System.currentTimeMillis()
                    val text = partialResults
                        ?.getStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION)
                        ?.firstOrNull()
                        ?.trim()
                    if (!text.isNullOrEmpty()) {
                        KinShieldCallAudioStore.emitTranscript(
                            transcript = text,
                            isFinal = false,
                            source = KinShieldCallAudioStore.activeAudioSource,
                        )
                    }
                }

                override fun onResults(results: Bundle?) {
                    lastSttActivityMs = System.currentTimeMillis()
                    val text = results
                        ?.getStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION)
                        ?.firstOrNull()
                        ?.trim()
                    if (!text.isNullOrEmpty()) {
                        KinShieldCallAudioStore.emitTranscript(
                            transcript = text,
                            isFinal = true,
                            source = KinShieldCallAudioStore.activeAudioSource,
                        )
                    }
                    if (running.get()) {
                        schedulePipeSpeechRestart()
                    }
                }

                override fun onError(error: Int) {
                    lastSttActivityMs = System.currentTimeMillis()
                    if (!running.get()) return
                    // Rotate cleanly on transient errors; keep AudioRecord alive.
                    schedulePipeSpeechRestart()
                }

                override fun onEvent(eventType: Int, params: Bundle?) {}
            })

            val intent = Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH).apply {
                putExtra(
                    RecognizerIntent.EXTRA_LANGUAGE_MODEL,
                    RecognizerIntent.LANGUAGE_MODEL_FREE_FORM,
                )
                putExtra(RecognizerIntent.EXTRA_LANGUAGE, "vi-VN")
                putExtra(RecognizerIntent.EXTRA_LANGUAGE_PREFERENCE, "vi-VN")
                putExtra(RecognizerIntent.EXTRA_PARTIAL_RESULTS, true)
                putExtra(RecognizerIntent.EXTRA_MAX_RESULTS, 1)
                putExtra(RecognizerIntent.EXTRA_AUDIO_SOURCE, readFd)
                putExtra(RecognizerIntent.EXTRA_AUDIO_SOURCE_ENCODING, AUDIO_FORMAT)
                putExtra(RecognizerIntent.EXTRA_AUDIO_SOURCE_CHANNEL_COUNT, 1)
                putExtra(RecognizerIntent.EXTRA_AUDIO_SOURCE_SAMPLING_RATE, SAMPLE_RATE)
            }

            recognizer.startListening(intent)
        } catch (err: Exception) {
            sttPipeActive = false
            KinShieldCallAudioStore.sttPipeActive = false
            closePipeSafely()
            KinShieldCallAudioStore.emitStatus("error", "PIPE_STT_START_FAILED: ${err.message}")
        }
    }

    private fun destroySpeechRecognizerOnMain() {
        mainHandler.post {
            destroySpeechRecognizerDirect()
        }
    }

    private fun destroySpeechRecognizerDirect() {
        try {
            speechRecognizer?.cancel()
            speechRecognizer?.destroy()
        } catch (_: Exception) {
        }
        speechRecognizer = null
    }
}
