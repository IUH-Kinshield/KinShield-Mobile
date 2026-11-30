// Hiển thị thông báo xác minh trong app, chỉ chuyển yêu cầu mở màn chi tiết cho caller.
import { Image, View } from 'react-native';
import { Button } from '@/components/ui/button';
import { Text } from '@/components/ui/text';
import type { CoSignNotificationCardProps } from '@/features/co-sign/types/co-sign';

// Dùng minh họa và màu của lớp Co-Sign. Số tiền và nội dung chỉ xuất hiện trong màn chi tiết.
export function CoSignNotificationCard({
    onOpen,
}: CoSignNotificationCardProps) {
    return (
        <View className="mx-4 overflow-hidden rounded-2xl border border-primary/25 bg-card shadow-lg shadow-foreground/10">
            <View className="h-1 bg-primary" />
            <View className="gap-3 p-3.5">
                <View className="flex-row items-center gap-3">
                    <Image
                        source={require('@/assets/illustrations/layer-cosign.jpg')}
                        className="size-14 shrink-0 rounded-xl bg-accent"
                        accessible={false}
                        resizeMode="cover"
                    />
                    <View className="min-w-0 flex-1 gap-1">
                        <Text
                            accessibilityLiveRegion="polite"
                            className="text-base font-bold leading-5"
                        >
                            Có yêu cầu xác minh giao dịch
                        </Text>
                        <Text className="text-sm leading-5 text-muted-foreground">
                            Người thân đang chờ bạn xác minh.
                        </Text>
                    </View>
                </View>
                <Button
                    testID="co-sign-open-notification"
                    className="h-auto min-h-11 self-end rounded-xl px-4"
                    onPress={onOpen}
                >
                    <Text className="font-semibold">Mở yêu cầu</Text>
                </Button>
            </View>
        </View>
    );
}
