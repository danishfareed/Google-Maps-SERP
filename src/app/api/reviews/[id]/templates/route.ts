import { NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { logger } from '@/lib/logger';
import { draftReplies } from '@/lib/reviewReplies';

/** Reply drafts for one review. The id is that of the review, not of the analysis. */
export async function GET(
    _request: Request,
    { params }: { params: Promise<{ id: string }> }
) {
    try {
        const { id } = await params;

        const review = await prisma.review.findUnique({
            where: { id },
            select: { id: true, reviewerName: true, rating: true, text: true, responseText: true, analysis: { select: { businessName: true } } },
        });
        if (!review) {
            return NextResponse.json({ error: 'Review not found' }, { status: 404 });
        }

        const businessName = review.analysis?.businessName || 'our business';
        return NextResponse.json({
            reviewId: review.id,
            reviewerName: review.reviewerName,
            rating: review.rating,
            businessName,
            hasExistingResponse: Boolean(review.responseText?.trim()),
            templates: draftReplies(review, businessName),
        });
    } catch (error: any) {
        logger.error('Review templates GET error', 'REVIEWS', { error: error.message });
        return NextResponse.json(
            { error: 'Failed to generate templates', details: error.message },
            { status: 500 }
        );
    }
}
