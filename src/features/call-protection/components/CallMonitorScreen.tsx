import { useCallback, useEffect, useReducer, useRef, useState } from 'react';
import { ActivityIndicator, AppState, Platform, View } from 'react-native';
import { Redirect } from 'expo-router';
import { Button } from '@/components/ui/button';
import { Text } from '@/components/ui/text';
import { FamilyPage } from '@/features/family/components/FamilyPage';
import {
    useActiveFamily,
    useFamilyUser,
} from '@/features/family/hooks/family-context';
import { useMobileProfileExtras } from '@/features/profile/hooks/use-profile-extras';
import { useCallStateDetection } from '@/features/call-protection/hooks/use-call-state-detection';
import {
    accessibilityCallAudioRecognizer,
    canUseAccessibilityPipeCapture,
    getCallAudioAccessibilityStatus,
    openCallAccessibilitySettings,
    openCallAppDetailsSettings,
    type CallAudioLevelEvent,
    type CallAudioNativeStatus,
    type CallAudioSourcePreference,
} from '@/features/call-protection/native/call-audio-accessibility';
import { callSpeechRecognizer } from '@/features/call-protection/native/call-speech-recognizer';
import {
    describeCallState,
    isActiveCallState,
} from '@/features/call-protection/native/call-state-detector';
import { createCallMonitorSession } from '@/features/call-protection/services/call-monitor-session';
import { createCallWarningAudio } from '@/features/call-protection/services/call-warning-audio';
import type { CallAnalysisEvent } from '@/features/call-protection/types/call-protection';
import {
    createInitialCallMonitorState,
    isValidCallAudio,
    mapCallIntervention,
    shouldStartAutoCallMonitoring,
    reduceCallMonitorState,
} from '@/features/call-protection/utils/call-monitor-state';
import { canMonitorCall } from '@/features/call-protection/utils/call-protection-access';

const AUDIO_SOURCE_OPTIONS: {
    value: CallAudioSourcePreference;
    label: string;
}[] = [
    { value: 'UNPROCESSED', label: 'UNPROCESSED (Tắt lọc loa)' },
    { value: 'CAMCORDER', label: 'CAMCORDER (Mic phụ)' },
    { value: 'VOICE_RECOGNITION', label: 'VOICE_RECOGNITION' },
    { value: 'MIC', label: 'MIC' },
];

const INTERIM_FLUSH_MS = 3_000;
const MIN_INTERIM_FLUSH_CHARS = 24;
const ECHO_SUPPRESS_MS = 6_000;

function extractUnsentDelta(fullText: string, alreadySent: string): string {
    const trimmed = fullText.trim();
    if (!trimmed) return '';
    if (alreadySent && trimmed.startsWith(alreadySent)) {
        return trimmed.slice(alreadySent.length).trim();
    }
    return trimmed;
}

function isSelfWarningEcho(transcript: string, warningText: string | null): boolean {
    if (!warningText) return false;
    const normTranscript = transcript.toLowerCase();
    const normWarning = warningText.toLowerCase();
    return (
        normTranscript.includes('cô chú dừng lại') ||
        normTranscript.includes('giao dịch đã được tạm giữ') ||
        normWarning.includes(normTranscript.trim())
    );
}

type CaptureStatus =
    | 'idle'
    | 'requesting-permission'
    | 'permission-denied'
    | 'starting'
    | 'unavailable'
    | 'error';

const captureStatusMessage: Record<CaptureStatus, string> = {
    idle: 'Chưa bắt đầu thu giọng nói.',
    'requesting-permission': 'Đang chờ quyền truy cập micro và nhận dạng giọng nói.',
    'permission-denied': 'Bạn chưa cấp quyền nhận dạng giọng nói.',
    starting: 'Đang kết nối và khởi động phiên bảo vệ.',
    unavailable: 'Dịch vụ hoặc ngôn ngữ tiếng Việt không khả dụng trên thiết bị.',
    error: 'Không thể khởi động dịch vụ nhận dạng giọng nói.',
};

const phaseMessage = {
    idle: 'Sẵn sàng khi bạn chủ động bắt đầu.',
    consent: 'Vui lòng đọc thông tin trước khi tiếp tục.',
    permission: 'Cần quyền nhận dạng giọng nói trước khi bắt đầu.',
    connecting: 'Đang kết nối phiên bảo vệ.',
    'server-session': 'Đang mở phiên bảo vệ.',
    listening: 'Đang nghe. Bản xem trước chỉ lưu tạm trên thiết bị.',
    analyzing: 'Đang phân tích. Chưa có kết quả; không thể xem là an toàn.',
    degraded: 'Giám sát đã dừng do dịch vụ hoặc kết nối không khả dụng.',
    stopping: 'Đang dừng và xóa dữ liệu tạm.',
    stopped: 'Đã dừng và xóa bản xem trước.',
} as const;

function serviceErrorMessage(code: string): string {
    switch (code) {
        case 'UNAUTHORIZED':
        case 'FAMILY_FORBIDDEN':
        case 'FORBIDDEN':
            return 'Phiên đăng nhập hoặc quyền gia đình không còn hợp lệ.';
        case 'AI_UNAVAILABLE':
            return 'Dịch vụ phân tích hiện không khả dụng. Không có kết luận an toàn.';
        case 'RATE_LIMITED':
        case 'QUEUE_LIMIT':
            return 'Đã vượt giới hạn xử lý. Giám sát đã dừng để tránh bỏ sót nội dung.';
        case 'INTERRUPTED':
            return 'Nhận dạng giọng nói bị gián đoạn. Hãy thử lại khi cuộc gọi ổn định.';
        case 'UNAVAILABLE':
            return 'Dịch vụ hoặc ngôn ngữ tiếng Việt không khả dụng trên thiết bị.';
        case 'ERROR':
            return 'Nhận dạng giọng nói gặp lỗi. Hãy kiểm tra dịch vụ trên thiết bị.';
        default:
            return 'Kết nối bị gián đoạn. Hãy kiểm tra mạng và thử lại.';
    }
}

function alertConfirmationText(status: string) {
    switch (status) {
        case 'confirmed':
            return 'Máy chủ đã xác nhận lưu cảnh báo SOS.';
        case 'unconfirmed':
            return 'Chưa xác nhận lưu cảnh báo SOS. Hãy kiểm tra với người thân.';
        default:
            return 'Cảnh báo SOS chưa được yêu cầu.';
    }
}

export function CallMonitorScreen() {
    const userId = useFamilyUser();
    const family = useActiveFamily();
    const { extras } = useMobileProfileExtras(userId, '');
    const voiceAlertsEnabled = extras.preferences.voiceAlertsEnabled;
    const voiceAlertsEnabledRef = useRef(voiceAlertsEnabled);
    const [state, dispatch] = useReducer(
        reduceCallMonitorState,
        undefined,
        createInitialCallMonitorState,
    );
    const [captureStatus, setCaptureStatus] = useState<CaptureStatus>('idle');
    const [serviceError, setServiceError] = useState<string | null>(null);
    const [warningAudioStatus, setWarningAudioStatus] = useState<
        'idle' | 'playing' | 'unavailable'
    >('idle');
    const [stickyAlert, setStickyAlert] = useState<CallAnalysisEvent | null>(
        null,
    );
    const [chunksAnalyzed, setChunksAnalyzed] = useState(0);
    const [busy, setBusy] = useState(false);
    const [nativeAudioStatus, setNativeAudioStatus] =
        useState<CallAudioNativeStatus | null>(null);
    const [autoSpeakerphone, setAutoSpeakerphone] = useState(true);
    const [preferredAudioSource, setPreferredAudioSource] =
        useState<CallAudioSourcePreference>('UNPROCESSED');
    const [audioLevel, setAudioLevel] = useState<CallAudioLevelEvent | null>(
        null,
    );
    const [activeCaptureMode, setActiveCaptureMode] = useState<
        'accessibility-pipe' | 'speech-recognizer' | null
    >(null);
    const warningAudioRef = useRef(createCallWarningAudio());
    const sessionRef = useRef<ReturnType<typeof createCallMonitorSession> | null>(
        null,
    );
    const startingCaptureRef = useRef(false);
    const autoStartedForCallRef = useRef(false);
    const usingBackgroundCaptureRef = useRef(false);
    const autoSpeakerphoneRef = useRef(true);
    const preferredAudioSourceRef =
        useRef<CallAudioSourcePreference>('UNPROCESSED');
    const interimFlushTimerRef = useRef<ReturnType<typeof setTimeout> | null>(
        null,
    );
    const flushedPrefixRef = useRef('');
    const latestInterimRef = useRef('');
    const lastSpokenWarningRef = useRef<string | null>(null);
    const echoSuppressUntilRef = useRef(0);
    const mounted = useRef(true);
    const foreground = useRef(
        AppState.currentState === 'active' || AppState.currentState === null,
    );
    const handleCallDetected = useCallback(() => {
        dispatch({ type: 'call-detected' });
    }, []);
    const callDetection = useCallStateDetection(handleCallDetected);

    const clearInterimFlush = useCallback(() => {
        if (interimFlushTimerRef.current) {
            clearTimeout(interimFlushTimerRef.current);
            interimFlushTimerRef.current = null;
        }
        flushedPrefixRef.current = '';
        latestInterimRef.current = '';
    }, []);

    const refreshNativeAudioStatus = useCallback(async () => {
        if (Platform.OS !== 'android') return null;
        const nextStatus = await getCallAudioAccessibilityStatus();
        if (mounted.current) {
            setNativeAudioStatus(nextStatus);
        }
        return nextStatus;
    }, []);

    useEffect(() => {
        autoSpeakerphoneRef.current = autoSpeakerphone;
    }, [autoSpeakerphone]);

    useEffect(() => {
        preferredAudioSourceRef.current = preferredAudioSource;
    }, [preferredAudioSource]);

    useEffect(() => {
        void refreshNativeAudioStatus();
    }, [refreshNativeAudioStatus]);

    useEffect(() => {
        voiceAlertsEnabledRef.current = voiceAlertsEnabled;
        if (!voiceAlertsEnabled) {
            setWarningAudioStatus(warningAudioRef.current.stop());
        }
    }, [voiceAlertsEnabled]);

    useEffect(() => {
        mounted.current = true;
        const warningAudio = warningAudioRef.current;
        const appState = AppState.addEventListener('change', (nextState) => {
            foreground.current = nextState === 'active';
            if (nextState === 'active') {
                void refreshNativeAudioStatus();
                return;
            }
            if (nextState !== 'background') return;
            if (usingBackgroundCaptureRef.current) return;
            const activeSession = sessionRef.current;
            if (!activeSession) return;
            sessionRef.current = null;
            clearInterimFlush();
            setStickyAlert(null);
            setChunksAnalyzed(0);
            dispatch({ type: 'backgrounded' });
            setWarningAudioStatus(warningAudio.stop());
            void activeSession.stop();
        });

        return () => {
            mounted.current = false;
            appState.remove();
            clearInterimFlush();
            warningAudio.stop();
            const activeSession = sessionRef.current;
            sessionRef.current = null;
            usingBackgroundCaptureRef.current = false;
            void activeSession?.stop();
        };
    }, [clearInterimFlush, refreshNativeAudioStatus]);

    async function requestPermission() {
        setServiceError(null);
        setCaptureStatus('requesting-permission');
        dispatch({ type: 'consent-presented' });
        dispatch({ type: 'consent-accepted' });
        dispatch({ type: 'permission-requested' });
        try {
            const granted = await callSpeechRecognizer.requestPermissions();
            if (!mounted.current) return;
            setCaptureStatus(granted ? 'idle' : 'permission-denied');
            dispatch({
                type: granted ? 'permission-granted' : 'permission-denied',
            });
            void refreshNativeAudioStatus();
        } catch {
            if (!mounted.current) return;
            setCaptureStatus('error');
            dispatch({ type: 'permission-denied' });
        }
    }

    async function startCapture() {
        if (
            !state.consentAccepted ||
            !state.permissionGranted ||
            busy ||
            startingCaptureRef.current ||
            sessionRef.current
        ) return;
        startingCaptureRef.current = true;
        clearInterimFlush();
        setWarningAudioStatus(warningAudioRef.current.stop());
        setStickyAlert(null);
        setChunksAnalyzed(0);
        setAudioLevel(null);
        setBusy(true);
        setServiceError(null);
        setCaptureStatus('starting');
        dispatch({ type: 'start-requested' });

        const latestNative = await refreshNativeAudioStatus();
        const useAccessibilityPipe =
            latestNative !== null &&
            canUseAccessibilityPipeCapture(latestNative);
        usingBackgroundCaptureRef.current = useAccessibilityPipe;
        if (mounted.current) {
            setActiveCaptureMode(
                useAccessibilityPipe ? 'accessibility-pipe' : 'speech-recognizer',
            );
        }

        const session = createCallMonitorSession({
            familyId: family.id,
            allowBackgroundCapture: useAccessibilityPipe,
            stopRecognition: () => {
                usingBackgroundCaptureRef.current = false;
                if (useAccessibilityPipe) {
                    accessibilityCallAudioRecognizer.stop();
                } else {
                    callSpeechRecognizer.stop();
                }
            },
            onStatus: (status) => {
                if (!mounted.current) return;
                if (status === 'server-session')
                    dispatch({ type: 'connection-established' });
                if (status === 'listening') {
                    setCaptureStatus('idle');
                    dispatch({ type: 'session-started' });
                }
                if (status === 'degraded') {
                    sessionRef.current = null;
                    usingBackgroundCaptureRef.current = false;
                    setActiveCaptureMode(null);
                    setAudioLevel(null);
                    clearInterimFlush();
                    dispatch({ type: 'monitor-degraded' });
                    setWarningAudioStatus(warningAudioRef.current.stop());
                }
                if (status === 'stopped') {
                    sessionRef.current = null;
                    usingBackgroundCaptureRef.current = false;
                    setActiveCaptureMode(null);
                    setAudioLevel(null);
                    clearInterimFlush();
                    setStickyAlert(null);
                    setChunksAnalyzed(0);
                    dispatch({ type: 'cleanup-completed' });
                    setWarningAudioStatus(warningAudioRef.current.stop());
                }
            },
            onAnalysis: (analysis) => {
                if (!mounted.current) return;
                dispatch({ type: 'analysis-received', analysis });
                setChunksAnalyzed((prev) => prev + 1);
                setServiceError(null);

                if (analysis.riskScore >= 55) {
                    setStickyAlert((prev) =>
                        !prev || analysis.riskScore >= prev.riskScore
                            ? analysis
                            : prev,
                    );
                }

                if (
                    voiceAlertsEnabledRef.current &&
                    analysis.riskScore >= 75 &&
                    analysis.audioStatus === 'available' &&
                    isValidCallAudio(analysis.audio)
                ) {
                    lastSpokenWarningRef.current = analysis.voiceWarning;
                    echoSuppressUntilRef.current = Date.now() + ECHO_SUPPRESS_MS;
                    void warningAudioRef.current
                        .play(analysis.audioStatus, analysis.audio)
                        .then((playbackState) => {
                            if (mounted.current) {
                                setWarningAudioStatus(playbackState);
                            }
                        });
                }
            },
            onError: (code) => {
                if (mounted.current) setServiceError(serviceErrorMessage(code));
            },
        });
        sessionRef.current = session;

        let startFailure: CaptureStatus = 'error';
        try {
            await session.start(async (onFinalized, onInterrupted, onInterim) => {
                const handleTranscriptResult = ({
                    transcript,
                    isFinal,
                }: {
                    transcript: string;
                    isFinal: boolean;
                }) => {
                    if (!mounted.current) return;
                    if (
                        Date.now() < echoSuppressUntilRef.current &&
                        isSelfWarningEcho(
                            transcript,
                            lastSpokenWarningRef.current,
                        )
                    ) {
                        return;
                    }
                    if (isFinal) {
                        if (interimFlushTimerRef.current) {
                            clearTimeout(interimFlushTimerRef.current);
                            interimFlushTimerRef.current = null;
                        }
                        const delta = extractUnsentDelta(
                            transcript,
                            flushedPrefixRef.current,
                        );
                        flushedPrefixRef.current = '';
                        latestInterimRef.current = '';
                        if (delta) {
                            dispatch({ type: 'transcript-finalized' });
                            onFinalized(delta);
                        }
                    } else {
                        latestInterimRef.current = transcript;
                        dispatch({
                            type: 'interim-transcript',
                            text: transcript,
                        });
                        onInterim(transcript);

                        const delta = extractUnsentDelta(
                            transcript,
                            flushedPrefixRef.current,
                        );
                        if (
                            delta.length >= MIN_INTERIM_FLUSH_CHARS &&
                            !interimFlushTimerRef.current
                        ) {
                            interimFlushTimerRef.current = setTimeout(() => {
                                interimFlushTimerRef.current = null;
                                if (!mounted.current || !sessionRef.current)
                                    return;
                                const currentFull =
                                    latestInterimRef.current.trim();
                                const toSend = extractUnsentDelta(
                                    currentFull,
                                    flushedPrefixRef.current,
                                );
                                if (!toSend) return;
                                flushedPrefixRef.current = currentFull;
                                dispatch({ type: 'transcript-finalized' });
                                onFinalized(toSend);
                            }, INTERIM_FLUSH_MS);
                        }
                    }
                };

                const handleRecognitionStatus = (status: string) => {
                    if (mounted.current) {
                        setServiceError(
                            serviceErrorMessage(status.toUpperCase()),
                        );
                    }
                    onInterrupted();
                };

                const result = useAccessibilityPipe
                    ? await accessibilityCallAudioRecognizer.start(
                          handleTranscriptResult,
                          handleRecognitionStatus,
                          {
                              autoSpeakerphone: autoSpeakerphoneRef.current,
                              preferredSource: preferredAudioSourceRef.current,
                              onAudioLevel: (level) => {
                                  if (mounted.current) {
                                      setAudioLevel(level);
                                  }
                              },
                          },
                      )
                    : await callSpeechRecognizer.start(
                          handleTranscriptResult,
                          handleRecognitionStatus,
                      );
                if (result !== 'started') {
                    if (result === 'permission-denied') {
                        startFailure = 'permission-denied';
                        dispatch({ type: 'permission-lost' });
                    } else {
                        startFailure = 'unavailable';
                    }
                    throw new Error(result.toUpperCase());
                }
            });
            if (mounted.current) setCaptureStatus('idle');
        } catch {
            usingBackgroundCaptureRef.current = false;
            if (mounted.current) {
                setActiveCaptureMode(null);
                setAudioLevel(null);
                setCaptureStatus(startFailure);
                dispatch({ type: 'monitor-degraded' });
            }
        } finally {
            startingCaptureRef.current = false;
            if (mounted.current) setBusy(false);
        }
    }

    async function stopCapture() {
        clearInterimFlush();
        usingBackgroundCaptureRef.current = false;
        setActiveCaptureMode(null);
        setAudioLevel(null);
        setStickyAlert(null);
        setChunksAnalyzed(0);
        dispatch({ type: 'stop-requested' });
        setWarningAudioStatus(warningAudioRef.current.stop());
        const activeSession = sessionRef.current;
        sessionRef.current = null;
        await activeSession?.stop();
    }

    const startCaptureHandlerRef = useRef(startCapture);
    const stopCaptureHandlerRef = useRef(stopCapture);
    useEffect(() => {
        startCaptureHandlerRef.current = startCapture;
        stopCaptureHandlerRef.current = stopCapture;
    });

    useEffect(() => {
        if (callDetection.callState === 'disconnected') {
            autoStartedForCallRef.current = false;
            if (sessionRef.current || startingCaptureRef.current) {
                void stopCaptureHandlerRef.current();
            }
            return;
        }

        if (!shouldStartAutoCallMonitoring({
            callState: callDetection.callState,
            detectionEnabled: callDetection.status === 'enabled',
            consentAccepted: state.consentAccepted,
            permissionGranted: state.permissionGranted,
            alreadyStartedForCall: autoStartedForCallRef.current,
        })) {
            return;
        }

        autoStartedForCallRef.current = true;
        void startCaptureHandlerRef.current();
    }, [
        callDetection.callState,
        callDetection.status,
        state.consentAccepted,
        state.permissionGranted,
        state.phase,
    ]);

    const displayedAnalysis = state.analysis ?? stickyAlert;

    async function playWarningAudio() {
        if (!displayedAnalysis) return;
        const status = await warningAudioRef.current.play(
            displayedAnalysis.audioStatus,
            displayedAnalysis.audio,
        );
        if (mounted.current) setWarningAudioStatus(status);
    }

    const intervention = mapCallIntervention(displayedAnalysis);
    const isActive =
        state.phase === 'connecting' ||
        state.phase === 'server-session' ||
        state.phase === 'listening' ||
        state.phase === 'analyzing';
    const showIntervention =
        displayedAnalysis !== null ||
        state.phase === 'listening' ||
        state.phase === 'analyzing';

    const isNativeCallDetectionSupported =
        Platform.OS === 'android' || Platform.OS === 'ios';
    const callStateGuidance = describeCallState(callDetection.callState);
    const hasActiveCall = isActiveCallState(callDetection.callState);
    const hasVoiceWarningStage =
        intervention.kind === 'warning' || intervention.kind === 'high-risk';
    const canPlayWarningAudio =
        displayedAnalysis !== null &&
        displayedAnalysis.riskScore >= 75 &&
        displayedAnalysis.audioStatus === 'available' &&
        isValidCallAudio(displayedAnalysis.audio);
    const isAndroidAccessibilityReady =
        nativeAudioStatus !== null &&
        canUseAccessibilityPipeCapture(nativeAudioStatus);
    const showAndroidOneDeviceCard =
        Platform.OS === 'android' && nativeAudioStatus?.supported === true;

    if (!canMonitorCall(family.viewerRole)) {
        return <Redirect href="/family" />;
    }

    return (
        <FamilyPage>
            <View className="gap-2">
                <Text className="text-xs font-extrabold uppercase tracking-wider text-primary">
                    Lớp 2 · Can thiệp giọng nói Voice AI
                </Text>
                <Text accessibilityRole="header" className="text-3xl font-bold">
                    Bảo vệ cuộc gọi
                </Text>
                <Text className="text-base text-muted-foreground">
                    Bật loa ngoài khi nghe cuộc gọi. Hệ thống chỉ bắt đầu khi
                    bạn đã đồng ý, cấp quyền và bật nhận biết cuộc gọi. Khi
                    phát hiện cuộc gọi kết nối, KinShield tự bắt đầu nghe.
                </Text>
            </View>

            <View className="gap-2 rounded-2xl border border-border bg-card p-4">
                <Text className="font-semibold">Trạng thái quyền &amp; loa</Text>
                <Text className="text-sm text-muted-foreground">
                    • Micro &amp; nhận dạng giọng nói:{' '}
                    {state.permissionGranted ? 'Đã cấp quyền' : 'Chưa cấp quyền'}
                </Text>
                {isNativeCallDetectionSupported && (
                    <Text className="text-sm text-muted-foreground">
                        • Nhận biết cuộc gọi (tùy chọn):{' '}
                        {callDetection.status === 'enabled'
                            ? 'Đang bật'
                            : 'Chưa bật'}
                    </Text>
                )}
                <Text className="text-sm text-muted-foreground">
                    • Tự phát loa giọng nói cảnh báo (≥ 75đ):{' '}
                    {voiceAlertsEnabled ? 'Đang bật' : 'Đang tắt'}
                </Text>
                {showAndroidOneDeviceCard && (
                    <Text className="text-sm text-muted-foreground">
                        • Chế độ nghe 1 máy (Trợ năng + AudioRecord):{' '}
                        {isAndroidAccessibilityReady
                            ? 'Sẵn sàng (chạy nền khi đang gọi)'
                            : nativeAudioStatus?.accessibilityEnabled
                              ? 'Đã bật Trợ năng (cần Android 13+ để pipe STT)'
                              : 'Chưa bật quyền Trợ năng'}
                    </Text>
                )}
                <Text className="text-xs text-muted-foreground">
                    Lưu ý Android: hãy bật Loa ngoài khi nghe cuộc gọi. Nếu đã
                    bật Chế độ nghe 1 máy (Trợ năng) bên dưới, KinShield dùng
                    AudioRecord (VOICE_RECOGNITION) chạy nền ngay cả khi bạn
                    chuyển sang màn hình gọi điện / Zalo.
                </Text>
            </View>

            {showAndroidOneDeviceCard && (
                <View className="gap-3 rounded-2xl border border-border bg-card p-4">
                    <Text className="font-semibold">
                        Chế độ nghe 1 máy Android (Accessibility + AudioRecord)
                    </Text>
                    <Text className="text-sm text-muted-foreground">
                        Dùng dịch vụ Trợ năng và ForegroundService (microphone)
                        để thu âm từ loa ngoài bằng nguồn VOICE_RECOGNITION khi
                        cuộc gọi SIM hoặc Zalo đang diễn ra trên cùng 1 máy.
                    </Text>
                    <Text className="text-xs text-muted-foreground">
                        • Android API: {nativeAudioStatus?.androidApiLevel ?? 0}{' '}
                        · Pipe STT:{' '}
                        {nativeAudioStatus?.supportsAudioSourcePipe
                            ? 'Hỗ trợ'
                            : 'Cần Android 13+'}
                    </Text>
                    <View className="flex-row flex-wrap gap-2">
                        <Button
                            variant={
                                nativeAudioStatus?.accessibilityEnabled
                                    ? 'outline'
                                    : 'default'
                            }
                            className="h-auto min-h-11"
                            onPress={() => void openCallAccessibilitySettings()}
                        >
                            <Text>
                                {nativeAudioStatus?.accessibilityEnabled
                                    ? 'Đã bật Trợ năng · Cài đặt'
                                    : 'Bật Trợ năng (Accessibility)'}
                            </Text>
                        </Button>
                        <Button
                            variant="outline"
                            className="h-auto min-h-11"
                            onPress={() =>
                                setAutoSpeakerphone((prev) => !prev)
                            }
                        >
                            <Text>
                                Tự bật loa ngoài:{' '}
                                {autoSpeakerphone ? 'Bật' : 'Tắt'}
                            </Text>
                        </Button>
                    </View>
                    <View className="gap-2">
                        <Text className="text-xs font-semibold text-muted-foreground">
                            Nguồn thu micro (thử đổi nếu máy lọc mất tiếng loa
                            ngoài do AEC):
                        </Text>
                        <View className="flex-row flex-wrap gap-2">
                            {AUDIO_SOURCE_OPTIONS.map((option) => (
                                <Button
                                    key={option.value}
                                    variant={
                                        preferredAudioSource === option.value
                                            ? 'default'
                                            : 'outline'
                                    }
                                    size="sm"
                                    disabled={isActive}
                                    onPress={() =>
                                        setPreferredAudioSource(option.value)
                                    }
                                >
                                    <Text className="text-xs">
                                        {option.label}
                                    </Text>
                                </Button>
                            ))}
                        </View>
                    </View>
                    {!nativeAudioStatus?.accessibilityEnabled && (
                        <Button
                            variant="ghost"
                            className="h-auto min-h-10 justify-start px-0"
                            onPress={() => void openCallAppDetailsSettings()}
                        >
                            <Text className="text-xs text-primary underline">
                                Bị khóa mờ trên Android 13–15? Mở Thông tin ứng
                                dụng → dấu 3 chấm → Cho phép cài đặt bị hạn chế
                            </Text>
                        </Button>
                    )}
                </View>
            )}

            {isNativeCallDetectionSupported && (
                <View className="gap-3 rounded-2xl border border-border bg-card p-4">
                    <Text className="font-semibold">
                        Nhận biết cuộc gọi trên thiết bị (tùy chọn)
                    </Text>
                    <Text className="text-sm text-muted-foreground">
                            Tự nhận biết cuộc gọi và bắt đầu nghe khi cuộc gọi
                            kết nối, nếu bạn đã đồng ý và cấp quyền. Bật loa
                            ngoài để mic nghe rõ người gọi. Mic chỉ hoạt động khi
                            KinShield đang mở.
                    </Text>
                    {callStateGuidance && (
                        <View
                            className={`rounded-xl border p-3 ${
                                hasActiveCall
                                    ? 'border-primary bg-primary/10'
                                    : 'border-border bg-background'
                            }`}
                        >
                            <Text
                                accessibilityLiveRegion="polite"
                                className="font-semibold"
                            >
                                {callStateGuidance}
                            </Text>
                        </View>
                    )}
                    {callDetection.status === 'permission-denied' && (
                        <Text accessibilityLiveRegion="polite">
                            Chưa được cấp quyền đọc trạng thái cuộc gọi trên
                            Android.
                        </Text>
                    )}
                    {callDetection.status === 'unavailable' && (
                        <Text accessibilityLiveRegion="polite">
                            Tính năng nhận biết cuộc gọi không khả dụng trên bản
                            chạy hiện tại.
                        </Text>
                    )}
                    {callDetection.status === 'enabled' ? (
                        <Button
                            variant="outline"
                            className="h-auto min-h-12"
                            onPress={callDetection.disable}
                        >
                            <Text>Tắt nhận biết cuộc gọi</Text>
                        </Button>
                    ) : (
                        <Button
                            variant="outline"
                            className="h-auto min-h-12"
                            disabled={callDetection.status === 'enabling'}
                            onPress={() => void callDetection.enable()}
                        >
                            <Text>
                                {callDetection.status === 'enabling'
                                    ? 'Đang bật nhận biết cuộc gọi...'
                                    : 'Bật nhận biết cuộc gọi'}
                            </Text>
                        </Button>
                    )}
                </View>
            )}

            <View className="gap-3 rounded-2xl border border-border bg-card p-4">
                <Text className="font-semibold">
                    Thông tin về nhận dạng giọng nói
                </Text>
                <Text>
                    Hãy bật loa ngoài khi thử nghiệm. Dịch vụ nhận dạng giọng
                    nói của hệ điều hành có thể xử lý âm thanh ngoài thiết bị.
                    Sau khi bạn bắt đầu, Kinshield nhận bản chép lời đã được
                    che một số mẫu thông tin nhạy cảm; không gửi âm thanh gốc.
                    Việc che dữ liệu chỉ là nỗ lực tốt nhất, không phát hiện
                    được mọi thông tin cá nhân.
                </Text>
                {!state.consentAccepted ? (
                    <Button
                        className="h-auto min-h-12"
                        disabled={captureStatus === 'requesting-permission'}
                        onPress={() => void requestPermission()}
                    >
                        <Text>Đồng ý và tiếp tục</Text>
                    </Button>
                ) : (
                    <Text accessibilityLiveRegion="polite">
                        Bạn đã đồng ý. Chỉ bản chép lời đã che mới được gửi khi
                        cuộc gọi kết nối trong lúc nhận biết cuộc gọi đang bật.
                    </Text>
                )}
            </View>

            <View className="gap-3 rounded-2xl border border-border p-4">
                <Text
                    accessibilityLiveRegion="polite"
                    accessibilityRole="text"
                    className="font-semibold"
                >
                    {serviceError ??
                        (captureStatus !== 'idle'
                            ? captureStatusMessage[captureStatus]
                            : phaseMessage[state.phase])}
                </Text>
                {(captureStatus === 'requesting-permission' ||
                    captureStatus === 'starting' ||
                    busy) && (
                    <ActivityIndicator accessibilityLabel="Đang xử lý phiên bảo vệ" />
                )}
                {state.consentAccepted && !state.permissionGranted && (
                    <Button
                        variant="outline"
                        className="h-auto min-h-12"
                        disabled={captureStatus === 'requesting-permission'}
                        onPress={() => void requestPermission()}
                    >
                        <Text>Yêu cầu quyền nhận dạng giọng nói</Text>
                    </Button>
                )}
                {state.permissionGranted && !isActive && (
                    <Button
                        className="h-auto min-h-12"
                        disabled={busy}
                        onPress={() => void startCapture()}
                    >
                        <Text>
                            {hasActiveCall || state.phase === 'degraded' ||
                            state.phase === 'stopped'
                                ? 'Bắt đầu nghe / thử lại'
                                : 'Bắt đầu nghe'}
                        </Text>
                    </Button>
                )}
                {isActive && (
                    <Button
                        variant="outline"
                        className="h-auto min-h-12"
                        onPress={() => void stopCapture()}
                    >
                        <Text>Dừng và xóa dữ liệu tạm</Text>
                    </Button>
                )}
                {(state.phase === 'listening' || state.phase === 'analyzing') && (
                    <Text accessibilityLiveRegion="polite" className="text-sm text-primary">
                        {activeCaptureMode === 'accessibility-pipe'
                            ? 'Chế độ 1 máy (Accessibility + AudioRecord) đang chạy nền · Giữ loa ngoài để nghe rõ người gọi.'
                            : 'Mic đang hoạt động · Bật loa ngoài để nghe rõ người gọi.'}
                    </Text>
                )}
                {isActive && audioLevel && (
                    <View
                        className={`gap-1 rounded-xl border p-3 ${
                            audioLevel.isSilencedByOs
                                ? 'border-destructive bg-destructive/10'
                                : 'border-border bg-background'
                        }`}
                    >
                        <Text className="text-xs font-semibold">
                            Đo tín hiệu mic thực tế (Probe):{' '}
                            {audioLevel.audioSource} · {audioLevel.audioMode} ·{' '}
                            {Math.round(audioLevel.rmsDb)} dB
                        </Text>
                        {audioLevel.isSilencedByOs ? (
                            <Text className="text-xs text-destructive">
                                Hệ điều hành trên máy này đang trả âm thanh câm
                                (0x00 / isClientSilenced) trong cuộc gọi. Hãy
                                tăng âm lượng loa ngoài hoặc dùng 1 máy phụ cạnh
                                bên.
                            </Text>
                        ) : (
                            <Text className="text-xs text-muted-foreground">
                                Đang thu âm thật (peak: {audioLevel.peak}) · STT
                                pipe:{' '}
                                {audioLevel.sttActive ? 'Đang chạy' : 'Tạm dừng'}
                            </Text>
                        )}
                    </View>
                )}
            </View>

            {isActive && (
                <View className="min-h-24 gap-2 rounded-2xl border border-border bg-card p-4">
                    <View className="flex-row items-center justify-between gap-2">
                        <Text className="font-semibold">
                            Bản xem trước tạm thời
                        </Text>
                        <Text className="text-xs text-muted-foreground">
                            Đã phân tích {chunksAnalyzed} đoạn
                        </Text>
                    </View>
                    <Text accessibilityLiveRegion="polite">
                        {state.transcriptPreview ||
                            'Đang lắng nghe lời thoại...'}
                    </Text>
                </View>
            )}

            {showIntervention && (
                <View
                    className={`gap-2 rounded-2xl border p-4 ${
                        hasVoiceWarningStage
                            ? 'border-destructive bg-destructive/10'
                            : 'border-border bg-card'
                    }`}
                    accessibilityRole={
                        intervention.kind === 'high-risk' ? 'alert' : 'none'
                    }
                >
                    <Text className="font-semibold">
                        {intervention.kind === 'analyzing'
                            ? 'Đang phân tích — chưa có kết luận an toàn.'
                            : intervention.kind === 'non-interruptive'
                              ? 'Phân tích mới nhất chưa phát hiện rủi ro cao.'
                              : intervention.kind === 'counter-question'
                                ? intervention.question ??
                                  'Hãy tự xác minh người đang yêu cầu thông tin.'
                                : intervention.kind === 'warning'
                                  ? intervention.warning ??
                                    'Cẩn trọng và xác minh người gọi.'
                                  : 'Nguy cơ cao — hãy dừng và xác minh.'}
                    </Text>
                    {displayedAnalysis && (
                        <Text>
                            Mức rủi ro {displayedAnalysis.riskScore}/100 · Giai
                            đoạn {displayedAnalysis.stage}
                        </Text>
                    )}
                    {intervention.kind === 'high-risk' && (
                        <>
                            {displayedAnalysis?.voiceWarning && (
                                <Text>{displayedAnalysis.voiceWarning}</Text>
                            )}
                            <Text accessibilityLiveRegion="polite">
                                {alertConfirmationText(
                                    intervention.alertStatus,
                                )}
                            </Text>
                        </>
                    )}
                    {hasVoiceWarningStage &&
                        canPlayWarningAudio &&
                        warningAudioStatus !== 'unavailable' && (
                            <Button
                                className="h-auto min-h-12"
                                accessibilityLabel={
                                    warningAudioStatus === 'playing'
                                        ? 'Phát lại cảnh báo bằng âm thanh'
                                        : 'Phát cảnh báo bằng âm thanh'
                                }
                                onPress={() => void playWarningAudio()}
                            >
                                <Text>
                                    {warningAudioStatus === 'playing'
                                        ? 'Phát lại âm thanh cảnh báo'
                                        : 'Phát âm thanh cảnh báo'}
                                </Text>
                            </Button>
                        )}
                    {hasVoiceWarningStage &&
                        (!canPlayWarningAudio ||
                            warningAudioStatus === 'unavailable') && (
                            <Text accessibilityLiveRegion="polite">
                                Âm thanh cảnh báo không khả dụng. Hãy làm theo
                                hướng dẫn bằng văn bản.
                            </Text>
                        )}
                </View>
            )}
        </FamilyPage>
    );
}
