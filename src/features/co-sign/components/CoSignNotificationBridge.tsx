// Hiện thông báo hệ thống Android hoặc toast trong app cho Máy Con khi socket nhận yêu cầu mới.
import { Fragment, useCallback, useEffect } from 'react';
import { usePathname, useRouter } from 'expo-router';
import { AppState } from 'react-native';
import { CoSignNotificationCard } from '@/features/co-sign/components/CoSignNotificationCard';
import { useCoSignRealtime } from '@/features/co-sign/hooks/use-co-sign-realtime';
import {
    dismissCoSignAndroidNotifications,
    listenForCoSignAndroidNotifications,
    showCoSignAndroidNotification,
} from '@/features/co-sign/services/co-sign-android-notifications';
import { useFamilyList } from '@/features/family/hooks/use-family';
import { useCurrentUser } from '@/hooks/use-auth';
import { getSessionRevision, subscribeSessionRevision } from '@/lib/api/client';
import { isUnauthorizedProfileError } from '@/lib/profile-state';
import { showCustomToast, toast } from '@/lib/toast';
import type { CoSignNotificationFamilyProps } from '@/features/co-sign/types/co-sign';

// Mỗi gia đình được xác minh đi qua một socket. Toast chỉ mang đường dẫn, dữ liệu do GET trả về.
function FamilyNotification({
    userId,
    familyId,
}: CoSignNotificationFamilyProps) {
    const router = useRouter();
    const toastId = `co-sign:${userId}:${familyId}`;

    // Ưu tiên Android đã cấp quyền. Toast phục vụ nền tảng khác hoặc khi kênh Android bị tắt.
    const showRequest = useCallback(
        async (requestId: string) => {
            const revision = getSessionRevision();
            if (
                await showCoSignAndroidNotification(
                    userId,
                    { familyId, requestId },
                    revision,
                )
            )
                return;
            if (
                revision !== getSessionRevision() ||
                (AppState.currentState !== 'active' &&
                    AppState.currentState !== null)
            )
                return;
            // Kiểm tra phiên trước khi đóng toast và mở màn sẽ xác minh quyền qua Core.
            function openRequest() {
                if (revision !== getSessionRevision()) return;
                toast.dismiss(toastId);
                router.push({
                    pathname: '/family/[familyId]/co-sign/[requestId]',
                    params: { familyId, requestId },
                });
            }
            showCustomToast(
                <CoSignNotificationCard onOpen={openRequest} />,
                toastId,
                8_000,
            );
        },
        [familyId, router, toastId, userId],
    );

    useCoSignRealtime(userId, familyId, true, showRequest);

    // Dọn toast khi mất quyền hoặc đổi tài khoản, kể cả trước khi React gỡ màn.
    useEffect(() => {
        // Chỉ dọn thông báo của gia đình này, giữ toast của tính năng khác.
        const dismiss = () => {
            toast.dismiss(toastId);
        };
        const unsubscribe = subscribeSessionRevision(dismiss);
        return () => {
            unsubscribe();
            dismiss();
        };
    }, [toastId]);
    return null;
}

// Dùng danh sách membership hiện tại của Core, chỉ đăng ký vai trò Máy Con.
function AccountNotifications({
    userId,
}: Pick<CoSignNotificationFamilyProps, 'userId'>) {
    const families = useFamilyList(userId);
    const router = useRouter();

    // Phản hồi Android chỉ chọn route. Quyền và deadline được đọc lại từ Core ở màn chi tiết.
    useEffect(() => {
        const stop = listenForCoSignAndroidNotifications(userId, (params) => {
            router.push({
                pathname: '/family/[familyId]/co-sign/[requestId]',
                params,
            });
        });
        const unsubscribe = subscribeSessionRevision(() => {
            stop();
            void dismissCoSignAndroidNotifications(userId);
        });
        return () => {
            unsubscribe();
            stop();
        };
    }, [router, userId]);

    return (
        <Fragment>
            {families.data?.map((family) =>
                family.viewerRole === 'GUARDIAN' ? (
                    <FamilyNotification
                        key={family.id}
                        userId={userId}
                        familyId={family.id}
                    />
                ) : null,
            )}
        </Fragment>
    );
}

// Chia sẻ query hồ sơ, không hiện toast lỗi auth từ observer của thông báo.
function SignedInNotifications() {
    const user = useCurrentUser(false);
    if (!user.data || isUnauthorizedProfileError(user.error)) return null;
    return <AccountNotifications key={user.data.id} userId={user.data.id} />;
}

// Mở subscription trên các màn đã vào app, sau khi route khởi động hoặc đăng nhập hoàn tất.
export function CoSignNotificationBridge() {
    const pathname = usePathname();
    if (
        pathname === '/' ||
        pathname === '/auth' ||
        pathname.startsWith('/auth/')
    )
        return null;
    return <SignedInNotifications />;
}
