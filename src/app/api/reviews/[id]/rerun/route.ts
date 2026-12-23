import { prisma } from '@/lib/prisma';
import { logger } from '@/lib/logger';
import { parseBusinessUrl } from '@/lib/reviewParse';
import { claimReviewJob, progressError, releaseReviewJob, streamReviewJob } from '@/lib/reviewJobs';

export async function POST(
    _req: Request,
    { params }: { params: Promise<{ id: string }> }
) {
    const { id } = await params;
    const controller = claimReviewJob(id);
    if (!controller) return progressError('This analysis is already running.', 409);

    try {
        const analysis = await prisma.reviewAnalysis.findUnique({
            where: { id },
            select: { businessName: true, businessUrl: true },
        });
        if (!analysis) {
            releaseReviewJob(id);
            return progressError('Analysis not found.', 404);
        }
        parseBusinessUrl(analysis.businessUrl);

        // Earlier runs stay current until the new one has been saved
        await prisma.reviewAnalysis.update({ where: { id }, data: { status: 'SCRAPING', error: null } });
        return streamReviewJob(id, controller, `Starting a new run for "${analysis.businessName}"...`);
    } catch (error: any) {
        releaseReviewJob(id);
        logger.error(`Review rerun could not start: ${error.message}`, 'REVIEWS');
        return progressError(error.message, 500);
    }
}
