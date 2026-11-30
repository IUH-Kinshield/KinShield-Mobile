import {
    NativeEventEmitter,
    NativeModules,
    Platform,
    type EmitterSubscription,
} from 'react-native';
import type {
    CallSpeechResult,
    CallSpeechStartResult,
    CallSpeechStatus,
} from '@/features/call-protection/native/call-speech-recognizer';

export type CallAudioNativeStatus = {
    supported: boolean;
    androidApiLevel: number;
    supportsAudioSourcePipe: boolean;
    accessibilityEnabled: boolean;
    recordAudioGranted: boolean;
    captureActive: boolean;
    autoSpeakerphone: boolean;
    activeAudioSource: string;
    audioMode: string;
    isSilencedByOs: boolean;
    sttPipeActive: boolean;
    lastRmsDb: number;
    activeCallPackage: string;
};

export type CallAudioLevelEvent = {
    rmsDb: number;
    peak: number;
    audioSource: string;
    audioMode: string;
    isSilencedByOs: boolean;
    sttActive: boolean;
    activeCallPackage: string;
};

export type CallAudioStatusEvent = {
    status: 'started' | 'stopped' | 'error' | 'silenced' | 'accessibility-connected' | 'accessibility-disconnected';
    detail?: string;
};

type CallAudioTranscriptPayload = {
    transcript?: string;
    isFinal?: boolean;
    source?: string;
};

type NativeCallAudioModule = {
    getStatus: () => Promise<CallAudioNativeStatus>;
    openAccessibilitySettings: () => Promise<boolean>;
    openAppDetailsSettings: () => Promise<boolean>;
    startCallCapture: (options?: {
        autoSpeakerphone?: boolean;
        preferredSource?: string;
    }) => Promise<boolean>;
    stopCallCapture: () => Promise<boolean>;
    setSpeakerphone: (enabled: boolean) => Promise<boolean>;
    addListener: (eventName: string) => void;
    removeListeners: (count: number) => void;
};

const EVENT_TRANSCRIPT = 'KinShieldCallTranscript';
const EVENT_AUDIO_LEVEL = 'KinShieldCallAudioLevel';
const EVENT_STATUS = 'KinShieldCallAudioStatus';

const UNSUPPORTED_STATUS: CallAudioNativeStatus = {
    supported: false,
    androidApiLevel: 0,
    supportsAudioSourcePipe: false,
    accessibilityEnabled: false,
    recordAudioGranted: false,
    captureActive: false,
    autoSpeakerphone: true,
    activeAudioSource: 'NONE',
    audioMode: 'UNKNOWN',
    isSilencedByOs: false,
    sttPipeActive: false,
    lastRmsDb: -96,
    activeCallPackage: '',
};

function getNativeModule(): NativeCallAudioModule | null {
    if (Platform.OS !== 'android') return null;
    const mod = (
        NativeModules as Record<string, NativeCallAudioModule | undefined>
    ).KinShieldCallAudio;
    return mod ?? null;
}

export function isAccessibilityCallAudioSupported(): boolean {
    return getNativeModule() !== null;
}

export function canUseAccessibilityPipeCapture(
    status: CallAudioNativeStatus,
): boolean {
    return (
        status.supported &&
        status.accessibilityEnabled &&
        status.supportsAudioSourcePipe
    );
}

export async function getCallAudioAccessibilityStatus(): Promise<CallAudioNativeStatus> {
    const mod = getNativeModule();
    if (!mod) return { ...UNSUPPORTED_STATUS };
    try {
        return await mod.getStatus();
    } catch {
        return { ...UNSUPPORTED_STATUS };
    }
}

export async function openCallAccessibilitySettings(): Promise<boolean> {
    const mod = getNativeModule();
    if (!mod) return false;
    try {
        return await mod.openAccessibilitySettings();
    } catch {
        return false;
    }
}

export async function openCallAppDetailsSettings(): Promise<boolean> {
    const mod = getNativeModule();
    if (!mod) return false;
    try {
        return await mod.openAppDetailsSettings();
    } catch {
        return false;
    }
}

export async function setCallSpeakerphone(enabled: boolean): Promise<boolean> {
    const mod = getNativeModule();
    if (!mod) return false;
    try {
        return await mod.setSpeakerphone(enabled);
    } catch {
        return false;
    }
}

export function createAccessibilityCallAudioRecognizer(
    overrideModule?: NativeCallAudioModule | null,
    overrideEmitter?: Pick<NativeEventEmitter, 'addListener'> | null,
) {
    let active = false;
    let subscriptions: EmitterSubscription[] = [];

    function resolveModule(): NativeCallAudioModule | null {
        return overrideModule !== undefined ? overrideModule : getNativeModule();
    }

    function resolveEmitter(
        mod: NativeCallAudioModule,
    ): Pick<NativeEventEmitter, 'addListener'> {
        if (overrideEmitter) return overrideEmitter;
        return new NativeEventEmitter(mod);
    }

    function clearSubscriptions() {
        subscriptions.forEach((sub) => sub.remove());
        subscriptions = [];
    }

    return {
        async start(
            onResult: (result: CallSpeechResult) => void,
            onStatus: (status: CallSpeechStatus) => void,
            options?: {
                autoSpeakerphone?: boolean;
                onAudioLevel?: (level: CallAudioLevelEvent) => void;
                onNativeStatus?: (event: CallAudioStatusEvent) => void;
            },
        ): Promise<CallSpeechStartResult> {
            const mod = resolveModule();
            if (!mod) return 'unavailable';
            if (active) return 'started';

            const status = await mod.getStatus();
            if (!status.recordAudioGranted) return 'permission-denied';
            if (!canUseAccessibilityPipeCapture(status)) return 'unavailable';

            const emitter = resolveEmitter(mod);
            subscriptions = [
                emitter.addListener(
                    EVENT_TRANSCRIPT,
                    (rawPayload: unknown) => {
                        const payload = rawPayload as CallAudioTranscriptPayload;
                        const transcript = payload?.transcript?.trim();
                        if (!transcript) return;
                        onResult({
                            transcript,
                            isFinal: Boolean(payload.isFinal),
                        });
                    },
                ),
                emitter.addListener(
                    EVENT_AUDIO_LEVEL,
                    (rawPayload: unknown) => {
                        options?.onAudioLevel?.(
                            rawPayload as CallAudioLevelEvent,
                        );
                    },
                ),
                emitter.addListener(
                    EVENT_STATUS,
                    (rawPayload: unknown) => {
                        const payload = rawPayload as CallAudioStatusEvent;
                        options?.onNativeStatus?.(payload);
                        if (payload?.status === 'error') {
                            active = false;
                            clearSubscriptions();
                            onStatus('error');
                        }
                    },
                ),
            ];

            try {
                await mod.startCallCapture({
                    autoSpeakerphone: options?.autoSpeakerphone ?? true,
                });
                active = true;
                return 'started';
            } catch (error) {
                active = false;
                clearSubscriptions();
                throw error;
            }
        },

        stop() {
            const mod = resolveModule();
            const wasActive = active;
            active = false;
            clearSubscriptions();
            if (wasActive && mod) {
                void mod.stopCallCapture().catch(() => undefined);
            }
        },
    };
}

export const accessibilityCallAudioRecognizer =
    createAccessibilityCallAudioRecognizer();
