// Kiểm tra dữ liệu được phép đi từ kết quả X-Ray sang form giao dịch.
import { describe, expect, it } from 'vitest';
import { getXRayCoSignParams } from '@/features/xray/utils/xray-co-sign';
import type { XRayAnalysisResult } from '@/features/xray/types/xray';

const riskId = 'f3488348-fc61-42e1-bf94-7331058d6e87';
const recipientId = 'ec99d77c-5286-4e0a-8e4e-1ae6576763e4';
const result: XRayAnalysisResult = {
    riskScore: 91,
    level: 'LOCKDOWN',
    scamCategory: 'Chuyển khoản',
    verdict: 'Cần xác minh',
    elderlyVoiceScript: '',
    recommendedActions: [],
    findings: [],
    engine: 'test',
    analyzedAt: '2026-12-01T00:00:00Z',
    riskAssessmentId: riskId,
    riskRecipientRef: recipientId,
    tier1Signals: {
        riskScore: 80,
        flags: [],
        vietQr: {
            aid: 'A000000727',
            bankBin: '970436',
            bankName: 'Ngân hàng thử nghiệm',
            accountNumber: '123456789',
            amountVnd: 2_000_000,
            purpose: 'Mô phỏng',
            crcValid: true,
            isDynamic: true,
        },
    },
};

describe('getXRayCoSignParams', () => {
    // VietQR hợp lệ điền đúng số tiền, route chỉ chứa hai mã, phiên và số tiền.
    it('passes only the validated references and suggested amount', () => {
        expect(getXRayCoSignParams(result, 4, 4)).toEqual({
            riskAssessmentId: riskId,
            riskRecipientRef: recipientId,
            riskSessionRevision: '4',
            suggestedAmountVnd: '2000000',
        });
    });

    // QR thiếu CRC đáng tin hoặc thiếu số tiền vẫn giữ cảnh báo và để form trống.
    it.each([
        { crcValid: false, amountVnd: 2_000_000 },
        { crcValid: null, amountVnd: 2_000_000 },
        { crcValid: true, amountVnd: null },
        { crcValid: true, amountVnd: -1 },
        { crcValid: true, amountVnd: 1.5 },
        { crcValid: true, amountVnd: 2_147_483_648 },
    ])('omits an untrusted or unsupported amount (%j)', (input) => {
        const qr = { ...result.tier1Signals.vietQr!, ...input };
        const analyzed = {
            ...result,
            tier1Signals: { ...result.tier1Signals, vietQr: qr },
        };

        expect(getXRayCoSignParams(analyzed, 4, 4)).toEqual({
            riskAssessmentId: riskId,
            riskRecipientRef: recipientId,
            riskSessionRevision: '4',
        });
    });

    // Cảnh báo chung vẫn chuyển được, số tiền QR cần tham chiếu đúng người nhận.
    it('keeps a general warning without a suggested amount', () => {
        expect(
            getXRayCoSignParams(
                { ...result, riskRecipientRef: undefined },
                4,
                4,
            ),
        ).toEqual({
            riskAssessmentId: riskId,
            riskRecipientRef: undefined,
            riskSessionRevision: '4',
        });
    });

    // Bỏ toàn bộ tham chiếu và giá trị điền sẵn sau khi chuyển tài khoản.
    it('drops the draft after an account session changes', () => {
        expect(getXRayCoSignParams(result, 4, 5)).toEqual({});
    });
});
