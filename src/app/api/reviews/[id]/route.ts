import { NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { Prisma } from '@prisma/client';
import { logger } from '@/lib/logger';
import { analyzeStoredRun, cancelReviewJob, listReviewRuns, readReport, recoverInterruptedReviews, reviewExtras, runKey } from '@/lib/reviewJobs';

// Reports of earlier runs are recomputed on demand and never change, while the page polls
const runReports = new Map<string, string>();
const MAX_CACHED_REPORTS = 8;

export async function GET(
    req: Request,
    { params }: { params: Promise<{ id: string }> }
) {
    try {
        const { id } = await params;
        const url = new URL(req.url);
        const requestedRunId = url.searchParams.get('runId');

        await recoverInterruptedReviews();
        const analysis = await prisma.reviewAnalysis.findUnique({ where: { id } });
        if (!analysis) {
            return NextResponse.json({ error: 'Analysis not found' }, { status: 404 });
        }

        // All reviews by default; ?limit=N&page=P for one page of them
        const page = Math.max(1, parseInt(url.searchParams.get('page') || '1') || 1);
        const limit = Math.max(0, parseInt(url.searchParams.get('limit') || '0') || 0);

        const stored = await listReviewRuns(id);
        const runs = stored.map((r, idx) => ({
            runId: runKey(id, r.runId),
            runAt: (r.runAt ?? analysis.createdAt).toISOString(),
            reviewCount: r.reviewCount,
            label: `Run ${idx + 1}`,
        }));

        const latest = stored.findIndex(r => r.runId === analysis.currentRunId);
        const currentIndex = latest >= 0 ? latest : stored.length - 1;
        const requestedIndex = requestedRunId ? runs.findIndex(r => r.runId === requestedRunId) : -1;
        const activeIndex = requestedIndex >= 0 ? requestedIndex : currentIndex;
        const activeRun = stored[activeIndex];

        const { snapshots = [], collection = null } = readReport(analysis.analysisData);
        let analysisData = analysis.analysisData;
        if (activeRun && activeIndex !== currentIndex) {
            const key = runs[activeIndex].runId;
            analysisData = runReports.get(key) ?? JSON.stringify(await analyzeStoredRun(id, activeRun, analysis.createdAt, snapshots.find(s => s.runId === key)));
            if (runReports.size >= MAX_CACHED_REPORTS) runReports.delete(runReports.keys().next().value!);
            runReports.set(key, analysisData);
        }

        const rows: any[] = activeRun ? await prisma.$queryRaw(Prisma.sql`
            SELECT * FROM Review WHERE analysisId = ${id} AND runId IS ${activeRun.runId}
            ORDER BY rating ASC, rowid ASC${limit > 0 ? Prisma.sql` LIMIT ${limit} OFFSET ${(page - 1) * limit}` : Prisma.empty}`) : [];
        const total = activeRun?.rowCount ?? 0;

        // Convert SQLite booleans and BigInts for JSON serialization
        const reviews = rows.map((r: any) => ({
            ...reviewExtras(r.analysisBlob),
            ...r,
            isLikelyFake: Boolean(r.isLikelyFake),
            reviewCount: r.reviewCount != null ? Number(r.reviewCount) : null,
            photoCount: r.photoCount != null ? Number(r.photoCount) : null,
            rating: Number(r.rating),
            sentimentScore: r.sentimentScore != null ? Number(r.sentimentScore) : null,
            fakeScore: r.fakeScore != null ? Number(r.fakeScore) : null,
        }));

        return NextResponse.json({
            ...analysis,
            analysisData,
            createdAt: analysis.createdAt.toISOString(),
            reviews,
            runs,
            activeRunId: runs[activeIndex]?.runId ?? null,
            currentRunId: runs[currentIndex]?.runId ?? null,
            collectedReviews: activeRun?.reviewCount ?? 0,
            collection: activeIndex === currentIndex ? collection : null,
            snapshots,
            pagination: limit > 0 ? {
                page,
                limit,
                total,
                totalPages: Math.ceil(total / limit),
                hasMore: page * limit < total,
            } : undefined,
        });
    } catch (error: any) {
        logger.error('Reviews detail GET error', 'REVIEWS', { error: error.message });
        return NextResponse.json({ error: 'Failed to fetch analysis', details: error.message }, { status: 500 });
    }
}

export async function DELETE(
    _req: Request,
    { params }: { params: Promise<{ id: string }> }
) {
    try {
        const { id } = await params;
        cancelReviewJob(id);
        const { count } = await prisma.reviewAnalysis.deleteMany({ where: { id } });
        if (count === 0) return NextResponse.json({ error: 'Analysis not found' }, { status: 404 });
        return NextResponse.json({ success: true });
    } catch (error: any) {
        return NextResponse.json({ error: 'Failed to delete analysis', details: error.message }, { status: 500 });
    }
}
