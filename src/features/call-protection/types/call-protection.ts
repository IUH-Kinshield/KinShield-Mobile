// Kiểu sự kiện phiên nghe của Cha/Mẹ và tóm tắt SOS của Máy Con.
export type CallStarted = {
    sessionId: string;
    nextSequence: number;
};

export type CallAnalysisLevel = 'SAFE' | 'WARN' | 'BLOCK' | 'LOCKDOWN';
export type CallAlertStatus = 'not_requested' | 'confirmed' | 'unconfirmed';
export type CallAudioStatus = 'not_requested' | 'available' | 'unavailable';

export type CallAnalysisEvent = {
    sessionId: string;
    riskScore: number;
    level: CallAnalysisLevel;
    stage: 0 | 1 | 2 | 3 | 4;
    counterQuestion: string | null;
    voiceWarning: string | null;
    audio: Uint8Array | ArrayBuffer | null;
    audioStatus: CallAudioStatus;
    alertStatus: CallAlertStatus;
    riskAssessmentId?: string;
};

export type CallAlert = {
    alertId: string;
    riskScore: number;
    stage: number;
    createdAt: string;
};

export type CallAlertPage = {
    items: CallAlert[];
    nextCursor: string | null;
};
