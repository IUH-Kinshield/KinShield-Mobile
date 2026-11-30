// Kiểm tra điều kiện để Co-Sign hiện thông báo hệ thống và mở màn từ thanh Android.
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
    readCoSignNotificationTarget,
    showCoSignAndroidNotification,
} from '@/features/co-sign/services/co-sign-android-notifications';

const mock = vi.hoisted(() => ({
    appState: { currentState: 'active' },
    expoGo: false,
    platform: { OS: 'android' },
    revision: 1,
    permission: vi.fn(),
    channel: vi.fn(),
    schedule: vi.fn(),
    dismiss: vi.fn(),
}));

vi.mock('react-native', () => ({
    AppState: mock.appState,
    Platform: mock.platform,
}));
vi.mock('expo', () => ({
    isRunningInExpoGo: () => mock.expoGo,
}));
vi.mock('@/lib/api/client', () => ({
    getSessionRevision: () => mock.revision,
}));
vi.mock('expo-notifications', () => ({
    AndroidImportance: { HIGH: 4, NONE: 0 },
    AndroidNotificationVisibility: { PRIVATE: 0 },
    getPermissionsAsync: mock.permission,
    setNotificationChannelAsync: mock.channel,
    scheduleNotificationAsync: mock.schedule,
    dismissNotificationAsync: mock.dismiss,
}));

const userId = 'guardian';
const target = {
    familyId: '8de9d3b8-276c-4585-a364-215c5ecaab45',
    requestId: '193818a8-1ad2-410c-b3e9-bf7e90402d7f',
};

describe('Co-Sign Android system notifications', () => {
    // Khôi phục điều kiện app hoạt động và kênh Android đã cấp quyền trước mỗi ca.
    beforeEach(() => {
        vi.resetAllMocks();
        mock.appState.currentState = 'active';
        mock.expoGo = false;
        mock.platform.OS = 'android';
        mock.revision = 1;
        mock.permission.mockResolvedValue({ granted: true });
        mock.channel.mockResolvedValue({ importance: 4 });
        mock.schedule.mockResolvedValue('notification-id');
        mock.dismiss.mockResolvedValue(undefined);
    });

    // Expo Go quản lý kênh mặc định và không cần tạo kênh riêng cho dự án.
    it('uses the default local notification channel in Expo Go', async () => {
        mock.expoGo = true;
        await expect(
            showCoSignAndroidNotification(userId, target, 1),
        ).resolves.toBe(true);
        expect(mock.channel).not.toHaveBeenCalled();
        expect(mock.schedule).toHaveBeenCalledExactlyOnceWith(
            expect.objectContaining({ trigger: null }),
        );
    });

    // Thông báo hiện ngay trong kênh riêng, chỉ giữ ID điều hướng ở phần dữ liệu cục bộ.
    it('schedules a local notification for the active Android account', async () => {
        await expect(
            showCoSignAndroidNotification(userId, target, 1),
        ).resolves.toBe(true);
        expect(mock.schedule).toHaveBeenCalledExactlyOnceWith({
            identifier: `co-sign:${userId}:${target.requestId}`,
            content: {
                title: 'KinShield · Xác minh giao dịch',
                body: 'Có yêu cầu mới đang chờ bạn xác minh.',
                data: {
                    type: 'co-sign.review',
                    ownerUserId: userId,
                    ...target,
                },
                sound: 'default',
                autoDismiss: true,
            },
            trigger: { channelId: 'co-sign-review' },
        });
    });

    // Thiếu quyền hoặc chặn riêng kênh thì caller dùng toast và không lên lịch qua OS.
    it.each(['permission', 'channel'])(
        'falls back when Android blocks the %s',
        async (blocked) => {
            if (blocked === 'permission')
                mock.permission.mockResolvedValue({ granted: false });
            else mock.channel.mockResolvedValue({ importance: 0 });
            await expect(
                showCoSignAndroidNotification(userId, target, 1),
            ).resolves.toBe(false);
            expect(mock.schedule).not.toHaveBeenCalled();
        },
    );

    // App có thể xuống nền lúc kiểm tra kênh. Lần gửi này phải dừng trước khi gọi native.
    it('ignores a request when the app leaves the foreground during setup', async () => {
        mock.channel.mockImplementation(async () => {
            mock.appState.currentState = 'background';
            return { importance: 4 };
        });
        await expect(
            showCoSignAndroidNotification(userId, target, 1),
        ).resolves.toBe(false);
        expect(mock.schedule).not.toHaveBeenCalled();
    });

    // Dọn thông báo khi Android vừa đăng xong nhưng app đã ra nền hoặc tài khoản đã đổi.
    it.each(['account changes', 'app leaves the foreground'])(
        'removes a notification posted as the %s',
        async (change) => {
            mock.schedule.mockImplementation(async () => {
                if (change === 'account changes') mock.revision = 2;
                else mock.appState.currentState = 'background';
                return 'stale-notification';
            });
            await expect(
                showCoSignAndroidNotification(userId, target, 1),
            ).resolves.toBe(false);
            expect(mock.dismiss).toHaveBeenCalledExactlyOnceWith(
                'stale-notification',
            );
        },
    );

    // Bỏ mọi payload không thuộc tài khoản hiện tại hoặc ID thiếu định dạng hợp lệ.
    it('only opens a Co-Sign destination owned by the current user', () => {
        const payload = {
            type: 'co-sign.review',
            ownerUserId: userId,
            ...target,
        };
        expect(readCoSignNotificationTarget(payload, userId)).toEqual(target);
        expect(readCoSignNotificationTarget(payload, 'other-user')).toBeNull();
        expect(
            readCoSignNotificationTarget(
                { ...payload, requestId: 'invalid' },
                userId,
            ),
        ).toBeNull();
        expect(
            readCoSignNotificationTarget(
                { ...payload, type: 'chat-guard' },
                userId,
            ),
        ).toBeNull();
    });
});
