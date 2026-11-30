// Hook React Query gửi yêu cầu soi Lớp 1 X-Ray lên KinShield-Core.
import { useMutation } from '@tanstack/react-query';
import { xrayApi } from '@/features/xray/api/xray-api';
import type { XRayAnalyzeRequest } from '@/features/xray/types/xray';
import { getSessionRevision } from '@/lib/api/client';

// Gắn phiên lúc bắt đầu soi để kết quả đến sau đổi tài khoản không được chuyển vào Co-Sign.
export function useAnalyzeXRay() {
    return useMutation({
        mutationFn: async (payload: XRayAnalyzeRequest) => {
            const sessionRevision = getSessionRevision();
            const result = await xrayApi.analyze(payload);
            return { result, sessionRevision };
        },
    });
}
