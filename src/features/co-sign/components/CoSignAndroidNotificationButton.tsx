// Cho Máy Con chủ động bật kênh thông báo hệ thống Co-Sign trên Android.
import { useState } from 'react';
import { Linking, Platform, View } from 'react-native';
import { Button } from '@/components/ui/button';
import { Text } from '@/components/ui/text';
import { enableCoSignAndroidNotifications } from '@/features/co-sign/services/co-sign-android-notifications';
import type { CoSignNotificationPermission } from '@/features/co-sign/types/co-sign';

// Chỉ mở cài đặt khi người dùng chọn. Luồng nhận yêu cầu trong app vẫn phục vụ khi chưa cấp quyền.
export function CoSignAndroidNotificationButton() {
    const [result, setResult] = useState<CoSignNotificationPermission>();
    const [pending, setPending] = useState(false);
    if (Platform.OS !== 'android') return null;

    // Hộp thoại quyền xuất hiện sau tương tác, còn quyền bị khóa cần đổi ở hệ điều hành.
    async function enable() {
        if (pending) return;
        if (result === 'blocked') {
            try {
                await Linking.openSettings();
                setResult(undefined);
            } catch {
                setResult('unavailable');
            }
            return;
        }
        setPending(true);
        try {
            setResult(await enableCoSignAndroidNotifications());
        } finally {
            setPending(false);
        }
    }

    return (
        <View className="gap-2">
            {result === 'granted' ? (
                <Text
                    accessibilityLiveRegion="polite"
                    className="text-sm text-muted-foreground"
                >
                    Đã bật thông báo Co-Sign khi KinShield đang mở.
                </Text>
            ) : (
                <Button
                    testID="co-sign-enable-android-notifications"
                    variant="outline"
                    className="h-auto min-h-11 rounded-xl"
                    disabled={pending}
                    onPress={() => void enable()}
                >
                    <Text>
                        {result === 'blocked'
                            ? 'Mở cài đặt thông báo Android'
                            : 'Bật thông báo Android'}
                    </Text>
                </Button>
            )}
            {result === 'unavailable' && (
                <Text
                    accessibilityLiveRegion="polite"
                    className="text-sm text-muted-foreground"
                >
                    Thiết bị chưa thể hiện thông báo Android. Yêu cầu vẫn hiển
                    thị trong app.
                </Text>
            )}
        </View>
    );
}
