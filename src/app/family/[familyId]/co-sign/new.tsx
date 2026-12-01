// Lối vào từ X-Ray và Bảo vệ cuộc gọi, theo quyền gia đình Core đã xác nhận.
import { Redirect, useLocalSearchParams, useRouter } from 'expo-router';
import { View } from 'react-native';
import { Button } from '@/components/ui/button';
import { Text } from '@/components/ui/text';
import { SimulationForm } from '@/features/co-sign/components/SimulationForm';
import { readCoSignRiskParams } from '@/features/co-sign/utils/co-sign-state';
import { FamilyPage } from '@/features/family/components/FamilyPage';
import { useActiveFamily } from '@/features/family/hooks/family-context';
import { getSessionRevision } from '@/lib/api/client';

// Hiện form trong đúng gia đình đã chọn, với lối ghép người xác minh khi cần.
export default function NewCoSignRoute() {
    const family = useActiveFamily();
    const params = useLocalSearchParams();
    const router = useRouter();
    // Chỉ Cha/Mẹ trong gia đình này được mở form gửi giao dịch.
    if (family.viewerRole !== 'PARENT') return <Redirect href="/family" />;

    const risk = readCoSignRiskParams(params, getSessionRevision());
    // Nguồn chỉ dùng để hiển thị. Core vẫn xác thực tham chiếu cảnh báo khi gửi.
    const handoffSource = params.source === 'call' ? 'call' : 'xray';
    const hasGuardian = family.members.some(
        (member) => member.role === 'GUARDIAN',
    );

    return (
        <FamilyPage>
            <View className="gap-1 px-1">
                <Text className="text-xs font-bold text-primary">
                    Gia đình xác minh
                </Text>
                <Text accessibilityRole="header" className="text-2xl font-bold">
                    {family.name}
                </Text>
            </View>
            {!hasGuardian && (
                <View className="gap-3 rounded-xl bg-warning p-4">
                    <Text className="text-sm font-medium text-warning-foreground">
                        Gia đình cần có người xác minh để nhận yêu cầu.
                    </Text>
                    <Button
                        variant="outline"
                        className="h-auto min-h-12 rounded-xl"
                        onPress={() =>
                            router.push({
                                pathname: '/family/[familyId]',
                                params: { familyId: family.id },
                            })
                        }
                    >
                        <Text>Mở gia đình để mời người xác minh</Text>
                    </Button>
                </View>
            )}
            <SimulationForm {...risk} handoffSource={handoffSource} />
        </FamilyPage>
    );
}
