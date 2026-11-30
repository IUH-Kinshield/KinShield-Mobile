import { describe, expect, it } from 'vitest';
import {
    appendActivityLog,
    computeSafetyScore,
    createDefaultUserProfileExtras,
    getUserInitials,
    sanitizePhoneNumber,
} from '@/features/profile/utils/profile-extras';

describe('mobile profile-extras utils', () => {
    it('extracts initials cleanly for Vietnamese names', () => {
        expect(getUserInitials('Trần Thị Hoa')).toBe('TH');
        expect(getUserInitials('Lan')).toBe('LA');
        expect(getUserInitials('')).toBe('KS');
    });

    it('sanitizes phone numbers cleanly', () => {
        expect(sanitizePhoneNumber('0912-345 678')).toBe('0912345678');
    });

    it('reaches 100 safety score across the 4 core protection checks', () => {
        const base = createDefaultUserProfileExtras('Mẹ Lan');
        const unverified = computeSafetyScore(base, false);
        expect(unverified.score).toBe(75);

        const result = computeSafetyScore(base, true);
        expect(result.score).toBe(100);
        expect(result.completedCount).toBe(result.totalCount);
    });

    it('keeps only the 12 newest safety log items', () => {
        let log = createDefaultUserProfileExtras('Ba').activityLog;
        for (let i = 1; i <= 14; i += 1) {
            log = appendActivityLog(log, `Step ${i}`, '2026-11-28T04:10:00Z');
        }
        expect(log).toHaveLength(12);
        expect(log[0].message).toBe('Step 14');
    });
});
