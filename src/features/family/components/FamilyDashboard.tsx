// Trang gia đình tách rõ 2 phần: Lớp 2 (Bảo vệ cuộc gọi / SOS) và Lớp 3 (Đồng duyệt giao dịch & Thành viên).
import { View } from 'react-native';
import { useRouter } from 'expo-router';
import { Button } from '@/components/ui/button';
import {
    Card,
    CardContent,
    CardDescription,
    CardHeader,
    CardTitle,
} from '@/components/ui/card';
import { Text } from '@/components/ui/text';
import { FamilyPage } from '@/features/family/components/FamilyPage';
import { FamilyMembership } from '@/features/family/components/FamilyMembership';
import { useActiveFamily } from '@/features/family/hooks/family-context';
import { CoSignHistory } from '@/features/co-sign/components/CoSignHistory';
import { CoSignAndroidNotificationButton } from '@/features/co-sign/components/CoSignAndroidNotificationButton';
import { SimulationForm } from '@/features/co-sign/components/SimulationForm';
import type { CoSignRiskRouteParams } from '@/features/co-sign/types/co-sign';

// Chỉ Cha/Mẹ thấy form có thể gửi giao dịch cùng tham chiếu cảnh báo.
export function FamilyDashboard(risk: CoSignRiskRouteParams) {
    const family = useActiveFamily();
    const router = useRouter();
    const isParent = family.viewerRole === 'PARENT';

    return (
        <FamilyPage>
            <View className="gap-2">
                <View className="self-start rounded-md bg-secondary px-2.5 py-1">
                    <Text className="text-[11px] font-semibold text-secondary-foreground">
                        {isParent
                            ? 'Vai trò: Cha Mẹ (Người được bảo vệ)'
                            : 'Vai trò: Người bảo vệ gia đình'}
                    </Text>
                </View>
                <Text
                    accessibilityRole="header"
                    className="text-2xl font-bold text-foreground"
                >
                    {family.name}
                </Text>
            </View>

            {/* Lớp 2: Bảo vệ cuộc gọi / Hộp thư SOS */}
            <Card className="gap-0 rounded-2xl border-border bg-card py-0">
                <CardHeader className="gap-1 px-5 pt-5">
                    <View className="flex-row items-center justify-between gap-2">
                        <Text className="text-[11px] font-extrabold uppercase tracking-wider text-primary">
                            Lớp 2 · Cảnh báo cuộc gọi
                        </Text>
                        <View className="rounded-md bg-secondary px-2 py-0.5">
                            <Text className="text-[11px] font-semibold text-secondary-foreground">
                                {isParent ? 'Voice AI' : 'Hộp thư SOS'}
                            </Text>
                        </View>
                    </View>
                    <CardTitle className="text-base font-bold text-foreground">
                        {isParent
                            ? 'Bảo vệ cuộc gọi trực tiếp'
                            : 'Hộp thư cảnh báo SOS'}
                    </CardTitle>
                    <CardDescription className="text-xs leading-4">
                        {isParent
                            ? 'Mở phiên nghe qua loa ngoài để AI chấm rủi ro và tự phát giọng nữ tiếng Việt cảnh báo.'
                            : 'Nhận cảnh báo khẩn cấp realtime khi cha mẹ gặp cuộc gọi nghi lừa đảo nguy cơ cao.'}
                    </CardDescription>
                </CardHeader>
                <CardContent className="px-5 pb-5 pt-4">
                    <Button
                        className="h-11 w-full rounded-xl"
                        onPress={() =>
                            router.push({
                                pathname: isParent
                                    ? '/family/[familyId]/call-monitor'
                                    : '/family/[familyId]/call-alerts',
                                params: { familyId: family.id },
                            })
                        }
                    >
                        <Text className="font-bold text-primary-foreground">
                            {isParent
                                ? 'Mở Bảo vệ Cuộc gọi trực tiếp'
                                : 'Mở Hộp thư Cảnh báo SOS'}
                        </Text>
                    </Button>
                </CardContent>
            </Card>

            {/* Lớp 3: Đồng duyệt giao dịch & Thành viên gia đình */}
            {isParent && (
                <SimulationForm
                    key={risk.riskAssessmentId ?? 'manual'}
                    {...risk}
                />
            )}
            {!isParent && <CoSignAndroidNotificationButton />}
            <CoSignHistory />
            <FamilyMembership />
        </FamilyPage>
    );
}
