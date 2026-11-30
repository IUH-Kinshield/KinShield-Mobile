import { Redirect } from 'expo-router';
import { ActivityIndicator, View } from 'react-native';
import { Button } from '@/components/ui/button';
import {
    Card,
    CardContent,
    CardDescription,
    CardHeader,
    CardTitle,
} from '@/components/ui/card';
import { Text } from '@/components/ui/text';
import { useCallAlerts } from '@/features/call-protection/hooks/use-call-alerts';
import { useCallAlertRealtime } from '@/features/call-protection/hooks/use-call-alert-realtime';
import { canViewCallAlerts } from '@/features/call-protection/utils/call-protection-access';
import { classifyFamilyError } from '@/features/co-sign/utils/co-sign-errors';
import { FamilyIssue, FamilyPage } from '@/features/family/components/FamilyPage';
import {
    useActiveFamily,
    useFamilyUser,
} from '@/features/family/hooks/family-context';

export function CallAlertsScreen() {
    const userId = useFamilyUser();
    const family = useActiveFamily();
    const allowed = canViewCallAlerts(family.viewerRole);
    const query = useCallAlerts(userId, family.id, allowed);
    const denied =
        query.isError &&
        ['missing', 'forbidden', 'unauthorized'].includes(
            classifyFamilyError(query.error).kind,
        );
    useCallAlertRealtime(userId, family.id, allowed && !denied);

    if (!allowed) return <Redirect href="/family" />;

    const alerts = denied
        ? []
        : (query.data?.pages.flatMap((page) => page.items) ?? []);

    return (
        <FamilyPage>
            <Card className="gap-0 rounded-2xl border-border bg-card py-0">
                <CardHeader className="gap-1 px-5 pt-5">
                    <Text className="text-[11px] font-extrabold uppercase tracking-wider text-primary">
                        Lớp 2 · Cảnh báo cuộc gọi SOS
                    </Text>
                    <CardTitle className="text-xl font-bold text-foreground">
                        Hộp thư cảnh báo SOS
                    </CardTitle>
                    <CardDescription className="text-xs leading-5">
                        Chỉ hiển thị mức rủi ro và thời điểm cảnh báo khẩn cấp
                        của cha mẹ — bảo vệ quyền riêng tư nội dung cuộc gọi.
                    </CardDescription>
                </CardHeader>
                <CardContent className="gap-3 px-5 pb-5 pt-4">
                    {query.isPending && (
                        <ActivityIndicator accessibilityLabel="Đang tải cảnh báo" />
                    )}
                    {query.isError && (
                        <FamilyIssue error={query.error} onRetry={query.refetch} />
                    )}
                    {!query.isPending &&
                        !query.isError &&
                        alerts.length === 0 && (
                            <Text className="text-sm text-muted-foreground">
                                Chưa có cảnh báo nào được lưu.
                            </Text>
                        )}
                    {alerts.map((alert) => (
                        <View
                            key={alert.alertId}
                            className="gap-1.5 rounded-xl border border-destructive/30 bg-destructive/10 p-3.5"
                        >
                            <Text className="text-base font-bold text-destructive">
                                Nguy cơ cao · {alert.riskScore}/100
                            </Text>
                            <Text className="text-xs font-medium text-foreground">
                                Giai đoạn thao túng: {alert.stage}/4
                            </Text>
                            <Text className="text-xs text-muted-foreground">
                                {new Date(alert.createdAt).toLocaleString(
                                    'vi-VN',
                                )}
                            </Text>
                        </View>
                    ))}
                    {query.hasNextPage && !denied && (
                        <Button
                            variant="outline"
                            className="h-11 w-full rounded-xl"
                            disabled={query.isFetching}
                            onPress={() => void query.fetchNextPage()}
                        >
                            <Text className="font-bold text-foreground">
                                {query.isFetchingNextPage
                                    ? 'Đang tải...'
                                    : 'Xem thêm cảnh báo'}
                            </Text>
                        </Button>
                    )}
                    {!query.isPending && !denied && (
                        <Button
                            variant="outline"
                            className="h-11 w-full rounded-xl"
                            disabled={query.isFetching}
                            onPress={() => void query.refetch()}
                        >
                            <Text className="font-bold text-foreground">
                                Làm mới cảnh báo
                            </Text>
                        </Button>
                    )}
                </CardContent>
            </Card>
        </FamilyPage>
    );
}
