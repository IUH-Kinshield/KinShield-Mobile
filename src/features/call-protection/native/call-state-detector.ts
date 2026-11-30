import { PermissionsAndroid, Platform } from 'react-native';
import type {
    CallInfo,
    CallState,
    NitroCallDetector,
} from 'react-native-nitro-call-detector';

type NativeCallDetector = Pick<
    NitroCallDetector,
    'addCallListener' | 'refreshPermissions'
> &
    Partial<Pick<NitroCallDetector, 'isInCall'>>;
type PermissionRequester = () => Promise<boolean>;

export type CallStateDetectorHandle = {
    enable: () => Promise<boolean>;
    subscribe: (onState: (state: CallState) => void) => () => void;
    isInCall: () => boolean;
};

export function createCallStateDetector(
    platform: 'android' | 'ios',
    nativeDetector: NativeCallDetector,
    requestAndroidPermission: PermissionRequester,
): CallStateDetectorHandle {
    return {
        async enable(): Promise<boolean> {
            if (platform === 'android') {
                if (!(await requestAndroidPermission())) return false;
                return nativeDetector.refreshPermissions();
            }
            return true;
        },

        subscribe(onState: (state: CallState) => void): () => void {
            const unsubscribe = nativeDetector.addCallListener(
                (call: CallInfo) => onState(call.state),
            );
            return unsubscribe;
        },

        isInCall(): boolean {
            return Boolean(nativeDetector.isInCall?.());
        },
    };
}

export function isActiveCallState(state: CallState | null): boolean {
    return state === 'incoming' || state === 'dialing' || state === 'connected';
}

export function describeCallState(state: CallState | null): string | null {
    switch (state) {
        case 'incoming':
            return 'Phát hiện cuộc gọi đến — KinShield sẽ tự bắt đầu nghe khi cuộc gọi kết nối nếu bạn đã bật bảo vệ.';
        case 'dialing':
            return 'Đang gọi — KinShield sẽ tự bắt đầu nghe khi cuộc gọi kết nối nếu bạn đã bật bảo vệ.';
        case 'connected':
            return 'Cuộc gọi đã kết nối — bật loa ngoài để mic nghe rõ người gọi.';
        case 'disconnected':
            return 'Cuộc gọi đã kết thúc. Bạn có thể dừng phiên bảo vệ để xóa dữ liệu tạm.';
        default:
            return null;
    }
}

async function requestAndroidPhoneStatePermission(): Promise<boolean> {
    const result = await PermissionsAndroid.request(
        PermissionsAndroid.PERMISSIONS.READ_PHONE_STATE,
    );
    return result === PermissionsAndroid.RESULTS.GRANTED;
}

export async function loadNativeCallStateDetector(): Promise<CallStateDetectorHandle | null> {
    if (Platform.OS !== 'android' && Platform.OS !== 'ios') {
        return null;
    }

    try {
        const { CallDetector } = await import(
            'react-native-nitro-call-detector'
        );
        if (!CallDetector) return null;
        return createCallStateDetector(
            Platform.OS,
            CallDetector,
            requestAndroidPhoneStatePermission,
        );
    } catch {
        return null;
    }
}
