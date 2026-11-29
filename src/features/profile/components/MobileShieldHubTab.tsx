// Tab Khiên bảo vệ trên Mobile: tách rõ 3 lớp độc lập (Lớp 1 X-Ray & Chat, Lớp 2 Giọng nói Cuộc gọi, Lớp 3 Gia đình & Đồng duyệt).
import { Image, Linking, Pressable, View } from 'react-native';
import { Button } from '@/components/ui/button';
import {
    Card,
    CardContent,
    CardDescription,
    CardHeader,
    CardTitle,
} from '@/components/ui/card';
import { Text } from '@/components/ui/text';
import type { FamilySummary } from '@/features/family/types/family';
import { MOBILE_ILLUSTRATIONS } from '@/features/profile/constants/illustrations';
import {
    formatVnd,
    THRESHOLD_OPTIONS_VND,
} from '@/features/profile/utils/profile-extras';
import type {
    EmergencyContact,
    SafetyPreferences,
} from '@/features/profile/types/profile-extras';
import { ChatGuardControlCard } from '@/features/xray/components/ChatGuardControlCard';
import { toast } from '@/lib/toast';

interface MobileShieldHubTabProps {
    preferences: SafetyPreferences;
    emergencyContacts: EmergencyContact[];
    trustedAccountsCount: number;
    primaryFamily: FamilySummary | null;
    onOpenXRay: () => void;
    onOpenCallProtection: () => void;
    onOpenFamily: () => void;
    onOpenContacts: () => void;
    onUpdatePreferences: (patch: Partial<SafetyPreferences>) => void;
}

export function MobileShieldHubTab({
    preferences,
    emergencyContacts,
    trustedAccountsCount,
    primaryFamily,
    onOpenXRay,
    onOpenCallProtection,
    onOpenFamily,
    onOpenContacts,
    onUpdatePreferences,
}: MobileShieldHubTabProps) {
    const bodyClass = preferences.largeTextMode ? 'text-base' : 'text-sm';
    const primaryContact = emergencyContacts[0] ?? null;

    const handleQuickCallFamily = () => {
        if (!primaryContact) {
            onOpenContacts();
            toast.info('Hãy thêm số người thân để gọi xác minh 1 chạm.');
            return;
        }
        void Linking.openURL(`tel:${primaryContact.phone}`);
    };

    const handleSelectThreshold = (amount: number) => {
        onUpdatePreferences({ coSignThresholdVnd: amount });
        toast.success(`Đã đặt ngưỡng hỏi ý người thân: ${formatVnd(amount)}`);
    };

    const layer2CtaLabel = !primaryFamily
        ? 'Tạo gia đình để bật Bảo vệ Cuộc gọi'
        : primaryFamily.viewerRole === 'PARENT'
          ? 'Mở Bảo vệ Cuộc gọi trực tiếp'
          : 'Mở Hộp thư Cảnh báo SOS';

    const layer2StatusLabel = !primaryFamily
        ? 'Chưa có gia đình'
        : primaryFamily.viewerRole === 'PARENT'
          ? 'Cha Mẹ · Sẵn sàng'
          : 'Người bảo vệ · SOS';

    return (
        <View className="gap-4">
            {/* ==================== LỚP 1: SOI VẬT CHỨNG & CHAT ==================== */}
            <Card className="gap-0 rounded-2xl border-border bg-card py-0">
                <CardHeader className="gap-1 px-5 pt-5">
                    <View className="flex-row items-center justify-between gap-2">
                        <Text className="text-[11px] font-extrabold uppercase tracking-wider text-primary">
                            Lớp 1 · Soi vật chứng &amp; tin nhắn
                        </Text>
                        <View className="rounded-md bg-success px-2 py-0.5">
                            <Text className="text-[11px] font-semibold text-success-foreground">
                                Sẵn sàng
                            </Text>
                        </View>
                    </View>
                    <View className="mt-1 flex-row items-center gap-3">
                        <Image
                            source={MOBILE_ILLUSTRATIONS.layerXray}
                            className="size-14 rounded-xl bg-secondary"
                            resizeMode="cover"
                            accessibilityLabel="Minh họa Lớp 1 Soi 1 chạm X-Ray"
                        />
                        <View className="flex-1 gap-0.5">
                            <CardTitle className="text-base font-bold text-foreground">
                                Soi 1 chạm X-Ray
                            </CardTitle>
                            <CardDescription className="text-xs leading-4">
                                Chụp ảnh bill, quét mã VietQR, dán đường dẫn
                                hoặc chia sẻ tin nhắn từ Zalo để AI phát hiện
                                lừa đảo.
                            </CardDescription>
                        </View>
                    </View>
                </CardHeader>

                <CardContent className="gap-3 px-5 pb-5 pt-4">
                    <Button
                        className="h-11 w-full rounded-xl"
                        onPress={onOpenXRay}
                    >
                        <Text className="font-bold text-primary-foreground">
                            Mở Soi 1 chạm X-Ray
                        </Text>
                    </Button>
                </CardContent>
            </Card>

            {/* Công cụ hỗ trợ Lớp 1 trên Android (NotificationListener Zalo/SMS + Nút Khiên nổi) */}
            <ChatGuardControlCard />

            {/* ==================== LỚP 2: CAN THIỆP GIỌNG NÓI CUỘC GỌI ==================== */}
            <Card className="gap-0 rounded-2xl border-border bg-card py-0">
                <CardHeader className="gap-1 px-5 pt-5">
                    <View className="flex-row items-center justify-between gap-2">
                        <Text className="text-[11px] font-extrabold uppercase tracking-wider text-primary">
                            Lớp 2 · Cảnh báo cuộc gọi bằng giọng nói
                        </Text>
                        <View className="rounded-md bg-secondary px-2 py-0.5">
                            <Text className="text-[11px] font-semibold text-secondary-foreground">
                                {layer2StatusLabel}
                            </Text>
                        </View>
                    </View>
                    <View className="mt-1 flex-row items-center gap-3">
                        <Image
                            source={MOBILE_ILLUSTRATIONS.layerVoice}
                            className="size-14 rounded-xl bg-secondary"
                            resizeMode="cover"
                            accessibilityLabel="Minh họa Lớp 2 Bảo vệ cuộc gọi"
                        />
                        <View className="flex-1 gap-0.5">
                            <CardTitle className="text-base font-bold text-foreground">
                                Can thiệp giọng nói Voice AI
                            </CardTitle>
                            <CardDescription className="text-xs leading-4">
                                Nghe lời thoại qua loa ngoài, chấm 6 dấu hiệu
                                thao túng và tự cất giọng nữ tiếng Việt cảnh báo
                                khi nguy hiểm.
                            </CardDescription>
                        </View>
                    </View>
                </CardHeader>

                <CardContent className="gap-3 px-5 pb-5 pt-4">
                    <Button
                        className="h-11 w-full rounded-xl"
                        onPress={onOpenCallProtection}
                    >
                        <Text className="font-bold text-primary-foreground">
                            {layer2CtaLabel}
                        </Text>
                    </Button>

                    {(
                        [
                            {
                                key: 'voiceAlertsEnabled' as const,
                                title: 'Tự phát loa cảnh báo giọng nói tiếng Việt',
                                desc: 'Tự động đọc lời nhắc bình tĩnh khi phiên nghe cuộc gọi phát hiện rủi ro cao (≥ 75đ)',
                                value: preferences.voiceAlertsEnabled,
                            },
                            {
                                key: 'blockOtpInCalls' as const,
                                title: 'Chặn nhắc đọc 6 số OTP khi nghe máy',
                                desc: 'Cảnh báo mạnh nếu người lạ hỏi mã xác thực ngân hàng',
                                value: preferences.blockOtpInCalls,
                            },
                        ] as const
                    ).map((item) => (
                        <Pressable
                            key={item.key}
                            onPress={() =>
                                onUpdatePreferences({
                                    [item.key]: !item.value,
                                })
                            }
                            className={`flex-row items-center justify-between gap-3 rounded-xl border px-4 py-3 ${
                                item.value
                                    ? 'border-primary/40 bg-accent/60'
                                    : 'border-border bg-background'
                            }`}
                        >
                            <View className="flex-1 gap-0.5">
                                <Text
                                    className={`font-bold text-foreground ${bodyClass}`}
                                >
                                    {item.title}
                                </Text>
                                <Text className="text-xs leading-4 text-muted-foreground">
                                    {item.desc}
                                </Text>
                            </View>
                            <View
                                className={`rounded-md px-2.5 py-1 ${
                                    item.value ? 'bg-primary' : 'bg-secondary'
                                }`}
                            >
                                <Text
                                    className={`text-[11px] font-bold ${
                                        item.value
                                            ? 'text-primary-foreground'
                                            : 'text-muted-foreground'
                                    }`}
                                >
                                    {item.value ? 'ĐANG BẬT' : 'TẮT'}
                                </Text>
                            </View>
                        </Pressable>
                    ))}
                </CardContent>
            </Card>

            {/* ==================== LỚP 3: VÒNG TRÒN GIA ĐÌNH & ĐỒNG DUYỆT ==================== */}
            <Card className="gap-0 rounded-2xl border-border bg-card py-0">
                <CardHeader className="gap-1 px-5 pt-5">
                    <View className="flex-row items-center justify-between gap-2">
                        <Text className="text-[11px] font-extrabold uppercase tracking-wider text-primary">
                            Lớp 3 · Vòng tròn Gia đình &amp; Đồng duyệt
                        </Text>
                        <View className="rounded-md bg-secondary px-2 py-0.5">
                            <Text className="text-[11px] font-semibold text-secondary-foreground">
                                {emergencyContacts.length} số ·{' '}
                                {trustedAccountsCount} STK
                            </Text>
                        </View>
                    </View>
                    <View className="mt-1 flex-row items-center gap-3">
                        <Image
                            source={MOBILE_ILLUSTRATIONS.layerCosign}
                            className="size-14 rounded-xl bg-secondary"
                            resizeMode="cover"
                            accessibilityLabel="Minh họa Lớp 3 Vòng tròn Gia đình"
                        />
                        <View className="flex-1 gap-0.5">
                            <CardTitle className="text-base font-bold text-foreground">
                                Người thân đồng duyệt giao dịch
                            </CardTitle>
                            <CardDescription className="text-xs leading-4">
                                Ghép đôi cha mẹ với người bảo vệ, khóa tạm và
                                hỏi ý con cháu trước các khoản chuyển tiền lớn.
                            </CardDescription>
                        </View>
                    </View>
                </CardHeader>

                <CardContent className="gap-3 px-5 pb-5 pt-4">
                    <Button
                        variant="outline"
                        className="h-11 w-full rounded-xl"
                        onPress={onOpenFamily}
                    >
                        <Text className="font-bold text-foreground">
                            Mở Vòng tròn Gia đình &amp; Đồng duyệt
                        </Text>
                    </Button>

                    <Pressable
                        onPress={() =>
                            onUpdatePreferences({
                                coSignAlertEnabled:
                                    !preferences.coSignAlertEnabled,
                            })
                        }
                        className={`flex-row items-center justify-between gap-3 rounded-xl border px-4 py-3 ${
                            preferences.coSignAlertEnabled
                                ? 'border-primary/40 bg-accent/60'
                                : 'border-border bg-background'
                        }`}
                    >
                        <View className="flex-1 gap-0.5">
                            <Text
                                className={`font-bold text-foreground ${bodyClass}`}
                            >
                                Nhắc hỏi ý người thân khi chuyển tiền lớn
                            </Text>
                            <Text className="text-xs leading-4 text-muted-foreground">
                                Tự động nhắc đồng duyệt từ{' '}
                                {formatVnd(preferences.coSignThresholdVnd)} trở
                                lên
                            </Text>
                        </View>
                        <View
                            className={`rounded-md px-2.5 py-1 ${
                                preferences.coSignAlertEnabled
                                    ? 'bg-primary'
                                    : 'bg-secondary'
                            }`}
                        >
                            <Text
                                className={`text-[11px] font-bold ${
                                    preferences.coSignAlertEnabled
                                        ? 'text-primary-foreground'
                                        : 'text-muted-foreground'
                                }`}
                            >
                                {preferences.coSignAlertEnabled
                                    ? 'ĐANG BẬT'
                                    : 'TẮT'}
                            </Text>
                        </View>
                    </Pressable>

                    <View className="gap-2 pt-1">
                        <Text className="text-xs font-bold text-foreground">
                            Ngưỡng giao dịch cần hỏi ý con:{' '}
                            <Text className="text-primary">
                                {formatVnd(preferences.coSignThresholdVnd)}
                            </Text>
                        </Text>
                        <View className="flex-row flex-wrap gap-2">
                            {THRESHOLD_OPTIONS_VND.map((amount) => {
                                const selected =
                                    preferences.coSignThresholdVnd === amount;
                                return (
                                    <Button
                                        key={amount}
                                        size="sm"
                                        variant={
                                            selected ? 'default' : 'outline'
                                        }
                                        className="rounded-lg"
                                        onPress={() =>
                                            handleSelectThreshold(amount)
                                        }
                                    >
                                        <Text
                                            className={`text-xs font-bold ${
                                                selected
                                                    ? 'text-primary-foreground'
                                                    : 'text-foreground'
                                            }`}
                                        >
                                            {formatVnd(amount)}
                                        </Text>
                                    </Button>
                                );
                            })}
                        </View>
                    </View>
                </CardContent>
            </Card>

            {/* Gọi nhanh xác minh người thân */}
            <Card className="gap-0 rounded-2xl border-border bg-card py-0">
                <CardContent className="gap-3 px-5 py-5">
                    <View className="gap-0.5">
                        <Text className="text-base font-bold text-foreground">
                            Nghi ngờ cuộc gọi lạ? Gọi xác minh ngay!
                        </Text>
                        <Text className="text-xs leading-5 text-muted-foreground">
                            {primaryContact
                                ? `Liên hệ ưu tiên: ${primaryContact.name} (${primaryContact.relation}) — ${primaryContact.phone}`
                                : 'Chưa lưu số người thân khẩn cấp. Thêm ngay để gọi chỉ với 1 chạm.'}
                        </Text>
                    </View>
                    <Button
                        variant={primaryContact ? 'default' : 'outline'}
                        className="h-11 w-full rounded-xl"
                        onPress={handleQuickCallFamily}
                    >
                        <Text
                            className={`font-bold ${
                                primaryContact
                                    ? 'text-primary-foreground'
                                    : 'text-foreground'
                            }`}
                        >
                            {primaryContact
                                ? `Gọi ${primaryContact.name} ngay`
                                : 'Thêm số khẩn cấp trong Danh bạ'}
                        </Text>
                    </Button>
                </CardContent>
            </Card>
        </View>
    );
}
