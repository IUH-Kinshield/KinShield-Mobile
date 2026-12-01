// Màn Cha/Mẹ theo dõi cuộc gọi và chuyển mã cảnh báo đã xác thực sang form Co-Sign.
import { useCallback, useEffect, useReducer, useRef, useState } from 'react';
import {
    ActivityIndicator,
    AppState,
    Platform,
    Pressable,
    View,
} from 'react-native';
import { Redirect, useRouter } from 'expo-router';
import { Button } from '@/components/ui/button';
import {
    Card,
    CardContent,
    CardDescription,
    CardHeader,
    CardTitle,
} from '@/components/ui/card';
import { Text } from '@/components/ui/text';
import type { CoSignRiskRouteParams } from '@/features/co-sign/types/co-sign';
import { readCoSignRiskParams } from '@/features/co-sign/utils/co-sign-state';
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
import { getSessionRevision } from '@/lib/api/client';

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

// Giữ mã Co-Sign trong phiên tài khoản hiện tại để Cha/Mẹ có thể dừng nghe trước khi mở form.
export function CallMonitorScreen() {
    const userId = useFamilyUser();
    const family = useActiveFamily();
    const router = useRouter();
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
    const [callRisk, setCallRisk] = useState<CoSignRiskRouteParams>({});
    const [chunksAnalyzed, setChunksAnalyzed] = useState(0);
    const [busy, setBusy] = useState(false);
    const [nativeAudioStatus, setNativeAudioStatus] =
        useState<CallAudioNativeStatus | null>(null);
    const [autoSpeakerphone, setAutoSpeakerphone] = useState(true);
    const [showAdvancedAndroid, setShowAdvancedAndroid] = useState(false);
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
    const openingCoSign = useRef(false);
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

    // Tạo phiên nghe mới với quyền hiện tại và loại mã đánh giá của cuộc gọi trước.
    async function startCapture() {
        if (
            !state.consentAccepted ||
            !state.permissionGranted ||
            busy ||
            startingCaptureRef.current ||
            sessionRef.current
        )
            return;
        const revision = getSessionRevision();
        startingCaptureRef.current = true;
        clearInterimFlush();
        setWarningAudioStatus(warningAudioRef.current.stop());
        setStickyAlert(null);
        setCallRisk({});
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
            // Mã đến từ đúng phiên socket và chỉ có thể chuyển qua form của phiên tài khoản đã mở cuộc gọi.
            onAnalysis: (analysis) => {
                if (!mounted.current) return;
                dispatch({ type: 'analysis-received', analysis });
                setChunksAnalyzed((prev) => prev + 1);
                setServiceError(null);

                if (
                    analysis.riskAssessmentId &&
                    revision === getSessionRevision()
                ) {
                    setCallRisk({
                        riskAssessmentId: analysis.riskAssessmentId,
                        riskSessionRevision: String(revision),
                    });
                }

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

    // Mở thẳng form trong gia đình đang được bảo vệ sau khi đã dừng mic.
    async function openCallCoSign() {
        const revision = getSessionRevision();
        const risk = readCoSignRiskParams(callRisk, revision);
        // Chặn nhấn lặp và chỉ chuyển cảnh báo thuộc phiên đang đăng nhập.
        if (!risk.riskAssessmentId || openingCoSign.current) return;
        openingCoSign.current = true;
        try {
            await stopCapture();
            // Có thể đã đổi tài khoản trong lúc chờ dừng mic.
            if (!mounted.current || revision !== getSessionRevision()) return;
            router.replace({
                pathname: '/family/[familyId]/co-sign/new',
                params: { familyId: family.id, ...risk, source: 'call' },
            });
        } finally {
            openingCoSign.current = false;
        }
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
            {/* ==================== THẺ CHÍNH LỚP 2: ĐIỀU KHIỂN NGHE ==================== */}
            <Card className="gap-0 rounded-2xl border-border bg-card py-0">
                <CardHeader className="gap-1.5 px-5 pt-5">
                    <View className="flex-row items-center justify-between gap-2">
                        <Text className="text-[11px] font-extrabold uppercase tracking-wider text-primary">
                            Lớp 2 · Can thiệp giọng nói Voice AI
                        </Text>
                        <View
                            className={`rounded-md px-2 py-0.5 ${
                                isActive ? 'bg-primary' : 'bg-success'
                            }`}
                        >
                            <Text
                                className={`text-[11px] font-semibold ${
                                    isActive
                                        ? 'text-primary-foreground'
                                        : 'text-success-foreground'
                                }`}
                            >
                                {isActive ? 'Đang nghe' : 'Sẵn sàng'}
                            </Text>
                        </View>
                    </View>
                    <CardTitle
                        accessibilityRole="header"
                        className="text-xl font-bold text-foreground"
                    >
                        Bảo vệ cuộc gọi trực tiếp
                    </CardTitle>
                    <CardDescription className="text-xs leading-5 text-muted-foreground">
                        Bật loa ngoài khi nghe cuộc gọi để KinShield phân tích
                        kịch bản lừa đảo, tự đọc giọng nữ tiếng Việt cảnh báo và
                        gửi SOS sang Máy Con.
                    </CardDescription>
                </CardHeader>

                <CardContent className="gap-3 px-5 pb-5 pt-4">
                    <View className="rounded-xl border border-border bg-background p-3.5">
                        <Text
                            accessibilityLiveRegion="polite"
                            accessibilityRole="text"
                            className="text-sm font-semibold text-foreground"
                        >
                            {serviceError ??
                                (captureStatus !== 'idle'
                                    ? captureStatusMessage[captureStatus]
                                    : phaseMessage[state.phase])}
                        </Text>
                        {(state.phase === 'listening' ||
                            state.phase === 'analyzing') && (
                            <Text
                                accessibilityLiveRegion="polite"
                                className="mt-1 text-xs font-medium text-primary"
                            >
                                {activeCaptureMode === 'accessibility-pipe'
                                    ? 'Chế độ chạy nền Android đang hoạt động · Giữ loa ngoài để nghe rõ.'
                                    : 'Mic đang hoạt động · Bật loa ngoài để nghe rõ người gọi.'}
                            </Text>
                        )}
                    </View>

                    {(captureStatus === 'requesting-permission' ||
                        captureStatus === 'starting' ||
                        busy) && (
                        <ActivityIndicator accessibilityLabel="Đang xử lý phiên bảo vệ" />
                    )}

                    {!state.consentAccepted ? (
                        <View className="gap-2.5">
                            <Text className="text-xs leading-5 text-muted-foreground">
                                Dịch vụ nhận dạng giọng nói của thiết bị chuyển
                                lời nói thành văn bản; KinShield chỉ gửi bản
                                chép lời đã che thông tin nhạy cảm, không lưu âm
                                thanh gốc.
                            </Text>
                            <Button
                                className="h-11 w-full rounded-xl"
                                disabled={
                                    captureStatus === 'requesting-permission'
                                }
                                onPress={() => void requestPermission()}
                            >
                                <Text className="font-bold text-primary-foreground">
                                    Đồng ý &amp; cấp quyền micro
                                </Text>
                            </Button>
                        </View>
                    ) : !state.permissionGranted ? (
                        <Button
                            className="h-11 w-full rounded-xl"
                            disabled={captureStatus === 'requesting-permission'}
                            onPress={() => void requestPermission()}
                        >
                            <Text className="font-bold text-primary-foreground">
                                Cấp quyền nhận dạng giọng nói
                            </Text>
                        </Button>
                    ) : !isActive ? (
                        <Button
                            className="h-11 w-full rounded-xl"
                            disabled={busy}
                            onPress={() => void startCapture()}
                        >
                            <Text className="font-bold text-primary-foreground">
                                {hasActiveCall ||
                                state.phase === 'degraded' ||
                                state.phase === 'stopped'
                                    ? 'Bắt đầu nghe / thử lại'
                                    : 'Bắt đầu nghe bảo vệ'}
                            </Text>
                        </Button>
                    ) : (
                        <Button
                            variant="outline"
                            className="h-11 w-full rounded-xl"
                            onPress={() => void stopCapture()}
                        >
                            <Text className="font-bold text-foreground">
                                Dừng và xóa dữ liệu tạm
                            </Text>
                        </Button>
                    )}
                </CardContent>
            </Card>

            {/* ==================== BẢN XEM TRƯỚC LỜI THOẠI ==================== */}
            {isActive && (
                <Card className="gap-0 rounded-2xl border-border bg-card py-0">
                    <CardHeader className="flex-row items-center justify-between gap-2 px-5 pt-4">
                        <CardTitle className="text-sm font-bold text-foreground">
                            Bản xem trước lời thoại
                        </CardTitle>
                        <Text className="text-xs text-muted-foreground">
                            Đã phân tích {chunksAnalyzed} đoạn
                        </Text>
                    </CardHeader>
                    <CardContent className="px-5 pb-4 pt-2">
                        <Text
                            accessibilityLiveRegion="polite"
                            className="text-sm leading-5 text-foreground"
                        >
                            {state.transcriptPreview ||
                                'Đang lắng nghe lời thoại...'}
                        </Text>
                    </CardContent>
                </Card>
            )}

            {/* ==================== CẢNH BÁO CAN THIỆP AI ==================== */}
            {showIntervention && (
                <Card
                    className={`gap-0 rounded-2xl py-0 ${
                        hasVoiceWarningStage
                            ? 'border-destructive bg-destructive/10'
                            : 'border-border bg-card'
                    }`}
                    accessibilityRole={
                        intervention.kind === 'high-risk' ? 'alert' : 'none'
                    }
                >
                    <CardContent className="gap-2.5 px-5 py-4">
                        <View className="flex-row items-center justify-between gap-2">
                            <Text
                                className={`flex-1 text-sm font-bold ${
                                    hasVoiceWarningStage
                                        ? 'text-destructive'
                                        : 'text-foreground'
                                }`}
                            >
                                {intervention.kind === 'analyzing'
                                    ? 'Đang phân tích — chưa có kết luận an toàn.'
                                    : intervention.kind === 'non-interruptive'
                                      ? 'Phân tích mới nhất chưa phát hiện rủi ro cao.'
                                      : intervention.kind === 'counter-question'
                                        ? (intervention.question ??
                                          'Hãy tự xác minh người đang yêu cầu thông tin.')
                                        : intervention.kind === 'warning'
                                          ? (intervention.warning ??
                                            'Cẩn trọng và xác minh người gọi.')
                                          : 'Nguy cơ cao — hãy dừng và xác minh ngay.'}
                            </Text>
                            {displayedAnalysis && (
                                <View
                                    className={`rounded-md px-2 py-0.5 ${
                                        hasVoiceWarningStage
                                            ? 'bg-destructive'
                                            : 'bg-secondary'
                                    }`}
                                >
                                    <Text
                                        className={`text-[11px] font-bold ${
                                            hasVoiceWarningStage
                                                ? 'text-destructive-foreground'
                                                : 'text-secondary-foreground'
                                        }`}
                                    >
                                        {displayedAnalysis.riskScore}/100 · B
                                        {displayedAnalysis.stage}
                                    </Text>
                                </View>
                            )}
                        </View>

                        {intervention.kind === 'high-risk' && (
                            <>
                                {displayedAnalysis?.voiceWarning && (
                                    <Text className="text-sm leading-5 text-foreground">
                                        {displayedAnalysis.voiceWarning}
                                    </Text>
                                )}
                                <Text
                                    accessibilityLiveRegion="polite"
                                    className="text-xs font-medium text-muted-foreground"
                                >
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
                                    className="h-11 w-full rounded-xl"
                                    accessibilityLabel={
                                        warningAudioStatus === 'playing'
                                            ? 'Phát lại cảnh báo bằng âm thanh'
                                            : 'Phát cảnh báo bằng âm thanh'
                                    }
                                    onPress={() => void playWarningAudio()}
                                >
                                    <Text className="font-bold text-primary-foreground">
                                        {warningAudioStatus === 'playing'
                                            ? 'Phát lại âm thanh cảnh báo'
                                            : 'Phát âm thanh cảnh báo'}
                                    </Text>
                                </Button>
                            )}
                        {hasVoiceWarningStage &&
                            (!canPlayWarningAudio ||
                                warningAudioStatus === 'unavailable') && (
                                <Text
                                    accessibilityLiveRegion="polite"
                                    className="text-xs text-muted-foreground"
                                >
                                    Âm thanh cảnh báo không khả dụng. Hãy làm
                                    theo hướng dẫn bằng văn bản.
                                </Text>
                            )}
                    </CardContent>
                </Card>
            )}

            {callRisk.riskAssessmentId && (
                <Card className="rounded-2xl">
                    <CardContent className="gap-3 px-5 py-4">
                        <Text className="text-sm text-muted-foreground">
                            Đính kèm cảnh báo cuộc gọi khi gửi giao dịch cho
                            người thân xác minh.
                        </Text>
                        <Button
                            testID="call-open-co-sign"
                            className="h-11 w-full rounded-xl"
                            onPress={() => void openCallCoSign()}
                        >
                            <Text className="font-bold text-primary-foreground">
                                Đồng duyệt với người thân
                            </Text>
                        </Button>
                    </CardContent>
                </Card>
            )}

            {/* ==================== TRẠNG THÁI & TÙY CHỌN NHANH ==================== */}
            <Card className="gap-0 rounded-2xl border-border bg-card py-0">
                <CardHeader className="gap-1 px-5 pt-5">
                    <CardTitle className="text-base font-bold text-foreground">
                        Trạng thái &amp; Tự động nhận biết
                    </CardTitle>
                    <CardDescription className="text-xs leading-4">
                        Kiểm tra quyền micro, loa cảnh báo và tự nhận biết cuộc
                        gọi SIM.
                    </CardDescription>
                </CardHeader>

                <CardContent className="gap-3 px-5 pb-5 pt-4">
                    {isNativeCallDetectionSupported && (
                        <Pressable
                            disabled={callDetection.status === 'enabling'}
                            onPress={() => {
                                if (callDetection.status === 'enabled') {
                                    callDetection.disable();
                                } else {
                                    void callDetection.enable();
                                }
                            }}
                            className={`flex-row items-center justify-between gap-3 rounded-xl border px-4 py-3 ${
                                callDetection.status === 'enabled'
                                    ? 'border-primary/40 bg-accent/60'
                                    : 'border-border bg-background'
                            }`}
                        >
                            <View className="flex-1 gap-0.5">
                                <Text className="text-sm font-bold text-foreground">
                                    Tự nhận biết cuộc gọi trên máy
                                </Text>
                                <Text className="text-xs leading-4 text-muted-foreground">
                                    Tự bắt đầu nghe khi cuộc gọi SIM kết nối và
                                    dừng khi gác máy
                                </Text>
                            </View>
                            <View
                                className={`rounded-md px-2.5 py-1 ${
                                    callDetection.status === 'enabled'
                                        ? 'bg-primary'
                                        : 'bg-secondary'
                                }`}
                            >
                                <Text
                                    className={`text-[11px] font-bold ${
                                        callDetection.status === 'enabled'
                                            ? 'text-primary-foreground'
                                            : 'text-muted-foreground'
                                    }`}
                                >
                                    {callDetection.status === 'enabled'
                                        ? 'ĐANG BẬT'
                                        : callDetection.status === 'enabling'
                                          ? 'ĐANG BẬT...'
                                          : 'TẮT'}
                                </Text>
                            </View>
                        </Pressable>
                    )}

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
                                className="text-xs font-semibold text-foreground"
                            >
                                {callStateGuidance}
                            </Text>
                        </View>
                    )}

                    {callDetection.status === 'permission-denied' && (
                        <Text
                            accessibilityLiveRegion="polite"
                            className="text-xs text-destructive"
                        >
                            Chưa được cấp quyền đọc trạng thái cuộc gọi trên
                            Android.
                        </Text>
                    )}
                    {callDetection.status === 'unavailable' && (
                        <Text
                            accessibilityLiveRegion="polite"
                            className="text-xs text-muted-foreground"
                        >
                            Tính năng nhận biết cuộc gọi không khả dụng trên bản
                            chạy hiện tại.
                        </Text>
                    )}

                    <View className="gap-1.5 rounded-xl border border-border bg-background p-3.5">
                        <Text className="text-xs text-muted-foreground">
                            • Quyền micro &amp; nhận dạng giọng nói:{' '}
                            <Text className="font-semibold text-foreground">
                                {state.permissionGranted
                                    ? 'Đã cấp quyền'
                                    : 'Chưa cấp quyền'}
                            </Text>
                        </Text>
                        <Text className="text-xs text-muted-foreground">
                            • Tự phát loa cảnh báo tiếng Việt (≥ 75đ):{' '}
                            <Text className="font-semibold text-foreground">
                                {voiceAlertsEnabled ? 'Đang bật' : 'Đang tắt'}
                            </Text>
                        </Text>
                    </View>
                </CardContent>
            </Card>

            {/* ==================== CÀI ĐẶT NÂNG CAO ANDROID (THU GỌN) ==================== */}
            {showAndroidOneDeviceCard && (
                <Card className="gap-0 rounded-2xl border-border bg-card py-0">
                    <Pressable
                        onPress={() => setShowAdvancedAndroid((prev) => !prev)}
                        className="flex-row items-center justify-between gap-3 px-5 py-4"
                    >
                        <View className="flex-1 gap-0.5">
                            <Text className="text-sm font-bold text-foreground">
                                Cài đặt nâng cao Android (Trợ năng &amp; Mic)
                            </Text>
                            <Text className="text-xs text-muted-foreground">
                                {isAndroidAccessibilityReady
                                    ? `Trợ năng đang bật · Nguồn ${preferredAudioSource}`
                                    : 'Tùy chọn chạy nền bằng Accessibility & kiểm tra tín hiệu mic'}
                            </Text>
                        </View>
                        <Text className="text-xs font-bold text-primary">
                            {showAdvancedAndroid ? 'Thu gọn ▴' : 'Mở ▾'}
                        </Text>
                    </Pressable>

                    {showAdvancedAndroid && (
                        <CardContent className="gap-3 border-t border-border px-5 pb-5 pt-4">
                            <Text className="text-xs text-muted-foreground">
                                • Android API:{' '}
                                {nativeAudioStatus?.androidApiLevel ?? 0} · Pipe
                                STT:{' '}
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
                                    size="sm"
                                    className="rounded-xl"
                                    onPress={() =>
                                        void openCallAccessibilitySettings()
                                    }
                                >
                                    <Text className="text-xs font-bold">
                                        {nativeAudioStatus?.accessibilityEnabled
                                            ? 'Trợ năng: Đã bật'
                                            : 'Bật Trợ năng'}
                                    </Text>
                                </Button>
                                <Button
                                    variant="outline"
                                    size="sm"
                                    className="rounded-xl"
                                    onPress={() =>
                                        setAutoSpeakerphone((prev) => !prev)
                                    }
                                >
                                    <Text className="text-xs font-bold">
                                        Tự bật loa ngoài:{' '}
                                        {autoSpeakerphone ? 'Bật' : 'Tắt'}
                                    </Text>
                                </Button>
                            </View>
                            <View className="gap-2">
                                <Text className="text-xs font-semibold text-muted-foreground">
                                    Nguồn thu micro thử nghiệm:
                                </Text>
                                <View className="flex-row flex-wrap gap-2">
                                    {AUDIO_SOURCE_OPTIONS.map((option) => (
                                        <Button
                                            key={option.value}
                                            variant={
                                                preferredAudioSource ===
                                                option.value
                                                    ? 'default'
                                                    : 'outline'
                                            }
                                            size="sm"
                                            className="rounded-lg"
                                            disabled={isActive}
                                            onPress={() =>
                                                setPreferredAudioSource(
                                                    option.value,
                                                )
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
                                    className="h-auto min-h-9 justify-start px-0"
                                    onPress={() =>
                                        void openCallAppDetailsSettings()
                                    }
                                >
                                    <Text className="text-xs text-primary underline">
                                        Bị khóa mờ? Mở Thông tin ứng dụng → ⋮ →
                                        Cho phép cài đặt bị hạn chế
                                    </Text>
                                </Button>
                            )}
                            {isActive && audioLevel && (
                                <View
                                    className={`gap-1 rounded-xl border p-3 ${
                                        audioLevel.isSilencedByOs
                                            ? 'border-destructive bg-destructive/10'
                                            : 'border-border bg-background'
                                    }`}
                                >
                                    <Text className="text-xs font-semibold text-foreground">
                                        Tín hiệu mic: {audioLevel.audioSource} ·{' '}
                                        {audioLevel.audioMode} ·{' '}
                                        {Math.round(audioLevel.rmsDb)} dB
                                    </Text>
                                    <Text
                                        className={`text-xs ${
                                            audioLevel.isSilencedByOs
                                                ? 'text-destructive'
                                                : 'text-muted-foreground'
                                        }`}
                                    >
                                        {audioLevel.isSilencedByOs
                                            ? 'OS đang trả âm thanh câm (0x00 / isClientSilenced).'
                                            : `peak: ${audioLevel.peak} · STT pipe: ${audioLevel.sttActive ? 'Đang chạy' : 'Tạm dừng'}`}
                                    </Text>
                                </View>
                            )}
                        </CardContent>
                    )}
                </Card>
            )}
        </FamilyPage>
    );
}
