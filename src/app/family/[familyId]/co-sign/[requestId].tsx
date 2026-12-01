// Chuyển request ID đã kiểm tra định dạng vào màn chi tiết.
import { Redirect, useLocalSearchParams } from 'expo-router';
import { CoSignDetailScreen } from '@/features/co-sign/components/CoSignDetailScreen';
import { isUuid } from '@/features/co-sign/utils/co-sign-state';

// Route chọn màn và giữ nhận diện cảnh báo cũ cho liên kết X-Ray đã mở trước khi cập nhật app.
export default function CoSignDetailRoute() {
    const { requestId, riskNotApplied, xrayNotApplied } = useLocalSearchParams<{
        requestId: string;
        riskNotApplied?: string;
        xrayNotApplied?: string;
    }>();
    return isUuid(requestId) ? (
        <CoSignDetailScreen
            key={requestId}
            requestId={requestId}
            riskNotApplied={riskNotApplied === '1' || xrayNotApplied === '1'}
        />
    ) : (
        <Redirect href="/family" />
    );
}
