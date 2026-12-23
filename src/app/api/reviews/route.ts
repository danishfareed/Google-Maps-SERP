import { randomUUID } from 'node:crypto';
import { NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { logger } from '@/lib/logger';
import { businessNameFromUrl, parseBusinessUrl } from '@/lib/reviewParse';
import { claimReviewJob, countOldRun, parseStoredDate, progressError, recoverInterruptedReviews, releaseReviewJob, streamReviewJob } from '@/lib/reviewJobs';

export async function GET() {
    try {
        await recoverInterruptedReviews();
        const analyses = await prisma.reviewAnalysis.findMany({
            orderBy: { createdAt: 'desc' },
            select: {
                id: true,
                businessName: true,
                businessUrl: true,
                placeId: true,
                totalReviews: true,
                averageRating: true,
                status: true,
                error: true,
                createdAt: true,
                currentRunId: true,
            }
        });

        // Read only the collection summary; the full reports are large and this list is polled
        const extras = await prisma.$queryRaw<{ id: string; collection: string | null; collected: bigint | null; hasReviews: bigint; runs: bigint; lastRunAt: string | null }[]>`
            SELECT a.id,
                   CASE WHEN json_valid(a.analysisData) THEN json_extract(a.analysisData, '$.collection') END AS collection,
                   CASE WHEN json_valid(a.analysisData) THEN json_extract(a.analysisData, '$.coverage.collected') END AS collected,
                   EXISTS (SELECT 1 FROM Review r WHERE r.analysisId = a.id AND r.runId IS a.currentRunId) AS hasReviews,
                   (SELECT COUNT(DISTINCT COALESCE(r.runId, '')) FROM Review r WHERE r.analysisId = a.id) AS runs,
                   (SELECT CAST(r.runAt AS TEXT) FROM Review r WHERE r.analysisId = a.id AND r.runId = a.currentRunId LIMIT 1) AS lastRunAt
            FROM ReviewAnalysis a`;
        const byId = new Map(extras.map(e => [e.id, e]));

        return NextResponse.json(await Promise.all(analyses.map(async ({ currentRunId, ...a }) => {
            const extra = byId.get(a.id);
            return {
                ...a,
                // Reports of older versions do not say how many reviews they are based on
                collectedReviews: !extra?.hasReviews ? 0 : Number(extra.collected ?? await countOldRun(a.id, currentRunId)),
                runCount: Number(extra?.runs ?? 0),
                lastRunAt: (parseStoredDate(extra?.lastRunAt ?? null) ?? a.createdAt).toISOString(),
                collection: extra?.collection ? JSON.parse(extra.collection) : null,
            };
        })));
    } catch (error: any) {
        logger.error('Reviews GET error', 'REVIEWS', { error: error.message });
        return NextResponse.json({ error: 'Failed to fetch reviews' }, { status: 500 });
    }
}

export async function POST(req: Request) {
    const body = await req.json().catch(() => null);
    const url = typeof body?.url === 'string' ? body.url.trim() : '';
    try {
        parseBusinessUrl(url);
    } catch (error: any) {
        return progressError(error.message, 400);
    }

    const name = typeof body.businessName === 'string' && body.businessName.trim()
        ? body.businessName.trim()
        : businessNameFromUrl(url);

    // Claimed before the row exists, so recovery cannot mistake it for a leftover
    const id = randomUUID();
    const controller = claimReviewJob(id)!;
    try {
        await prisma.reviewAnalysis.create({
            data: {
                id,
                businessName: name || 'Unknown Business',
                businessUrl: url,
                totalReviews: Math.max(0, Math.trunc(Number(body.totalReviews)) || 0),
                averageRating: Number(body.averageRating) || 0,
                placeId: typeof body.placeId === 'string' && body.placeId ? body.placeId : null,
                status: 'SCRAPING',
            },
        });
    } catch (error: any) {
        releaseReviewJob(id);
        logger.error(`Could not create the review analysis: ${error.message}`, 'REVIEWS');
        return progressError('The analysis could not be saved to the database. Please try again.', 500);
    }

    return streamReviewJob(id, controller, name ? `Starting review analysis for "${name}"...` : 'Starting review analysis...');
}
