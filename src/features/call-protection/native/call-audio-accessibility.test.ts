import { describe, expect, it, vi } from 'vitest';
import {
    canUseAccessibilityPipeCapture,
    createAccessibilityCallAudioRecognizer,
    type CallAudioNativeStatus,
} from '@/features/call-protection/native/call-audio-accessibility';

vi.mock('react-native', () => ({
    NativeEventEmitter: vi.fn(),
    NativeModules: {},
    Platform: { OS: 'android' },
}));

function makeStatus(
    overrides: Partial<CallAudioNativeStatus> = {},
): CallAudioNativeStatus {
    return {
        supported: true,
        androidApiLevel: 34,
        supportsAudioSourcePipe: true,
        accessibilityEnabled: true,
        recordAudioGranted: true,
        captureActive: false,
        autoSpeakerphone: true,
        activeAudioSource: 'VOICE_RECOGNITION',
        audioMode: 'MODE_IN_CALL',
        isSilencedByOs: false,
        sttPipeActive: true,
        lastRmsDb: -22,
        activeCallPackage: 'com.samsung.android.incallui',
        ...overrides,
    };
}

describe('call-audio-accessibility', () => {
    it('enables pipe capture only when supported, accessibility enabled, and API 33+ pipe available', () => {
        expect(canUseAccessibilityPipeCapture(makeStatus())).toBe(true);
        expect(
            canUseAccessibilityPipeCapture(
                makeStatus({ accessibilityEnabled: false }),
            ),
        ).toBe(false);
        expect(
            canUseAccessibilityPipeCapture(
                makeStatus({ supportsAudioSourcePipe: false }),
            ),
        ).toBe(false);
        expect(
            canUseAccessibilityPipeCapture(makeStatus({ supported: false })),
        ).toBe(false);
    });

    it('streams native transcripts, audio levels, and stops cleanly', async () => {
        const listeners = new Map<string, (payload: unknown) => void>();
        const mod = {
            getStatus: vi.fn(async () => makeStatus()),
            openAccessibilitySettings: vi.fn(async () => true),
            openAppDetailsSettings: vi.fn(async () => true),
            startCallCapture: vi.fn(async () => true),
            stopCallCapture: vi.fn(async () => true),
            setSpeakerphone: vi.fn(async () => true),
            addListener: vi.fn(),
            removeListeners: vi.fn(),
        };
        const emitter = {
            addListener: vi.fn(
                (eventName: string, cb: (payload: unknown) => void) => {
                    listeners.set(eventName, cb);
                    return {
                        remove: () => {
                            listeners.delete(eventName);
                        },
                    } as never;
                },
            ),
        };

        const recognizer = createAccessibilityCallAudioRecognizer(mod, emitter);
        const onResult = vi.fn();
        const onStatus = vi.fn();
        const onAudioLevel = vi.fn();

        const started = await recognizer.start(onResult, onStatus, {
            autoSpeakerphone: true,
            onAudioLevel,
        });

        expect(started).toBe('started');
        expect(mod.startCallCapture).toHaveBeenCalledWith({
            autoSpeakerphone: true,
        });

        listeners.get('KinShieldCallTranscript')?.({
            transcript: 'Chuyển tiền ngay vào tài khoản tạm giữ',
            isFinal: true,
            source: 'VOICE_RECOGNITION',
        });
        expect(onResult).toHaveBeenCalledWith({
            transcript: 'Chuyển tiền ngay vào tài khoản tạm giữ',
            isFinal: true,
        });

        listeners.get('KinShieldCallAudioLevel')?.({
            rmsDb: -19.5,
            peak: 8200,
            audioSource: 'VOICE_RECOGNITION',
            audioMode: 'MODE_IN_CALL',
            isSilencedByOs: false,
            sttActive: true,
            activeCallPackage: 'com.zing.zalo',
        });
        expect(onAudioLevel).toHaveBeenCalledTimes(1);

        recognizer.stop();
        expect(mod.stopCallCapture).toHaveBeenCalledTimes(1);
        expect(listeners.size).toBe(0);
    });

    it('returns permission-denied when RECORD_AUDIO is missing', async () => {
        const mod = {
            getStatus: vi.fn(async () =>
                makeStatus({ recordAudioGranted: false }),
            ),
            openAccessibilitySettings: vi.fn(async () => true),
            openAppDetailsSettings: vi.fn(async () => true),
            startCallCapture: vi.fn(async () => true),
            stopCallCapture: vi.fn(async () => true),
            setSpeakerphone: vi.fn(async () => true),
            addListener: vi.fn(),
            removeListeners: vi.fn(),
        };

        const recognizer = createAccessibilityCallAudioRecognizer(mod, null);
        const started = await recognizer.start(vi.fn(), vi.fn());
        expect(started).toBe('permission-denied');
        expect(mod.startCallCapture).not.toHaveBeenCalled();
    });
});
