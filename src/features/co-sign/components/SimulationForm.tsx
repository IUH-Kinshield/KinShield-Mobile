// Cha mẹ nhập thông tin demo. Retry giữ cả idempotency key lẫn nội dung đã gửi.
import { useRef, useState } from 'react';
import { useRouter } from 'expo-router';
import { useQueryClient } from '@tanstack/react-query';
import { randomUUID } from 'expo-crypto';
import { Button } from '@/components/ui/button';
import {
    Card,
    CardContent,
    CardDescription,
    CardHeader,
    CardTitle,
} from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Text } from '@/components/ui/text';
import { coSignApi } from '@/features/co-sign/api/co-sign-api';
import { coSignKeys } from '@/features/co-sign/utils/co-sign-queries';
import {
    makeSimulationAttempt,
    newerDetail,
    parseVnd,
} from '@/features/co-sign/utils/co-sign-state';
import {
    classifyFamilyError,
    isUncertainError,
} from '@/features/co-sign/utils/co-sign-errors';
import { FamilyIssue } from '@/features/family/components/FamilyPage';
import {
    useActiveFamily,
    useFamilyUser,
} from '@/features/family/hooks/family-context';
import type {
    CoSignDetail,
    CoSignRiskRouteParams,
    SimulationAttempt,
    TimedCoSign,
} from '@/features/co-sign/types/co-sign';
import { getSessionRevision } from '@/lib/api/client';

// Chuyển tham chiếu cảnh báo cùng giao dịch để Core quyết định điều kiện giữ.
// Khi mất phản hồi, giữ nguyên giao dịch và mã cho lần thử lại.
export function SimulationForm({
    riskAssessmentId,
    riskRecipientRef,
    riskSessionRevision,
}: CoSignRiskRouteParams) {
    const userId = useFamilyUser();
    const family = useActiveFamily();
    const client = useQueryClient();
    const router = useRouter();
    const [amountText, setAmount] = useState('');
    const [recipient, setRecipient] = useState(
        riskRecipientRef ? 'Người nhận từ VietQR' : '',
    );
    const [unconfirmed, setUnconfirmed] = useState<SimulationAttempt | null>(
        null,
    );
    const [pending, setPending] = useState(false);
    const [error, setError] = useState<unknown>(null);
    const sending = useRef(false);
    const amount = parseVnd(amountText, 1, 2_147_483_647);
    const guardianRequired =
        classifyFamilyError(error).kind === 'guardian-required';

    // Bỏ cả liên kết VietQR khi đổi người nhận hoặc sau khi Core chốt kết quả tạo.
    function detachRisk() {
        router.setParams({
            riskAssessmentId: undefined,
            riskRecipientRef: undefined,
            riskSessionRevision: undefined,
        });
    }

    // Dùng cùng attempt khi Core có thể đã commit. Khi Core trả kết quả, bỏ mã khỏi form
    // để lần tạo mới không tự gửi lại bằng chứng của giao dịch trước.
    async function submit() {
        const revision = getSessionRevision();
        if (
            sending.current ||
            amount === null ||
            !recipient.trim() ||
            (riskAssessmentId && riskSessionRevision !== String(revision)) ||
            family.viewerRole !== 'PARENT'
        )
            return;
        const attempt =
            unconfirmed ??
            makeSimulationAttempt(amount, recipient, randomUUID, {
                riskAssessmentId,
                riskRecipientRef,
            });
        sending.current = true;
        setPending(true);
        setError(null);
        try {
            const result = await coSignApi.create(family.id, attempt);
            if (revision !== getSessionRevision()) return;
            const requestId = result.snapshot.id;
            client.setQueryData<TimedCoSign<CoSignDetail>>(
                coSignKeys.detail(userId, family.id, requestId),
                (current) => newerDetail(current, result),
            );
            void client.invalidateQueries({
                queryKey: coSignKeys.list(userId, family.id),
            });
            setUnconfirmed(null);
            setAmount('');
            setRecipient('');
            // Dựa vào lý do thực tế từ Core để báo cảnh báo hết hiệu lực hoặc sai phạm vi.
            const submittedWithRisk = Boolean(
                attempt.transfer.riskAssessmentId,
            );
            const xrayNotApplied =
                submittedWithRisk &&
                !result.snapshot.reasonCodes.includes('HIGH_RISK');
            if (submittedWithRisk) detachRisk();
            router.push({
                pathname: '/family/[familyId]/co-sign/[requestId]',
                params: {
                    familyId: family.id,
                    requestId,
                    ...(xrayNotApplied ? { xrayNotApplied: '1' } : {}),
                },
            });
        } catch (failure) {
            if (revision !== getSessionRevision()) return;
            // Một lỗi xác thực sau timeout vẫn chưa chứng minh lần gửi trước đã bị từ chối.
            // Khi cần ghép Guardian, mã có thể đã gắn với giao dịch. Giữ đúng mã và key để thử lại.
            const needsGuardian =
                Boolean(attempt.transfer.riskAssessmentId) &&
                classifyFamilyError(failure).kind === 'guardian-required';
            setUnconfirmed(
                isUncertainError(failure) || unconfirmed || needsGuardian
                    ? attempt
                    : null,
            );
            setError(failure);
        } finally {
            sending.current = false;
            setPending(false);
        }
    }

    return (
        <Card className="gap-0 rounded-2xl border-border bg-card py-0">
            <CardHeader className="gap-1 px-5 pt-5">
                <Text className="text-[11px] font-extrabold uppercase tracking-wider text-primary">
                    Lớp 3 · Đồng duyệt giao dịch 180s
                </Text>
                <CardTitle className="text-base font-bold text-foreground">
                    Tạo giao dịch mô phỏng
                </CardTitle>
                <CardDescription className="text-xs leading-4">
                    Mô phỏng bước chuyển tiền đi qua khiên đồng duyệt 180 giây —
                    không chuyển tiền thật.
                </CardDescription>
            </CardHeader>
            <CardContent className="gap-3 px-5 pb-5 pt-4">
                {riskAssessmentId && (
                    <Text className="text-xs font-semibold text-primary">
                        Đã đính kèm cảnh báo để Core kiểm tra khi bạn gửi giao
                        dịch.
                    </Text>
                )}
                <Text className="text-xs font-semibold text-muted-foreground">
                    Số tiền (đồng)
                </Text>
                <Input
                    accessibilityLabel="Số tiền mô phỏng theo đồng"
                    testID="co-sign-amount"
                    placeholder="Ví dụ 5000000"
                    className="h-11 rounded-xl"
                    keyboardType="number-pad"
                    value={amountText}
                    onChangeText={setAmount}
                    editable={!pending && !unconfirmed}
                />
                <Text className="text-xs font-semibold text-muted-foreground">
                    Tên người nhận mô phỏng
                </Text>
                <Input
                    accessibilityLabel="Tên người nhận mô phỏng"
                    testID="co-sign-recipient"
                    placeholder="Ví dụ Cửa hàng demo"
                    className="h-11 rounded-xl"
                    maxLength={80}
                    value={recipient}
                    onChangeText={setRecipient}
                    editable={!riskRecipientRef && !pending && !unconfirmed}
                />
                {riskRecipientRef && (
                    <Button
                        variant="outline"
                        disabled={
                            pending || Boolean(unconfirmed && !guardianRequired)
                        }
                        onPress={detachRisk}
                    >
                        <Text>Đổi người nhận</Text>
                    </Button>
                )}
                {amountText.length > 0 && amount === null && (
                    <Text
                        accessibilityLiveRegion="polite"
                        className="text-xs text-destructive"
                    >
                        Nhập số nguyên từ 1 đến 2.147.483.647 đồng.
                    </Text>
                )}
                {Boolean(error) && <FamilyIssue error={error} />}
                {unconfirmed && !guardianRequired && (
                    <Text
                        accessibilityLiveRegion="polite"
                        className="text-xs text-muted-foreground"
                    >
                        Chưa nhận được xác nhận. Thử lại sẽ dùng đúng giao dịch
                        vừa gửi.
                    </Text>
                )}
                <Button
                    className="h-11 w-full rounded-xl"
                    testID="co-sign-create"
                    disabled={pending || amount === null || !recipient.trim()}
                    onPress={() => void submit()}
                >
                    <Text className="font-bold text-primary-foreground">
                        {pending
                            ? 'Đang gửi...'
                            : unconfirmed
                              ? 'Thử lại giao dịch này'
                              : 'Kiểm tra giao dịch'}
                    </Text>
                </Button>
            </CardContent>
        </Card>
    );
}
