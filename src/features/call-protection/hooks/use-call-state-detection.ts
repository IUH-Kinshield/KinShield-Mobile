import { useCallback, useEffect, useRef, useState } from 'react';
import type { CallState } from 'react-native-nitro-call-detector';
import {
    isActiveCallState,
    loadNativeCallStateDetector,
} from '@/features/call-protection/native/call-state-detector';

export type CallDetectionStatus =
    | 'idle'
    | 'enabling'
    | 'enabled'
    | 'permission-denied'
    | 'unavailable';

export function useCallStateDetection(onCallDetected?: () => void) {
    const [status, setStatus] = useState<CallDetectionStatus>('idle');
    const [callState, setCallState] = useState<CallState | null>(null);
    const unsubscribeRef = useRef<(() => void) | null>(null);
    const mountedRef = useRef(true);
    const onCallDetectedRef = useRef(onCallDetected);

    useEffect(() => {
        onCallDetectedRef.current = onCallDetected;
    }, [onCallDetected]);

    const disable = useCallback(() => {
        unsubscribeRef.current?.();
        unsubscribeRef.current = null;
        setStatus('idle');
        setCallState(null);
    }, []);

    useEffect(() => {
        mountedRef.current = true;
        return () => {
            mountedRef.current = false;
            unsubscribeRef.current?.();
            unsubscribeRef.current = null;
        };
    }, []);

    const enable = useCallback(async () => {
        unsubscribeRef.current?.();
        unsubscribeRef.current = null;
        setStatus('enabling');

        const detector = await loadNativeCallStateDetector();
        if (!mountedRef.current) return;
        if (!detector) {
            setStatus('unavailable');
            return;
        }

        try {
            const granted = await detector.enable();
            if (!mountedRef.current) return;
            if (!granted) {
                setStatus('permission-denied');
                return;
            }

            const unsubscribe = detector.subscribe((nextState) => {
                if (!mountedRef.current) return;
                setCallState(nextState);
                if (isActiveCallState(nextState)) {
                    onCallDetectedRef.current?.();
                }
            });
            unsubscribeRef.current = unsubscribe;
            setStatus('enabled');

            if (detector.isInCall()) {
                setCallState('connected');
                onCallDetectedRef.current?.();
            }
        } catch {
            if (mountedRef.current) {
                setStatus('unavailable');
            }
        }
    }, []);

    return {
        status,
        callState,
        enable,
        disable,
    };
}
