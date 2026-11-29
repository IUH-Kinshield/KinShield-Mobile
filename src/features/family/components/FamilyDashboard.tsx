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
import { SimulationForm } from '@/features/co-sign/components/SimulationForm';

export function FamilyDashboard() {
    const family = useActiveFamily();
    const router = useRouter();
    const isParent = family.viewerRole === 'PARENT';

    return (
        <FamilyPage>
            <View className="gap-2">
                <Text accessibilityRole="header" className="text-3xl font-bold">
                    {family.name}
                </Text>
                <Text className="text-base text-muted-foreground">
                    {isParent
                        ? 'Vai trò của bạn: Cha Mẹ (PARENT)'
                        : 'Vai trò của bạn: Người bảo vệ (GUARDIAN)'}
                </Text>
            </View>

            {/* Lớp 2: Bảo vệ cuộc gọi / Hộp thư SOS */}
            <Card className="gap-0 rounded-2xl border-border bg-card py-0">
                <CardHeader className="gap-1 px-5 pt-5">
                    <Text className="text-[11px] font-extrabold uppercase tracking-wider text-primary">
                        Lớp 2 · Cảnh báo cuộc gọi
                    </Text>
                    <CardTitle className="text-lg font-bold text-foreground">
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
                <CardContent className="px-5 pb-5 pt-3">
                    <Button
                        className="h-auto min-h-12"
                        onPress={() =>
                            router.push({
                                pathname: isParent
                                    ? '/family/[familyId]/call-monitor'
                                    : '/family/[familyId]/call-alerts',
                                params: { familyId: family.id },
                            })
                        }
                    >
                        <Text>
                            {isParent
                                ? 'Mở Bảo vệ Cuộc gọi (Lớp 2)'
                                : 'Mở Hộp thư Cảnh báo SOS'}
                        </Text>
                    </Button>
                </CardContent>
            </Card>

            {/* Lớp 3: Đồng duyệt giao dịch & Thành viên gia đình */}
            <View className="gap-1 pt-1">
                <Text className="text-[11px] font-extrabold uppercase tracking-wider text-primary">
                    Lớp 3 · Đồng duyệt giao dịch &amp; Thành viên
                </Text>
            </View>
            {isParent && <SimulationForm />}
            <CoSignHistory />
            <FamilyMembership />
        </FamilyPage>
    );
}
