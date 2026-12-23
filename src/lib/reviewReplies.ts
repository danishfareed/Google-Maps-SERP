/**
 * reviewReplies.ts — draft owner replies built from what the review actually says.
 */

import { analyzeSentiment } from './sentimentEngine';

export interface ReplyDraft { tone: string; text: string }

const PRAISE: Record<string, string> = {
    'Service': "It means a lot that you noticed the team's work, and we will pass your words on to them.",
    'Food/Product': 'We are delighted that the quality met your expectations.',
    'Price': 'We work hard to keep our prices fair, so it is great to hear that you felt it was good value.',
    'Cleanliness': 'Keeping everything clean and tidy matters to us, so thank you for noticing.',
    'Atmosphere': 'We put a lot of care into the atmosphere and are happy that you enjoyed it.',
    'Wait Time': 'We know your time is valuable, so we are glad everything went quickly.',
    'Location': 'We are glad that we were easy to reach.',
    'Communication': 'Clear communication is important to us and it is good to know that it showed.',
};

const CONCERN: Record<string, string> = {
    'Service': 'The service you describe is not what we expect from our team, and we are going over it with them.',
    'Food/Product': 'You should have received better quality than this, and we are reviewing what went wrong.',
    'Price': 'We understand your concern about the price and would like to go through it with you.',
    'Cleanliness': 'Cleanliness is a basic standard for us, and we are checking this right away.',
    'Atmosphere': 'We are sorry that the atmosphere did not suit you and are looking at what we can change.',
    'Wait Time': 'You should not have had to wait like that, and we are looking at how to prevent it.',
    'Location': 'Thank you for pointing out the problem with the location or parking.',
    'Communication': 'You should have received a clear answer from us, and we are following up on why you did not.',
};

/** First name, or an empty string when the profile name does not look like one. */
export function greetingName(reviewerName: string | null | undefined): string {
    const first = (reviewerName || '').trim().split(/\s+/)[0] || '';
    if (!/^\p{L}[\p{L}\p{M}'’-]+$/u.test(first)) return '';
    if (/^\p{Lu}+$/u.test(first) && first.length > 3) return first[0] + first.slice(1).toLowerCase();
    // One lowercase word such as "citynotes" is a nickname, not a name to greet with.
    if (/^\p{Ll}/u.test(first)) return /\s/.test((reviewerName || '').trim()) ? first[0].toUpperCase() + first.slice(1) : '';
    return first;
}

export function draftReplies(review: { reviewerName?: string | null; rating: number; text?: string | null }, businessName?: string | null): ReplyDraft[] {
    const name = greetingName(review.reviewerName);
    const business = businessName && businessName !== 'Unknown Business' ? businessName : '';
    const { aspects } = analyzeSentiment(review.text, review.rating);
    const strongest = (sentiment: string) => aspects.filter(a => a.sentiment === sentiment)
        .sort((a, b) => Math.abs(b.score) - Math.abs(a.score)).map(a => a.aspect);
    const praise = strongest('positive').map(a => PRAISE[a]).filter(Boolean)[0] || '';
    const concern = strongest('negative').map(a => CONCERN[a]).filter(Boolean)[0] || '';

    const comma = name ? `, ${name}` : '';
    const hello = name ? `Hi ${name},` : 'Hello,';
    const at = business ? ` at ${business}` : '';
    const contact = '[phone or email]';
    const join = (...sentences: string[]) => sentences.filter(Boolean).join(' ');

    if (review.rating >= 5) return [
        { tone: 'grateful', text: join(`Thank you so much for your wonderful review${comma}!`, praise, `Your support means a lot to everyone${at || ' on our team'}.`) },
        { tone: 'personal', text: join(`${hello} your kind words made our day.`, praise, 'We really appreciate you taking the time to share your experience.') },
        { tone: 'invite-back', text: join(`Thank you for the great feedback${comma}!`, praise, 'We look forward to seeing you again soon.') },
    ];
    if (review.rating === 4) return [
        { tone: 'appreciative', text: join(`Thank you for the great review${comma}!`, praise, concern, 'We are always working to improve and hope to earn that fifth star next time.') },
        { tone: 'open-to-feedback', text: join(`${hello} thank you for your feedback.`, praise, concern || 'If there is anything we could do better, we would love to hear about it.') },
        { tone: 'striving', text: join(`Thank you for sharing your experience${comma}.`, praise, concern, 'Honest feedback like yours helps us get better.') },
    ];
    if (review.rating === 3) return [
        { tone: 'constructive', text: join(`Thank you for your honest feedback${comma}.`, praise, concern, 'We would welcome the chance to give you a better experience next time.') },
        { tone: 'reach-out', text: join(`${hello} thank you for taking the time to share your thoughts.`, concern || praise, `Please contact us at ${contact} so that we can talk about what we should have done better.`) },
        { tone: 'committed', text: join(`Thank you for letting us know${comma}.`, concern || praise, 'We are committed to doing better and hope to exceed your expectations next time.') },
    ];
    return [
        { tone: 'apologetic', text: join(`We are truly sorry about your experience${comma}.`, concern, `This is not the standard we hold ourselves to${at}. Please contact us at ${contact} so that we can make this right.`) },
        { tone: 'resolution', text: join(`${hello} thank you for bringing this to our attention, and please accept our apologies.`, concern, `We would like to resolve this with you personally. You can reach us at ${contact}.`) },
        { tone: 'improvement', text: join(`We are sorry that we let you down${comma}.`, concern, 'Your feedback has been shared with the people responsible, and we would appreciate the opportunity to discuss it with you.') },
    ];
}
