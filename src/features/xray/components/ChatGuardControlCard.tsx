// Công cụ bảo vệ tự động Lớp 1 trên Android (NotificationListener Zalo/SMS + Nút Khiên nổi 1 chạm),
// được nhúng đồng nhất bên trong thẻ Lớp 1 của tab Bảo vệ.
import { useCallback, useEffect, useState } from 'react';
import { AppState, Platform, Pressable, View } from 'react-native';
import { useRouter } from 'expo-router';
import { Text } from '@/components/ui/text';
import {
    getChatGuardStatus,
    getRecentChatAlerts,
    openNotificationAccessSettings,
    openOverlaySettings,
    startFloatingShield,
    stopFloatingShield,
    subscribeChatGuardAlerts,
    type ChatGuardStatus,
    type IncomingChatAlert,
} from '@/features/xray/native/chat-guard-bridge';
import { toast } from '@/lib/toast';

interface ChatGuardControlCardProps {
    largeTextMode?: boolean;
}

export function ChatGuardControlCard({
    largeTextMode = false,
}: ChatGuardControlCardProps) {
    const router = useRouter();
    const [status, setStatus] = useState<ChatGuardStatus>({
        supported: Platform.OS === 'android',
        notificationAccessGranted: false,
        overlayPermissionGranted: false,
        postNotificationsGranted: false,
        floatingActive: false,
    });
    const [alerts, setAlerts] = useState<IncomingChatAlert[]>([]);
    const [busy, setBusy] = useState(false);

    const refreshStatus = useCallback(async () => {
        const [nextStatus, nextAlerts] = await Promise.all([
            getChatGuardStatus(),
            getRecentChatAlerts(),
        ]);
        setStatus(nextStatus);
        setAlerts(nextAlerts.slice(0, 3));
    }, []);

    useEffect(() => {
        let active = true;
        const load = async () => {
            const [nextStatus, nextAlerts] = await Promise.all([
                getChatGuardStatus(),
                getRecentChatAlerts(),
            ]);
            if (!active) return;
            setStatus(nextStatus);
            setAlerts(nextAlerts.slice(0, 3));
        };

        void load();
        const unsubscribeAlerts = subscribeChatGuardAlerts((incoming) => {
            setAlerts((prev) =>
                [
                    incoming,
                    ...prev.filter((item) => item.id !== incoming.id),
                ].slice(0, 3),
            );
        });
        const appStateSub = AppState.addEventListener('change', (state) => {
            if (state === 'active') {
                void load();
            }
        });
        return () => {
            active = false;
            unsubscribeAlerts();
            appStateSub.remove();
        };
    }, []);

    if (Platform.OS !== 'android') {
        return null;
    }

    const bodyClass = largeTextMode ? 'text-base' : 'text-sm';

    const handleNotificationAccess = async () => {
        if (!status.supported) {
            toast.info(
                'Cần cài bản APK KinShield mới nhất để dùng tính năng này.',
            );
            return;
        }
        try {
            await openNotificationAccessSettings();
            toast.info(
                'Hãy tìm "KinShield" và gạt BẬT quyền Truy cập thông báo.',
            );
        } catch {
            toast.error('Không mở được cài đặt quyền thông báo.');
        }
    };

    const handleToggleFloating = async () => {
        if (busy) return;
        if (!status.supported) {
            toast.info(
                'Cần cài bản APK KinShield mới nhất để dùng Nút Khiên nổi.',
            );
            return;
        }
        setBusy(true);
        try {
            if (status.floatingActive) {
                await stopFloatingShield();
                toast.info('Đã tắt Nút Khiên nổi.');
            } else if (!status.overlayPermissionGranted) {
                await openOverlaySettings();
                toast.info(
                    'Hãy bật "Hiển thị trên ứng dụng khác" cho KinShield rồi quay lại.',
                );
            } else {
                const started = await startFloatingShield();
                if (started) {
                    toast.success(
                        'Đã bật Nút Khiên nổi KinShield ở mép màn hình!',
                    );
                } else {
                    await openOverlaySettings();
                }
            }
        } catch {
            toast.error('Không thể bật/tắt Nút Khiên nổi lúc này.');
        } finally {
            setBusy(false);
            void refreshStatus();
        }
    };

    return (
        <View className="gap-3">
            <Pressable
                onPress={() => void handleNotificationAccess()}
                className={`flex-row items-center justify-between gap-3 rounded-xl border px-4 py-3 ${
                    status.notificationAccessGranted
                        ? 'border-primary/40 bg-accent/60'
                        : 'border-border bg-background'
                }`}
            >
                <View className="flex-1 gap-0.5">
                    <Text className={`font-bold text-foreground ${bodyClass}`}>
                        Tự động soi tin nhắn Zalo / SMS mới
                    </Text>
                    <Text className="text-xs leading-4 text-muted-foreground">
                        Lọc ngay trên máy khi nhận link lạ, .apk, đòi OTP hoặc
                        giả công an/EVN
                    </Text>
                </View>
                <View
                    className={`rounded-md px-2.5 py-1 ${
                        status.notificationAccessGranted
                            ? 'bg-primary'
                            : 'bg-secondary'
                    }`}
                >
                    <Text
                        className={`text-[11px] font-bold ${
                            status.notificationAccessGranted
                                ? 'text-primary-foreground'
                                : 'text-muted-foreground'
                        }`}
                    >
                        {status.notificationAccessGranted ? 'ĐANG BẬT' : 'TẮT'}
                    </Text>
                </View>
            </Pressable>

            <Pressable
                disabled={busy}
                onPress={() => void handleToggleFloating()}
                className={`flex-row items-center justify-between gap-3 rounded-xl border px-4 py-3 ${
                    status.floatingActive
                        ? 'border-primary/40 bg-accent/60'
                        : 'border-border bg-background'
                }`}
            >
                <View className="flex-1 gap-0.5">
                    <Text className={`font-bold text-foreground ${bodyClass}`}>
                        Nút Khiên nổi 1 chạm (Soi ảnh Zalo / QR)
                    </Text>
                    <Text className="text-xs leading-4 text-muted-foreground">
                        Hiện biểu tượng Khiên bên mép màn hình — chạm 1 cái để
                        chụp nhanh và soi ngay
                    </Text>
                </View>
                <View
                    className={`rounded-md px-2.5 py-1 ${
                        status.floatingActive ? 'bg-primary' : 'bg-secondary'
                    }`}
                >
                    <Text
                        className={`text-[11px] font-bold ${
                            status.floatingActive
                                ? 'text-primary-foreground'
                                : 'text-muted-foreground'
                        }`}
                    >
                        {status.floatingActive ? 'ĐANG BẬT' : 'TẮT'}
                    </Text>
                </View>
            </Pressable>

            {alerts.length > 0 && (
                <View className="gap-2 border-t border-border pt-3">
                    <Text className="text-xs font-bold text-destructive">
                        Cảnh báo tin nhắn vừa phát hiện ({alerts.length})
                    </Text>
                    {alerts.map((alert) => (
                        <Pressable
                            key={alert.id}
                            onPress={() =>
                                router.push({
                                    pathname: '/xray',
                                    params: {
                                        autoScan: '1',
                                        source: alert.appName,
                                        sender: alert.sender,
                                        text: alert.text,
                                    },
                                })
                            }
                            className="gap-1 rounded-xl border border-destructive/30 bg-destructive/10 p-3"
                        >
                            <Text className="text-xs font-bold text-destructive">
                                {alert.appName} • {alert.sender}
                            </Text>
                            <Text
                                className="text-xs text-foreground"
                                numberOfLines={2}
                            >
                                {alert.reasons[0] ?? alert.text}
                            </Text>
                            <Text className="text-[11px] font-bold text-primary">
                                Chạm để AI soi chi tiết →
                            </Text>
                        </Pressable>
                    ))}
                </View>
            )}
        </View>
    );
}
