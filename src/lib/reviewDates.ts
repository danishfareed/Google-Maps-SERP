/**
 * reviewDates.ts
 *
 * Google shows review ages as relative text ("3 weeks ago", "a year ago"). Unless the
 * exact timestamp was collected too, that text is all there is. Each phrase is a window
 * of time, not a date, and it is relative to the moment the page was read. This module turns the text into that window so that no metric has
 * to pretend a precision the source does not have.
 */

export type AgePrecision = 'day' | 'week' | 'month' | 'year';

export interface ReviewAge {
    precision: AgePrecision;
    /** Whole months between the review and the capture, as Google rounds it (0 = under a month). */
    months: number;
    /** Oldest and newest age in days that the text can stand for. */
    minDays: number;
    maxDays: number;
    /** Middle of the window. */
    estimated: Date;
    /** The reviewer changed the review; the age is that of the edit. */
    edited: boolean;
}

const DAY_MS = 86_400_000;
const DAYS_PER_MONTH = 30.44;
const AGE_RE = /(\d+|an?|one)\s+(second|minute|hour|day|week|month|year)s?\s+ago/;

export function parseReviewAge(text: string | null | undefined, capturedAt: Date = new Date()): ReviewAge | null {
    if (!text) return null;
    const lower = text.toLowerCase().trim();
    const edited = /\bedited\b/.test(lower);

    if (/\b(just now|moments? ago|today|new)\b/.test(lower)) return build('day', 0, 0, 1, capturedAt, edited);
    if (/\byesterday\b/.test(lower)) return build('day', 0, 1, 2, capturedAt, edited);

    const match = lower.match(AGE_RE);
    if (match) {
        const amount = /^\d+$/.test(match[1]) ? parseInt(match[1], 10) : 1;
        switch (match[2]) {
            case 'second':
            case 'minute':
            case 'hour': return build('day', 0, 0, 1, capturedAt, edited);
            case 'day': return build('day', 0, amount, amount + 1, capturedAt, edited);
            case 'week': return build('week', 0, amount * 7, Math.min(amount * 7 + 7, Math.max(31, amount * 7 + 1)), capturedAt, edited);
            case 'month': return build('month', amount, amount * DAYS_PER_MONTH, (amount + 1) * DAYS_PER_MONTH, capturedAt, edited);
            case 'year': return build('year', amount * 12, amount * 365.25, (amount + 1) * 365.25, capturedAt, edited);
        }
    }

    if (/\d{4}/.test(lower)) {
        const absolute = new Date(text.replace(/edited/i, '').trim());
        if (absolute.getTime() - capturedAt.getTime() < 2 * DAY_MS) return exactAge(absolute, capturedAt, edited);
    }
    return null;
}

/** The exact timestamp when Google provided one, otherwise the window its text stands for. */
export function resolveReviewAge(
    review: { publishedDate?: string | null; publishedAt?: string | null; publishedAtEstimated?: boolean | null; editedAt?: string | null },
    capturedAt: Date,
): ReviewAge | null {
    return review.publishedAt && !review.publishedAtEstimated
        ? exactAge(new Date(review.publishedAt), capturedAt, Boolean(review.editedAt))
        : parseReviewAge(review.publishedDate, capturedAt);
}

/** Age of a review whose exact date is known. */
export function exactAge(date: Date, capturedAt: Date, edited = false): ReviewAge | null {
    const days = Math.max(0, (capturedAt.getTime() - date.getTime()) / DAY_MS);
    if (Number.isNaN(days)) return null;
    return { precision: 'day', months: Math.floor(days / DAYS_PER_MONTH), minDays: days, maxDays: days, estimated: date, edited };
}

function build(precision: AgePrecision, months: number, minDays: number, maxDays: number, capturedAt: Date, edited: boolean): ReviewAge {
    const middle = (minDays + maxDays) / 2;
    return { precision, months, minDays, maxDays, estimated: new Date(capturedAt.getTime() - middle * DAY_MS), edited };
}

/**
 * Calendar month that covers most of the window "N months ago". Consecutive N always
 * give consecutive months, so a series built from it has no artificial gaps.
 */
export function monthLabel(monthsAgo: number, capturedAt: Date): string {
    const middle = new Date(capturedAt.getTime() - 15 * DAY_MS);
    const date = new Date(Date.UTC(middle.getUTCFullYear(), middle.getUTCMonth() - monthsAgo, 1));
    return `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, '0')}`;
}

export function yearLabel(yearsAgo: number): string {
    return yearsAgo === 0 ? 'Last 12 months' : yearsAgo === 1 ? '1-2 years ago' : `${yearsAgo}-${yearsAgo + 1} years ago`;
}
