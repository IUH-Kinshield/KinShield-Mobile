// Mở gia đình đã ghép hoặc chọn nơi gửi yêu cầu từ X-Ray theo quyền Core trả về.
import { useState } from 'react';
import { Redirect, useLocalSearchParams, useRouter } from 'expo-router';
import { readCoSignRiskParams } from '@/features/co-sign/utils/co-sign-state';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { ActivityIndicator, View } from 'react-native';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Text } from '@/components/ui/text';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { familyApi } from '@/features/family/api/family-api';
import {
    FamilyIssue,
    FamilyPage,
} from '@/features/family/components/FamilyPage';
import { useFamilyUser } from '@/features/family/hooks/family-context';
import { useFamilyList } from '@/features/family/hooks/use-family';
import type {
    FamilyFormAction,
    FamilySummary,
} from '@/features/family/types/family';
import { familyKeys } from '@/features/family/utils/family-queries';
import { getSessionRevision } from '@/lib/api/client';

// Chờ danh sách của phiên hiện tại trước khi đi thẳng đến form X-Ray.
// Chỉ các gia đình mà người dùng là Cha/Mẹ được nhận cảnh báo để mô phỏng.
// Lối vào Gia đình thông thường vẫn hiển thị đủ vai trò và thao tác ghép cặp.
export function FamilyPicker() {
    const userId = useFamilyUser();
    const client = useQueryClient();
    const router = useRouter();
    const params = useLocalSearchParams();
    const risk = readCoSignRiskParams(params, getSessionRevision());
    const families = useFamilyList(userId);
    const fromXRay = Boolean(risk.riskAssessmentId);
    const familyOptions = fromXRay
        ? families.data?.filter((family) => family.viewerRole === 'PARENT')
        : families.data;
    const [name, setName] = useState('');
    const [code, setCode] = useState('');
    const invitationCode = code.trim();
    const validCode = /^[A-Za-z0-9_-]{43}$/.test(invitationCode);

    // Chỉ điều hướng đến form X-Ray khi vai trò Cha/Mẹ và mã cảnh báo còn thuộc phiên hiện tại.
    function openFamily(family: FamilySummary) {
        const currentRisk = readCoSignRiskParams(params, getSessionRevision());
        if (fromXRay) {
            if (family.viewerRole !== 'PARENT' || !currentRisk.riskAssessmentId)
                return;
            router.push({
                pathname: '/family/[familyId]/co-sign/new',
                params: { familyId: family.id, ...currentRisk },
            });
            return;
        }
        router.push({
            pathname: '/family/[familyId]',
            params: { familyId: family.id },
        });
    }

    const action = useMutation({
        // Core xác định role từ thao tác được phép, không nhận role do client gửi.
        mutationFn: ({ kind, value }: FamilyFormAction) =>
            kind === 'create'
                ? familyApi.create(value)
                : familyApi.accept(value),
        onMutate: getSessionRevision,
        onSuccess: (family, _action, revision) => {
            // Kết quả của màn đã logout không được điều hướng user mới.
            if (revision !== getSessionRevision()) return;
            setCode('');
            setName('');
            void client.invalidateQueries({
                queryKey: familyKeys.list(userId),
            });
            openFamily(family);
        },
        onError: (_error, _action, revision) => {
            if (revision === getSessionRevision()) void families.refetch();
        },
    });

    // Đợi lượt đọc từ Core sau khi vào màn để tránh tự chọn bằng danh sách cache đã cũ.
    if (fromXRay && !families.isError && !families.isFetchedAfterMount) {
        return (
            <FamilyPage>
                <ActivityIndicator accessibilityLabel="Đang kiểm tra gia đình" />
            </FamilyPage>
        );
    }
    if (
        fromXRay &&
        families.isSuccess &&
        familyOptions?.length === 1 &&
        !action.isPending
    ) {
        return (
            <Redirect
                href={{
                    pathname: '/family/[familyId]/co-sign/new',
                    params: { familyId: familyOptions[0].id, ...risk },
                }}
            />
        );
    }

    const showPairing =
        !fromXRay || (families.isSuccess && familyOptions?.length === 0);

    return (
        <FamilyPage>
            <View className="gap-2">
                <Text accessibilityRole="header" className="text-3xl font-bold">
                    {fromXRay
                        ? showPairing
                            ? 'Thiết lập gia đình xác minh'
                            : 'Chọn gia đình xác minh'
                        : 'Gia đình an toàn'}
                </Text>
                <Text className="text-base text-muted-foreground">
                    {fromXRay
                        ? 'Cảnh báo X-Ray sẽ được đính kèm khi bạn kiểm tra giao dịch.'
                        : 'Ghép cặp để người thân xác minh giao dịch mô phỏng khi cần.'}
                </Text>
            </View>
            {families.isPending && (
                <ActivityIndicator accessibilityLabel="Đang tải gia đình" />
            )}
            {families.isError && (
                <FamilyIssue
                    error={families.error}
                    onRetry={families.refetch}
                />
            )}
            {families.isSuccess && familyOptions?.length === 0 && (
                <Text accessibilityLiveRegion="polite">
                    {fromXRay
                        ? 'Chưa có gia đình nào mà bạn là Cha/Mẹ. Hãy tạo gia đình và mời người xác minh.'
                        : 'Chưa có gia đình nào được ghép với tài khoản này.'}
                </Text>
            )}
            {(!fromXRay || families.isSuccess) &&
                familyOptions?.map((family) => (
                    <Button
                        key={family.id}
                        testID={`family-option-${family.id}`}
                        variant="outline"
                        className="h-auto min-h-12 justify-start rounded-2xl bg-card p-4"
                        onPress={() => openFamily(family)}
                    >
                        <View className="min-w-0 flex-1 gap-1">
                            <Text className="text-lg font-bold">
                                {family.name}
                            </Text>
                            {!fromXRay && (
                                <Text className="text-muted-foreground">
                                    {family.viewerRole === 'PARENT'
                                        ? 'Cha mẹ'
                                        : 'Người xác minh'}
                                </Text>
                            )}
                        </View>
                    </Button>
                ))}
            {showPairing && (
                <Card className="rounded-2xl">
                    <CardHeader>
                        <CardTitle>Tạo gia đình</CardTitle>
                    </CardHeader>
                    <CardContent className="gap-3">
                        <Text>Tên gia đình</Text>
                        <Input
                            accessibilityLabel="Tên gia đình"
                            testID="family-name"
                            value={name}
                            onChangeText={setName}
                            placeholder="Ví dụ Gia đình An"
                            maxLength={120}
                            editable={!action.isPending}
                            className="h-auto min-h-12"
                        />
                        <Button
                            testID="family-create"
                            className="h-auto min-h-12"
                            disabled={!name.trim() || action.isPending}
                            onPress={() =>
                                action.mutate({
                                    kind: 'create',
                                    value: name.trim(),
                                })
                            }
                        >
                            <Text>
                                {action.isPending &&
                                action.variables?.kind === 'create'
                                    ? 'Đang tạo...'
                                    : 'Tạo gia đình'}
                            </Text>
                        </Button>
                        {fromXRay && action.error && (
                            <FamilyIssue error={action.error} />
                        )}
                    </CardContent>
                </Card>
            )}
            {!fromXRay && (
                <Card className="rounded-2xl">
                    <CardHeader>
                        <CardTitle>Nhận lời mời</CardTitle>
                    </CardHeader>
                    <CardContent className="gap-3">
                        <Text>Mã mời từ người thân</Text>
                        <Input
                            accessibilityLabel="Mã mời"
                            testID="family-join-code"
                            value={code}
                            onChangeText={setCode}
                            autoCapitalize="none"
                            autoCorrect={false}
                            placeholder="Dán mã mời"
                            editable={!action.isPending}
                            className="h-auto min-h-12"
                        />
                        {invitationCode.length > 0 && !validCode && (
                            <Text accessibilityLiveRegion="polite">
                                Mã mời cần đủ 43 ký tự. Hãy dán toàn bộ mã.
                            </Text>
                        )}
                        <Button
                            testID="family-accept"
                            className="h-auto min-h-12"
                            disabled={!validCode || action.isPending}
                            onPress={() =>
                                action.mutate({
                                    kind: 'accept',
                                    value: invitationCode,
                                })
                            }
                        >
                            <Text>
                                {action.isPending &&
                                action.variables?.kind === 'accept'
                                    ? 'Đang tham gia...'
                                    : 'Tham gia gia đình'}
                            </Text>
                        </Button>
                        {action.error && <FamilyIssue error={action.error} />}
                    </CardContent>
                </Card>
            )}
        </FamilyPage>
    );
}
