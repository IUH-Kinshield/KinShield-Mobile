// Chuyển sự kiện Co-Sign đang nhận trong app thành thông báo cục bộ trên Android.
import { AppState, Platform } from 'react-native';
import { isRunningInExpoGo } from 'expo';
import * as Notifications from 'expo-notifications';
import {
    AndroidImportance,
    AndroidNotificationVisibility,
} from 'expo-notifications';
import type {
    CoSignNotificationPermission,
    CoSignNotificationTarget,
} from '@/features/co-sign/types/co-sign';
import { isUuid } from '@/features/co-sign/utils/co-sign-state';
import { getSessionRevision } from '@/lib/api/client';

const CHANNEL = 'co-sign-review';
const KIND = 'co-sign.review';

// Kiểm tra khả năng mở màn chi tiết theo tài khoản đang đăng nhập.
export function readCoSignNotificationTarget(
    data: unknown,
    userId: string,
): CoSignNotificationTarget | null {
    if (typeof data !== 'object' || data === null) return null;
    const { familyId, requestId, ownerUserId, type } = data as Record<
        string,
        unknown
    >;
    return type === KIND &&
        ownerUserId === userId &&
        isUuid(familyId) &&
        isUuid(requestId)
        ? { familyId, requestId }
        : null;
}

// Kênh riêng giúp người dùng điều chỉnh âm thanh và quyền hiển thị của Co-Sign trong Android.
async function createReviewChannel() {
    return Notifications.setNotificationChannelAsync(CHANNEL, {
        name: 'Xác minh giao dịch Co-Sign',
        importance: AndroidImportance.HIGH,
        enableVibrate: true,
        lockscreenVisibility: AndroidNotificationVisibility.PRIVATE,
    });
}

// Chỉ hiện hộp thoại cấp quyền sau thao tác rõ ràng của Máy Con.
export async function enableCoSignAndroidNotifications(): Promise<CoSignNotificationPermission> {
    if (Platform.OS !== 'android') return 'unavailable';
    try {
        const before = await Notifications.getPermissionsAsync();
        // Android có thể từ chối thiết lập kênh khi ứng dụng chưa được phép đăng thông báo.
        const permission =
            before.granted || !before.canAskAgain
                ? before
                : await Notifications.requestPermissionsAsync();
        if (!permission.granted)
            return permission.canAskAgain ? 'denied' : 'blocked';
        // Expo Go dùng kênh mặc định do ứng dụng chủ quản lý.
        if (isRunningInExpoGo()) return 'granted';
        const channel = await createReviewChannel();
        if (!channel) return 'unavailable';
        return channel.importance === AndroidImportance.NONE
            ? 'blocked'
            : 'granted';
    } catch (error) {
        if (typeof __DEV__ !== 'undefined' && __DEV__)
            console.debug('Co-Sign notification permission unavailable', error);
        return 'unavailable';
    }
}

// Chỉ đăng khi app và phiên vẫn active sau những bước kiểm quyền bất đồng bộ.
// Payload chỉ có ID điều hướng và chủ phiên; nội dung giao dịch do API xác minh khi mở.
export async function showCoSignAndroidNotification(
    userId: string,
    target: CoSignNotificationTarget,
    revision: number,
): Promise<boolean> {
    // Đồng bộ điều kiện với socket trước khi đi qua cầu nối native.
    const isCurrent = () =>
        getSessionRevision() === revision && AppState.currentState === 'active';
    if (Platform.OS !== 'android' || !isCurrent()) return false;
    try {
        const permission = await Notifications.getPermissionsAsync();
        if (!permission.granted) return false;
        // Bản cài KinShield tôn trọng mức hiển thị của kênh Co-Sign trong cài đặt Android.
        const useDefaultChannel = isRunningInExpoGo();
        if (!useDefaultChannel) {
            const channel = await createReviewChannel();
            if (!channel || channel.importance === AndroidImportance.NONE)
                return false;
        }
        if (!isCurrent()) return false;
        const id = await Notifications.scheduleNotificationAsync({
            identifier: `co-sign:${userId}:${target.requestId}`,
            content: {
                title: 'KinShield · Xác minh giao dịch',
                body: 'Có yêu cầu mới đang chờ bạn xác minh.',
                data: { type: KIND, ownerUserId: userId, ...target },
                sound: 'default',
                autoDismiss: true,
            },
            trigger: useDefaultChannel ? null : { channelId: CHANNEL },
        });
        // Dọn kết quả nếu app ra nền hoặc đổi phiên trong lúc Android đang nhận yêu cầu đăng.
        if (!isCurrent()) {
            await Notifications.dismissNotificationAsync(id);
            return false;
        }
        return true;
    } catch (error) {
        if (typeof __DEV__ !== 'undefined' && __DEV__)
            console.debug('Co-Sign system notification unavailable', error);
        return false;
    }
}

// Tiếp nhận thao tác chạm khi app mở hoặc khi Android mở lại app từ thông báo đã có.
// Đọc response lần trước sau khi đăng ký listener, rồi chống xử lý cùng một lần chạm hai lần.
export function listenForCoSignAndroidNotifications(
    userId: string,
    onOpen: (target: CoSignNotificationTarget) => void,
): () => void {
    if (Platform.OS !== 'android') return () => undefined;
    const revision = getSessionRevision();
    let disposed = false;
    let detach: (() => void) | undefined;
    let lastHandledId: string | undefined;

    try {
        Notifications.setNotificationHandler({
            // Kênh Co-Sign cho phép Android hiện banner và lưu vào thanh thông báo.
            handleNotification: async () => ({
                shouldShowBanner: true,
                shouldShowList: true,
                shouldPlaySound: true,
                shouldSetBadge: false,
            }),
        });

        // Chỉ đi vào route từ cặp UUID của đúng tài khoản và đúng thao tác mở thông báo.
        const handle = (response: Notifications.NotificationResponse) => {
            if (
                disposed ||
                getSessionRevision() !== revision ||
                response.actionIdentifier !==
                    Notifications.DEFAULT_ACTION_IDENTIFIER
            )
                return;
            const { identifier, content } = response.notification.request;
            const target = readCoSignNotificationTarget(content.data, userId);
            if (!target || lastHandledId === identifier) return;
            lastHandledId = identifier;
            Notifications.clearLastNotificationResponse();
            onOpen(target);
        };
        const subscription =
            Notifications.addNotificationResponseReceivedListener(handle);
        detach = () => subscription.remove();
        const response = Notifications.getLastNotificationResponse();
        if (response) handle(response);
    } catch {
        // Bản Android thiếu cầu nối native vẫn mở Co-Sign qua toast trong app.
    }

    return () => {
        disposed = true;
        detach?.();
    };
}

// Khi đổi phiên, xóa thông báo Co-Sign đã nằm trong thanh hệ thống của tài khoản cũ.
export async function dismissCoSignAndroidNotifications(
    userId: string,
): Promise<void> {
    if (Platform.OS !== 'android') return;
    try {
        const shown = await Notifications.getPresentedNotificationsAsync();
        await Promise.all(
            shown
                .filter(({ request }) =>
                    readCoSignNotificationTarget(request.content.data, userId),
                )
                .map(({ request }) =>
                    Notifications.dismissNotificationAsync(request.identifier),
                ),
        );
    } catch {
        // Route vẫn kiểm tra phiên và quyền nếu công cụ hệ thống không thể dọn tray.
    }
}
