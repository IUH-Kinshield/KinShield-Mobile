import type {
    ExpoSpeechRecognitionErrorEvent,
    ExpoSpeechRecognitionOptions,
    ExpoSpeechRecognitionResultEvent,
} from 'expo-speech-recognition';

type ExpoNativeSpeechModule =
    typeof import('expo-speech-recognition').ExpoSpeechRecognitionModule;
type RecognitionOptions = Pick<
    ExpoSpeechRecognitionOptions,
    'continuous' | 'interimResults' | 'lang' | 'requiresOnDeviceRecognition'
>;

type SpeechSubscription = { remove: () => void };

type SpeechNativeModule = {
    addEndListener?: (listener: () => void) => SpeechSubscription;
    addErrorListener: (
        listener: (event: ExpoSpeechRecognitionErrorEvent) => void,
    ) => SpeechSubscription;
    addResultListener: (
        listener: (event: ExpoSpeechRecognitionResultEvent) => void,
    ) => SpeechSubscription;
    getSupportedLocales: () => Promise<{
        installedLocales: string[];
        locales: string[];
    }>;
    isRecognitionAvailable: () => boolean;
    requestPermissionsAsync: () => Promise<{ granted: boolean }>;
    start: (options: RecognitionOptions) => void;
    stop: () => void;
    supportsOnDeviceRecognition: () => boolean;
};

export type CallSpeechResult = {
    isFinal: boolean;
    transcript: string;
};

export type CallSpeechStatus = 'error' | 'interrupted' | 'unavailable';
export type CallSpeechStartResult =
    | 'permission-denied'
    | 'started'
    | 'unavailable';

const RESTART_DELAY_MS = 250;

function isVietnameseLocale(locale: string): boolean {
    return locale.trim().toLowerCase().replace('_', '-') === 'vi-vn';
}

function createNativeSpeechModule(
    nativeModule: ExpoNativeSpeechModule,
): SpeechNativeModule {
    return {
        addEndListener: (listener) =>
            nativeModule.addListener('end', listener),
        addErrorListener: (listener) =>
            nativeModule.addListener('error', listener),
        addResultListener: (listener) =>
            nativeModule.addListener('result', listener),
        getSupportedLocales: () =>
            nativeModule.getSupportedLocales({}),
        isRecognitionAvailable: () =>
            nativeModule.isRecognitionAvailable(),
        requestPermissionsAsync: () =>
            nativeModule.requestPermissionsAsync(),
        start: (options) => nativeModule.start(options),
        stop: () => nativeModule.stop(),
        supportsOnDeviceRecognition: () =>
            nativeModule.supportsOnDeviceRecognition(),
    };
}

export function createCallSpeechRecognizer(
    initialModule?: SpeechNativeModule,
) {
    let module = initialModule;
    let permissionGranted = false;
    let active = false;
    let subscriptions: SpeechSubscription[] = [];
    let restartTimer: ReturnType<typeof setTimeout> | null = null;
    let activeOptions: RecognitionOptions | null = null;

    async function resolveModule(): Promise<SpeechNativeModule> {
        if (module) return module;
        const nativeModule = await import('expo-speech-recognition');
        module = createNativeSpeechModule(
            nativeModule.ExpoSpeechRecognitionModule,
        );
        return module;
    }

    function clearRestartTimer() {
        if (restartTimer) {
            clearTimeout(restartTimer);
            restartTimer = null;
        }
    }

    function removeListeners() {
        subscriptions.forEach((subscription) => subscription.remove());
        subscriptions = [];
    }

    return {
        async requestPermissions(): Promise<boolean> {
            const permissions = await (
                await resolveModule()
            ).requestPermissionsAsync();
            permissionGranted = permissions.granted;
            return permissionGranted;
        },

        async start(
            onResult: (result: CallSpeechResult) => void,
            onStatus: (status: CallSpeechStatus) => void,
        ): Promise<CallSpeechStartResult> {
            if (!permissionGranted) return 'permission-denied';
            if (active) return 'started';
            const nativeModule = await resolveModule();
            if (!nativeModule.isRecognitionAvailable()) return 'unavailable';

            let locales: { installedLocales: string[]; locales: string[] } = {
                locales: [],
                installedLocales: [],
            };
            try {
                locales = await nativeModule.getSupportedLocales();
            } catch {
                // Samsung Bixby / older Android devices may reject getSupportedLocales();
                // fall back to online vi-VN recognition instead of blocking start.
            }

            if (
                locales.locales.length > 0 &&
                !locales.locales.some(isVietnameseLocale)
            ) {
                return 'unavailable';
            }

            const requireOnDevice =
                nativeModule.supportsOnDeviceRecognition() &&
                locales.installedLocales.some(isVietnameseLocale);

            const startOptions: RecognitionOptions = {
                lang: 'vi-VN',
                interimResults: true,
                continuous: true,
                requiresOnDeviceRecognition: requireOnDevice,
            };
            activeOptions = startOptions;

            const scheduleRestart = () => {
                if (!active || !activeOptions || restartTimer) return;
                restartTimer = setTimeout(() => {
                    restartTimer = null;
                    if (!active || !activeOptions) return;
                    try {
                        nativeModule.start(activeOptions);
                    } catch {
                        active = false;
                        activeOptions = null;
                        removeListeners();
                        onStatus('error');
                    }
                }, RESTART_DELAY_MS);
            };

            subscriptions = [
                nativeModule.addResultListener(
                    (event: ExpoSpeechRecognitionResultEvent) => {
                        const transcript = event.results[0]?.transcript;
                        if (!transcript) return;
                        onResult({ transcript, isFinal: event.isFinal });
                    },
                ),
                nativeModule.addErrorListener(
                    (event: ExpoSpeechRecognitionErrorEvent) => {
                        if (
                            event.error === 'no-speech' ||
                            event.error === 'speech-timeout'
                        ) {
                            scheduleRestart();
                            return;
                        }
                        clearRestartTimer();
                        active = false;
                        activeOptions = null;
                        removeListeners();
                        onStatus(
                            event.error === 'interrupted'
                                ? 'interrupted'
                                : event.error === 'language-not-supported' ||
                                    event.error === 'service-not-allowed'
                                  ? 'unavailable'
                                  : 'error',
                        );
                    },
                ),
            ];

            if (nativeModule.addEndListener) {
                subscriptions.push(
                    nativeModule.addEndListener(() => {
                        if (active) {
                            scheduleRestart();
                        }
                    }),
                );
            }

            try {
                nativeModule.start(startOptions);
                active = true;
                return 'started';
            } catch (error) {
                clearRestartTimer();
                activeOptions = null;
                removeListeners();
                throw error;
            }
        },

        stop() {
            clearRestartTimer();
            const wasActive = active;
            active = false;
            activeOptions = null;
            if (wasActive) module?.stop();
            removeListeners();
        },
    };
}

export const callSpeechRecognizer = createCallSpeechRecognizer();
