package click.kinshield.mobile.callaudio

import android.Manifest
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.media.AudioDeviceInfo
import android.media.AudioManager
import android.net.Uri
import android.os.Build
import android.provider.Settings
import android.speech.SpeechRecognizer
import androidx.core.content.ContextCompat
import com.facebook.react.bridge.Arguments
import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.ReactContextBaseJavaModule
import com.facebook.react.bridge.ReactMethod
import com.facebook.react.bridge.ReadableMap

class KinShieldCallAudioModule(
    private val reactContext: ReactApplicationContext,
) : ReactContextBaseJavaModule(reactContext) {

    init {
        KinShieldCallAudioStore.attachReactContext(reactContext)
    }

    override fun getName(): String = "KinShieldCallAudio"

    @ReactMethod
    fun getStatus(promise: Promise) {
        val map = Arguments.createMap().apply {
            putBoolean("supported", true)
            putInt("androidApiLevel", Build.VERSION.SDK_INT)
            putBoolean(
                "supportsAudioSourcePipe",
                Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU &&
                    SpeechRecognizer.isRecognitionAvailable(reactContext),
            )
            putBoolean("accessibilityEnabled", isAccessibilityServiceEnabled())
            putBoolean("recordAudioGranted", hasRecordAudioPermission())
            putBoolean("captureActive", KinShieldCallAudioStore.isCaptureActive)
            putBoolean("autoSpeakerphone", KinShieldCallAudioStore.autoSpeakerphone)
            putString("activeAudioSource", KinShieldCallAudioStore.activeAudioSource)
            putString("audioMode", currentAudioModeName())
            putBoolean("isSilencedByOs", KinShieldCallAudioStore.isSilencedByOs)
            putBoolean("sttPipeActive", KinShieldCallAudioStore.sttPipeActive)
            putDouble("lastRmsDb", KinShieldCallAudioStore.lastRmsDb)
            putString("activeCallPackage", KinShieldCallAudioStore.activeCallPackage ?: "")
        }
        promise.resolve(map)
    }

    @ReactMethod
    fun openAccessibilitySettings(promise: Promise) {
        try {
            val intent = Intent(Settings.ACTION_ACCESSIBILITY_SETTINGS).apply {
                addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
            }
            reactContext.startActivity(intent)
            promise.resolve(true)
        } catch (err: Exception) {
            promise.reject("OPEN_ACCESSIBILITY_SETTINGS_FAILED", err)
        }
    }

    @ReactMethod
    fun openAppDetailsSettings(promise: Promise) {
        try {
            val intent = Intent(
                Settings.ACTION_APPLICATION_DETAILS_SETTINGS,
                Uri.parse("package:${reactContext.packageName}"),
            ).apply {
                addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
            }
            reactContext.startActivity(intent)
            promise.resolve(true)
        } catch (err: Exception) {
            promise.reject("OPEN_APP_DETAILS_FAILED", err)
        }
    }

    @ReactMethod
    fun startCallCapture(options: ReadableMap?, promise: Promise) {
        if (!hasRecordAudioPermission()) {
            promise.reject("RECORD_AUDIO_DENIED", "Chưa có quyền micro (RECORD_AUDIO).")
            return
        }
        val autoSpeaker = if (options != null && options.hasKey("autoSpeakerphone")) {
            options.getBoolean("autoSpeakerphone")
        } else {
            true
        }
        val preferredSource = if (options != null && options.hasKey("preferredSource")) {
            options.getString("preferredSource")
        } else {
            null
        }

        try {
            val intent = Intent(reactContext, KinShieldCallCaptureService::class.java).apply {
                putExtra(KinShieldCallCaptureService.EXTRA_AUTO_SPEAKERPHONE, autoSpeaker)
                if (!preferredSource.isNullOrBlank()) {
                    putExtra(KinShieldCallCaptureService.EXTRA_PREFERRED_SOURCE, preferredSource)
                }
            }
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                reactContext.startForegroundService(intent)
            } else {
                reactContext.startService(intent)
            }
            promise.resolve(true)
        } catch (err: Exception) {
            promise.reject("START_CALL_CAPTURE_FAILED", err)
        }
    }

    @ReactMethod
    fun stopCallCapture(promise: Promise) {
        try {
            val intent = Intent(reactContext, KinShieldCallCaptureService::class.java)
            reactContext.stopService(intent)
            KinShieldCallAudioStore.isCaptureActive = false
            promise.resolve(true)
        } catch (err: Exception) {
            promise.reject("STOP_CALL_CAPTURE_FAILED", err)
        }
    }

    @ReactMethod
    fun setSpeakerphone(enabled: Boolean, promise: Promise) {
        try {
            val audioManager = reactContext.getSystemService(Context.AUDIO_SERVICE) as AudioManager
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
                if (enabled) {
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
            audioManager.isSpeakerphoneOn = enabled
            promise.resolve(true)
        } catch (err: Exception) {
            promise.reject("SET_SPEAKERPHONE_FAILED", err)
        }
    }

    @ReactMethod
    fun addListener(eventName: String) {
        // Required for React Native NativeEventEmitter compatibility.
    }

    @ReactMethod
    fun removeListeners(count: Double) {
        // Required for React Native NativeEventEmitter compatibility.
    }

    private fun isAccessibilityServiceEnabled(): Boolean {
        if (KinShieldCallAudioStore.isAccessibilityActive) return true
        val enabledServices = Settings.Secure.getString(
            reactContext.contentResolver,
            Settings.Secure.ENABLED_ACCESSIBILITY_SERVICES,
        ) ?: return false
        val expected = ComponentName(
            reactContext,
            KinShieldCallAccessibilityService::class.java,
        ).flattenToString()
        val shortName = "${reactContext.packageName}/.callaudio.KinShieldCallAccessibilityService"
        return enabledServices.split(':').any { entry ->
            entry.equals(expected, ignoreCase = true) ||
                entry.equals(shortName, ignoreCase = true)
        }
    }

    private fun hasRecordAudioPermission(): Boolean {
        return ContextCompat.checkSelfPermission(
            reactContext,
            Manifest.permission.RECORD_AUDIO,
        ) == PackageManager.PERMISSION_GRANTED
    }

    private fun currentAudioModeName(): String {
        return try {
            val audioManager = reactContext.getSystemService(Context.AUDIO_SERVICE) as AudioManager
            when (audioManager.mode) {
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
}
