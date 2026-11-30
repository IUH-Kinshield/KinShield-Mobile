package click.kinshield.mobile.callaudio

import com.facebook.react.bridge.Arguments
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.modules.core.DeviceEventManagerModule
import java.lang.ref.WeakReference

object KinShieldCallAudioStore {
    const val EVENT_TRANSCRIPT = "KinShieldCallTranscript"
    const val EVENT_AUDIO_LEVEL = "KinShieldCallAudioLevel"
    const val EVENT_STATUS = "KinShieldCallAudioStatus"

    @Volatile
    var isAccessibilityActive: Boolean = false

    @Volatile
    var isCaptureActive: Boolean = false

    @Volatile
    var autoSpeakerphone: Boolean = true

    @Volatile
    var activeAudioSource: String = "NONE"

    @Volatile
    var activeCallPackage: String? = null

    @Volatile
    var lastRmsDb: Double = -96.0

    @Volatile
    var isSilencedByOs: Boolean = false

    @Volatile
    var sttPipeActive: Boolean = false

    @Volatile
    private var reactContextRef: WeakReference<ReactApplicationContext>? = null

    fun attachReactContext(context: ReactApplicationContext) {
        reactContextRef = WeakReference(context)
    }

    fun emitTranscript(transcript: String, isFinal: Boolean, source: String) {
        val ctx = reactContextRef?.get() ?: return
        if (!ctx.hasActiveReactInstance()) return
        try {
            val map = Arguments.createMap().apply {
                putString("transcript", transcript)
                putBoolean("isFinal", isFinal)
                putString("source", source)
            }
            ctx.getJSModule(DeviceEventManagerModule.RCTDeviceEventEmitter::class.java)
                .emit(EVENT_TRANSCRIPT, map)
        } catch (_: Exception) {
            // Ignore transient JS bridge detachment.
        }
    }

    fun emitAudioLevel(
        rmsDb: Double,
        peak: Int,
        audioSource: String,
        audioMode: String,
        isSilencedByOs: Boolean,
        sttActive: Boolean,
    ) {
        this.lastRmsDb = rmsDb
        this.activeAudioSource = audioSource
        this.isSilencedByOs = isSilencedByOs
        this.sttPipeActive = sttActive

        val ctx = reactContextRef?.get() ?: return
        if (!ctx.hasActiveReactInstance()) return
        try {
            val map = Arguments.createMap().apply {
                putDouble("rmsDb", rmsDb)
                putInt("peak", peak)
                putString("audioSource", audioSource)
                putString("audioMode", audioMode)
                putBoolean("isSilencedByOs", isSilencedByOs)
                putBoolean("sttActive", sttActive)
                putString("activeCallPackage", activeCallPackage ?: "")
            }
            ctx.getJSModule(DeviceEventManagerModule.RCTDeviceEventEmitter::class.java)
                .emit(EVENT_AUDIO_LEVEL, map)
        } catch (_: Exception) {
            // Ignore transient JS bridge detachment.
        }
    }

    fun emitStatus(status: String, detail: String? = null) {
        val ctx = reactContextRef?.get() ?: return
        if (!ctx.hasActiveReactInstance()) return
        try {
            val map = Arguments.createMap().apply {
                putString("status", status)
                if (detail != null) {
                    putString("detail", detail)
                }
            }
            ctx.getJSModule(DeviceEventManagerModule.RCTDeviceEventEmitter::class.java)
                .emit(EVENT_STATUS, map)
        } catch (_: Exception) {
            // Ignore transient JS bridge detachment.
        }
    }
}
