package click.kinshield.mobile.callaudio

import android.accessibilityservice.AccessibilityService
import android.content.Intent
import android.view.accessibility.AccessibilityEvent

class KinShieldCallAccessibilityService : AccessibilityService() {

    companion object {
        private val CALL_PACKAGES = setOf(
            "com.samsung.android.incallui",
            "com.samsung.android.dialer",
            "com.google.android.dialer",
            "com.android.incallui",
            "com.android.dialer",
            "com.android.server.telecom",
            "com.zing.zalo",
            "com.whatsapp",
            "com.facebook.orca",
            "org.telegram.messenger",
            "com.viber.voip",
        )
    }

    override fun onServiceConnected() {
        super.onServiceConnected()
        KinShieldCallAudioStore.isAccessibilityActive = true
        KinShieldCallAudioStore.emitStatus("accessibility-connected")
    }

    override fun onAccessibilityEvent(event: AccessibilityEvent?) {
        if (event == null) return
        if (event.eventType != AccessibilityEvent.TYPE_WINDOW_STATE_CHANGED) return
        val pkg = event.packageName?.toString()?.trim() ?: return
        if (pkg in CALL_PACKAGES) {
            KinShieldCallAudioStore.activeCallPackage = pkg
        } else if (pkg == packageName) {
            KinShieldCallAudioStore.activeCallPackage = null
        }
    }

    override fun onInterrupt() {
        // Required override; no audio/gesture work needed here.
    }

    override fun onUnbind(intent: Intent?): Boolean {
        KinShieldCallAudioStore.isAccessibilityActive = false
        KinShieldCallAudioStore.activeCallPackage = null
        KinShieldCallAudioStore.emitStatus("accessibility-disconnected")
        return super.onUnbind(intent)
    }

    override fun onDestroy() {
        KinShieldCallAudioStore.isAccessibilityActive = false
        KinShieldCallAudioStore.activeCallPackage = null
        super.onDestroy()
    }
}
