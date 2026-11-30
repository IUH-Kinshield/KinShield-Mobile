// Route tổng quan gia đình có chung membership với trang Co-Sign chi tiết.
import { useLocalSearchParams } from 'expo-router';
import { readCoSignRiskParams } from '@/features/co-sign/utils/co-sign-state';
import { FamilyDashboard } from '@/features/family/components/FamilyDashboard';
import { getSessionRevision } from '@/lib/api/client';

// Chỉ nhận hai UUID từ phiên hiện tại. Core xác minh quyền và hiệu lực khi nhận giao dịch.
export default function FamilyHome() {
    const params = useLocalSearchParams();
    return (
        <FamilyDashboard
            {...readCoSignRiskParams(params, getSessionRevision())}
        />
    );
}
