// Chuẩn bị dữ liệu tối thiểu để mở Co-Sign từ kết quả X-Ray của phiên hiện tại.
import { readCoSignRiskParams } from '@/features/co-sign/utils/co-sign-state';
import type { CoSignRiskRouteParams } from '@/features/co-sign/types/co-sign';
import type { XRayAnalysisResult } from '@/features/xray/types/xray';

// Dùng số tiền từ VietQR đã xác nhận CRC và có tham chiếu người nhận do Core cấp.
// Nội dung tin nhắn, ảnh và số tài khoản ở lại X-Ray để tránh xuất hiện trong route.
// Sau khi kiểm tra phiên, Co-Sign vẫn cho người dùng chỉnh số tiền trước khi gửi.
export function getXRayCoSignParams(
    result: XRayAnalysisResult,
    analyzedRevision: number,
    currentRevision: number,
): CoSignRiskRouteParams {
    const qr = result.tier1Signals.vietQr;
    return readCoSignRiskParams(
        {
            riskAssessmentId: result.riskAssessmentId,
            riskRecipientRef: result.riskRecipientRef,
            riskSessionRevision: String(analyzedRevision),
            suggestedAmountVnd:
                qr?.crcValid === true && qr.amountVnd !== null
                    ? String(qr.amountVnd)
                    : undefined,
        },
        currentRevision,
    );
}
