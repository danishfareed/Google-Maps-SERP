/**
 * reviewAnalyzerCompute2.ts
 *
 * Compute functions for: content, legitimacy, temporal, actions, competitive, reviewer.
 */

import { computeReadability, scoreClauses } from './sentimentEngine';
import {
    ContentMetrics, LegitimacyMetrics, TemporalMetrics, ActionMetrics,
    CompetitiveMetrics, ReviewerMetrics, OverviewMetrics, ReviewAnalysisResult
} from './reviewAnalyzerTypes';
import {
    AnalysisContext, EnrichedReview, SUSPICIOUS_THRESHOLD, clip, completeMonths, findCopiedTexts, findSpikes,
    mean, median, normalizeReviewText, percent, readNow, reviewerKey, round
} from './reviewAnalyzerCompute';
import { draftReplies } from './reviewReplies';

// ============================================================
// CONTENT
// ============================================================

const STOP_WORDS = new Set(`the a an is are was were be been being have has had having do does did doing will would shall should may might must can could to of in for on with at by from as into
through during before after above below between out off up down this that these those i me my mine we our ours us you your yours he she it they them their theirs what which who whom whose when where why how
all each every both few more most other others some such no not only same so than too very just and but or if while because about get gets got getting also back even well way much many here there really like
go goes going went gone one two three first second time times new now come comes came coming make makes made making give gives gave given over know its then her him his hers any own say says said thing things
still ever yet let lets again always never everything everyone something anything nothing someone anyone am im ive ill id youre theyre dont didnt doesnt isnt wasnt cant couldnt wouldnt wont hes shes thats
take takes took taking tell told ask asked want wanted need needs needed use used thank thanks thankful definitely highly recommend recommended absolutely truly especially specially special place places
experience experiences great good amazing excellent best nice perfect awesome wonderful fantastic better bad love loved lovely enjoyed enjoy happy day days today year years people person see seen think thought
feel felt around until without within since once every quite little bit lot lots least less per via mr ms mrs miss etc yes ok okay sure far long next last though although however sorry please hope look looking put
keep kept try tried left right full half big small done able actually already another different everytime upon whole super extremely totally completely simply honestly overall`.split(/\s+/));

const wordsOf = (text: string): string[] =>
    (text.toLowerCase().replace(/[’`]/g, "'").match(/[\p{L}\p{M}]+(?:'[\p{L}\p{M}]+)*/gu) || []).map(w => w.replace(/'s$/, ''));
const isTopicWord = (w: string) => w.length > 2 && !STOP_WORDS.has(w.replace(/'/g, ''));

const COMPLAINT_THEMES: Record<string, ThemeRule> = {
    'Wait Times': { topic: ['wait', 'waiting', 'waited', 'minutes', 'hour', 'hours', 'time'], explicit: ['slow', 'delay', 'delayed', 'late', 'took forever', 'still waiting', 'kept waiting', 'made us wait', 'too long'] },
    'Customer Service': { topic: ['service', 'staff', 'waiter', 'waitress', 'server', 'hostess', 'manager', 'management', 'employee', 'employees', 'reception', 'receptionist', 'treatment', 'driver'], explicit: ['rude', 'rudely', 'unfriendly', 'ignored', 'unprofessional', 'dismissive', 'disrespectful', 'arrogant', 'unhelpful', 'attitude', 'impolite', 'unwelcoming', 'no manners'] },
    'Quality': { topic: ['quality', 'taste', 'food', 'flavor', 'flavors', 'dish', 'dishes', 'meal', 'portion', 'portions', 'product', 'work'], explicit: ['tasteless', 'bland', 'undercooked', 'overcooked', 'burnt', 'stale', 'defective', 'poor quality', 'below average', 'soggy', 'inedible'] },
    'Cleanliness': { topic: ['clean', 'smell', 'hygiene', 'toilet', 'bathroom', 'restroom'], explicit: ['dirty', 'filthy', 'unclean', 'unsanitary', 'unhygienic', 'smelly', 'stained', 'stains', 'cockroach'] },
    'Pricing': { topic: ['price', 'prices', 'pricing', 'cost', 'bill', 'value', 'money', 'offer', 'offered', 'quote', 'quoted'], explicit: ['overpriced', 'expensive', 'pricey', 'overcharged', 'not worth', 'price gouging', 'rip off', 'ripoff', 'high prices', 'lowball', 'lowballed'] },
    'Communication': { topic: ['call', 'i called', 'we called', 'called them', 'called him', 'called her', 'called back', 'called me', 'calling', 'phone', 'answer', 'message', 'email', 'communication', 'respond', 'response'], explicit: ['no response', 'never called', 'never called back', 'no answer', 'hung up', 'voicemail', 'no communication', "won't answer", 'stopped answering', 'no reply'] },
    'Reliability': { topic: ['appointment', 'appointments', 'schedule', 'scheduled'], explicit: ['never showed', 'no show', 'never came', 'never arrived', "didn't show up", 'did not show up', 'unreliable'] },
    'Dishonesty': { topic: ['honest', 'trust', 'promise', 'promised'], explicit: ['bait and switch', 'lied', 'lie', 'lies', 'liar', 'liars', 'lying', 'misleading', 'scam', 'scams', 'scammed', 'scammer', 'scammers', 'fraud', 'deceptive', 'dishonest', 'cheated', 'crooks', 'false advertising'] },
    'Booking & Entry': { topic: ['reservation', 'reservations', 'booking', 'booked', 'table', 'tables', 'policy', 'entry', 'door'], explicit: ['not allowed', 'refused entry', 'dress code', 'kicked out', 'overbooked'] },
    'Safety': { topic: ['safety'], explicit: ['unsafe', 'dangerous', 'health hazard', 'food poisoning', 'got sick', 'made me sick'] },
};

const PRAISE_THEMES: Record<string, ThemeRule> = {
    'Service Quality': { topic: ['service', 'hospitality', 'reception'], explicit: ['above and beyond', 'extra mile', 'attention to detail'] },
    'Staff': { topic: ['staff', 'team', 'waiter', 'waitress', 'server', 'hostess', 'manager', 'driver', 'guy', 'guys', 'crew'], explicit: ['friendly', 'helpful', 'polite', 'courteous', 'attentive', 'welcoming', 'respectful', 'accommodating', 'kind', 'caring'] },
    'Food & Product Quality': { topic: ['food', 'dish', 'dishes', 'taste', 'flavor', 'flavors', 'quality', 'meal', 'menu', 'dessert', 'desserts'], explicit: ['delicious', 'tasty', 'yummy', 'flavorful'] },
    'Value': { topic: ['price', 'prices', 'value', 'pay', 'paid', 'cash', 'money', 'offer', 'quote'], explicit: ['affordable', 'top dollar', 'worth it', 'worth every penny', 'worth the money', 'fair price', 'good value', 'great value', 'reasonable price', 'reasonable prices'] },
    'Atmosphere': { topic: ['atmosphere', 'ambiance', 'ambience', 'vibe', 'vibes', 'decor', 'music', 'interior', 'view'], explicit: ['cozy', 'elegant', 'romantic', 'relaxing'] },
    'Expertise': { topic: [], explicit: ['professional', 'professionalism', 'professionally', 'knowledgeable', 'skilled', 'experienced', 'talented', 'thorough'] },
    'Reliability': { topic: [], explicit: ['reliable', 'dependable', 'trustworthy', 'on time', 'punctual', 'honest', 'same day', 'never disappoints', 'consistently', 'no hassle', 'hassle free'] },
    'Speed & Ease': { topic: ['process', 'pickup'], explicit: ['quick', 'quickly', 'fast', 'prompt', 'promptly', 'smooth', 'smoothly', 'seamless', 'easy', 'efficient'] },
};

interface ThemeRule { topic: string[]; explicit: string[] }

export function computeContent(reviews: EnrichedReview[], context: AnalysisContext): ContentMetrics {
    const textReviews = reviews.filter(r => r.text?.trim());
    const nameWords = new Set(wordsOf(context.businessName || ''));

    const keywords = new Map<string, { count: number; sentiment: number }>();
    const bigrams = new Map<string, number>();
    const trigrams = new Map<string, number>();
    const vocabulary = new Set<string>();
    let topicWords = 0;

    textReviews.forEach(r => {
        // Phrases never cross a sentence or comma, so "great food. Service" is not one.
        const segments = r.text!.split(/[.,!?;:()\n]+/).map(wordsOf);
        const seenWords = new Set<string>(), seenPairs = new Set<string>(), seenTriples = new Set<string>();
        segments.forEach(words => {
            words.forEach((w, i) => {
                if (isTopicWord(w)) { topicWords++; vocabulary.add(w); if (!nameWords.has(w)) seenWords.add(w); }
                const pair = words.slice(i, i + 2);
                if (pair.length === 2 && pair.every(isTopicWord) && !pair.every(p => nameWords.has(p))) seenPairs.add(pair.join(' '));
                const triple = words.slice(i, i + 3);
                if (triple.length === 3 && isTopicWord(triple[0]) && isTopicWord(triple[2]) && !triple.every(t => nameWords.has(t) || STOP_WORDS.has(t))) seenTriples.add(triple.join(' '));
            });
        });
        seenWords.forEach(w => {
            const entry = keywords.get(w) || { count: 0, sentiment: 0 };
            entry.count++;
            entry.sentiment += r.sentimentScore;
            keywords.set(w, entry);
        });
        seenPairs.forEach(p => bigrams.set(p, (bigrams.get(p) || 0) + 1));
        seenTriples.forEach(p => trigrams.set(p, (trigrams.get(p) || 0) + 1));
    });

    const topKeywords = [...keywords].filter(([, k]) => k.count >= 2)
        .sort((a, b) => b[1].count - a[1].count || a[0].localeCompare(b[0])).slice(0, 40)
        .map(([word, k]) => ({ word, count: k.count, sentiment: k.sentiment / k.count >= 0.25 ? 'positive' : k.sentiment / k.count < 0 ? 'negative' : 'neutral' }));
    const topPhrases = (source: Map<string, number>, limit: number) => [...source].filter(([, c]) => c >= 2)
        .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).slice(0, limit).map(([phrase, count]) => ({ phrase, count }));

    const wordCounts = textReviews.map(r => r.wordCount);
    const readability = textReviews.length ? computeReadability(textReviews.map(r => r.text!).join('. ')) : { fleschKincaid: 0, avgSentenceLength: 0, avgWordLength: 0 };

    const quality = textReviews.map(r => {
        let q = 50;
        if (r.wordCount > 20) q += 15;
        if (r.wordCount > 50) q += 10;
        if (/[.,]/.test(r.text!)) q += 10;
        if (r.text !== r.text!.toUpperCase()) q += 5;
        if (/[!?]{3,}/.test(r.text!)) q -= 10;
        return Math.min(100, Math.max(0, q));
    });

    const staffMentions = findStaff(textReviews, nameWords);

    return {
        topKeywords, topPhrases: topPhrases(bigrams, 20),
        complaintThemes: findThemes(reviews, COMPLAINT_THEMES, -1),
        praiseThemes: findThemes(reviews, PRAISE_THEMES, 1),
        averageWordCount: Math.round(mean(wordCounts)), medianWordCount: Math.round(median(wordCounts)),
        longReviewsCount: textReviews.filter(r => r.wordCount > 100).length,
        shortReviewsCount: textReviews.filter(r => r.wordCount < 10).length,
        languageQualityScore: Math.round(mean(quality)),
        questionCount: textReviews.filter(r => /[?？؟]/.test(r.text!)).length,
        emojiUsageRate: round(percent(textReviews.filter(r => /\p{Extended_Pictographic}/u.test(r.text!)).length, textReviews.length), 1),
        mentionedStaff: staffMentions.map(s => s.name), staffMentions,
        readabilityScore: readability.fleschKincaid,
        averageSentenceLength: readability.avgSentenceLength,
        uniqueWordRatio: topicWords ? round(vocabulary.size / topicWords, 3) : 0,
        trigrams: topPhrases(trigrams, 15),
        servicesMentioned: findServices(textReviews),
        competitorMentions: findCompetitors(textReviews, nameWords),
    };
}

/**
 * A review belongs to a theme when a clause about the topic has the matching polarity,
 * or when it uses a word that only makes sense as praise or complaint.
 */
function findThemes(reviews: EnrichedReview[], rules: Record<string, ThemeRule>, sign: 1 | -1): { theme: string; count: number; examples: string[]; reviewIndexes: number[] }[] {
    const found = new Map(Object.keys(rules).map(theme => [theme, [] as { index: number; hit: string }[]]));
    reviews.forEach((review, index) => {
        if (!review.text?.trim() || review.sentimentResult.language === 'other') return;
        const clauses = scoreClauses(review.text).map(c => ({ ...c, padded: ` ${c.text} ` }));
        for (const [theme, rule] of Object.entries(rules)) {
            const hit = clauses.map(clause => {
                const explicit = rule.explicit.find(k => clause.padded.includes(` ${k} `));
                if (explicit && clause.score * sign > 0) return explicit;
                const topic = rule.topic.find(k => clause.padded.includes(` ${k} `));
                return topic && clause.score * sign >= 1.5 ? topic : null;
            }).find(Boolean);
            if (hit) found.get(theme)!.push({ index, hit });
        }
    });
    return [...found].filter(([, hits]) => hits.length).sort((a, b) => b[1].length - a[1].length).map(([theme, hits]) => {
        // Reviews whose stars agree come first, then the newest
        const evidence = [...hits].sort((a, b) => sign * (reviews[b.index].rating - reviews[a.index].rating)
            || (reviews[a.index].age?.minDays ?? Infinity) - (reviews[b.index].age?.minDays ?? Infinity) || a.index - b.index);
        return { theme, count: hits.length, examples: pickExamples(evidence.slice(0, 15).map(e => sentenceWith(reviews[e.index].text!, e.hit)), sign), reviewIndexes: evidence.slice(0, 40).map(e => e.index) };
    });
}

/** Quotes that make the point on their own: right polarity and a readable length. */
function pickExamples(sentences: string[], sign: 1 | -1): string[] {
    const weight = (text: string) => {
        const scores = scoreClauses(text).map(c => c.score * sign);
        return (scores.some(s => s > 0) ? 2 : 0) + (scores.some(s => s < 0) ? 0 : 2) + (text.length >= 30 && text.length <= 140 ? 1 : 0);
    };
    return [...new Set(sentences)].map(text => ({ text, weight: weight(text) })).sort((a, b) => b.weight - a.weight).slice(0, 3).map(e => e.text);
}

function sentenceWith(text: string, keyword: string): string {
    const sentences = text.split(/(?<=[.!?\n])\s*/).map(s => s.replace(/^[\s"'“”]+|[\s"'“”]+$/g, '')).filter(Boolean);
    const match = sentences.find(s => ` ${normalizeReviewText(s)} `.includes(` ${normalizeReviewText(keyword)} `)) || text.trim();
    return clip(match, 160);
}

const NAME_BEFORE = "(?:thanks?(?: you)?(?: so much| very much| a lot)?(?: to| for)?|mr|ms|mrs|miss|dr|waiter|waitress|manager|hostess|host|server|captain|chef|named?|especially|specially|shout ?out to|served by|helped by|assisted by|kudos to|appreciate|like|guy|lady|with|by|from|and)";
const NAME_AFTER = '(?:was|is|were|helped|served|took|made|for|who|he|she|and|did|gave|showed|came|has|had|the waiter|the manager|for his|for her)';
const NOT_NAMES = new Set(`google yelp monday tuesday wednesday thursday friday saturday sunday january february march april may june july august september october november december
english arabic french chinese italian japanese american lebanese saudi asian european indian spanish christmas eid ramadan valentine easter god allah
restaurant brasserie hotel company business city street great good best special thanks thank everything everyone service food staff team overall also however although when after from this that they their there
what where while would will very really highly just most some such every first second finally unfortunately honestly amazing excellent perfect lovely super the and but for not our you your his her she him its
one two all any how who why yes mr ms mrs miss dr souffle soufflé tiramisu pizza burger steak pasta sushi honda toyota ford bmw nissan`.split(/\s+/));

/** First names that several reviewers use the way people talk about staff. */
function findStaff(reviews: EnrichedReview[], nameWords: Set<string>): { name: string; count: number; avgRating: number }[] {
    const candidates = new Map<string, { capital: number; total: number }>();
    reviews.forEach(r => {
        const tokens: string[] = r.text!.match(/[\p{L}\p{M}]{3,}/gu) || [];
        tokens.forEach(t => {
            const key = t.toLowerCase();
            const entry = candidates.get(key) || { capital: 0, total: 0 };
            entry.total++;
            if (/^\p{Lu}\p{Ll}/u.test(t)) entry.capital++;
            candidates.set(key, entry);
        });
    });

    return [...candidates]
        .filter(([key, c]) => c.capital >= 3 && c.capital / c.total >= 0.6 && !NOT_NAMES.has(key) && !STOP_WORDS.has(key) && !nameWords.has(key))
        .map(([key]) => {
            const mention = new RegExp(`(?<![\\p{L}\\p{M}])${key}(?![\\p{L}\\p{M}])`, 'iu');
            const cue = new RegExp(`\\b${NAME_BEFORE}[.,]? ${key}(?![\\p{L}\\p{M}])|(?<![\\p{L}\\p{M}])${key}[,]? ${NAME_AFTER}\\b`, 'iu');
            const mentioning = reviews.filter(r => mention.test(r.text!));
            return { key, mentioning, cued: mentioning.filter(r => cue.test(r.text!)).length };
        })
        .filter(c => c.mentioning.length >= 3 && c.cued >= 2 && c.cued / c.mentioning.length >= 0.4)
        .sort((a, b) => b.mentioning.length - a.mentioning.length)
        .slice(0, 12)
        .map(c => ({ name: c.key[0].toUpperCase() + c.key.slice(1), count: c.mentioning.length, avgRating: round(mean(c.mentioning.map(r => r.rating)), 2) }));
}

function findServices(reviews: EnrichedReview[]): { service: string; count: number; sentiment: string }[] {
    const patterns: Record<string, RegExp> = {
        'Installation': /\b(install(ed|ation|ing)?|set ?up|mount(ed|ing))\b/i,
        'Repair': /\b(repair(s|ed|ing)?|fix(ed|ing)?|restor(e|ed|ation))\b/i,
        'Consultation': /\b(consult(ation|ed|ing)?|estimates?|quotes?|quoted)\b/i,
        'Delivery': /\b(deliver(y|ed|ies|ing)?|shipping|shipped)\b/i,
        'Pickup & Towing': /\b(pick(ed|ing)? ?up|tow(ed|ing)?)\b/i,
        'Maintenance': /\b(maintenance|inspection|tune ?up)\b/i,
        'Customer support': /\b(customer (service|support)|assistance|help ?desk)\b/i,
        'Reservations': /\b(reservations?|booking|booked)\b/i,
        'Events & Celebrations': /\b(birthday|anniversary|wedding|celebrat(e|ed|ing|ion))\b/i,
    };
    return Object.entries(patterns).map(([service, pattern]) => {
        const matching = reviews.filter(r => pattern.test(r.text!));
        const average = mean(matching.map(r => r.sentimentScore));
        return { service, count: matching.length, sentiment: average >= 0.25 ? 'positive' : average < 0 ? 'negative' : 'neutral' };
    }).filter(s => s.count >= 2).sort((a, b) => b.count - a.count);
}

/** Capitalised names in an explicit comparison ("better than Nusret"). */
function findCompetitors(reviews: EnrichedReview[], nameWords: Set<string>): string[] {
    const comparison = /\b(?:better than|worse than|compared (?:to|with)|unlike|switched from|instead of|used to go to)\s+((?:\p{Lu}[\p{L}\p{M}'’&]+)(?:\s+(?:\p{Lu}[\p{L}\p{M}'’&]+|&|of|and(?=\s+\p{Lu})))*)/gu;
    const names = new Map<string, number>();
    reviews.forEach(r => {
        for (const match of r.text!.matchAll(comparison)) {
            const words = wordsOf(match[1]);
            if (!words.length || words.every(w => nameWords.has(w) || STOP_WORDS.has(w) || NOT_NAMES.has(w))) continue;
            names.set(match[1].trim(), (names.get(match[1].trim()) || 0) + 1);
        }
    });
    return [...names].sort((a, b) => b[1] - a[1]).slice(0, 10).map(([name]) => name);
}

// ============================================================
// LEGITIMACY
// ============================================================

export function computeLegitimacy(reviews: EnrichedReview[], context: AnalysisContext): LegitimacyMetrics {
    const total = reviews.length;
    const suspicious = reviews.filter(r => r.fakeScore >= SUSPICIOUS_THRESHOLD);
    const known = reviews.filter(r => r.reviewCount != null);
    const oneReviewOnly = known.filter(r => r.reviewCount! <= 1);
    const noText = reviews.filter(r => !r.text?.trim());
    const lowEffort = reviews.filter(r => r.wordCount < 5);
    const photoless = known.filter(r => !r.photoCount);
    const spikes = findSpikes(context.timeline);

    const copied = findCopiedTexts(reviews);
    const duplicates = reviews.filter(r => copied.has(normalizeReviewText(r.text)));

    const patterns: string[] = [];
    if (known.length >= 20 && oneReviewOnly.length / known.length > 0.4) patterns.push(`${percent(oneReviewOnly.length, known.length).toFixed(0)}% of reviewers have written only one review`);
    spikes.forEach(s => patterns.push(`${s.reviews.length} reviews around ${s.month}, usually about ${Math.round(s.usual)} per month`));
    if (duplicates.length >= 2) patterns.push(`${duplicates.length} reviews share the same text with another reviewer`);

    const authors = new Map<string, number>();
    reviews.forEach(r => authors.set(reviewerKey(r), (authors.get(reviewerKey(r)) || 0) + 1));
    const shares = [...authors.values()].map(c => c / total);
    const diversity = shares.length > 1 ? -shares.reduce((s, p) => s + p * Math.log2(p), 0) / Math.log2(shares.length) : shares.length;

    const ranges: [string, number][] = [['0-20 (Likely Real)', 20], ['21-40 (Low Risk)', 40], ['41-60 (Medium Risk)', 60], ['61-80 (High Risk)', 80], ['81-100 (Likely Fake)', 100]];
    const fakeScoreDistribution = ranges.map(([range, upper], i) => ({
        range, count: reviews.filter(r => r.fakeScore <= upper && (i === 0 || r.fakeScore > ranges[i - 1][1])).length,
    }));

    return {
        overallTrustScore: Math.round(100 - percent(suspicious.length, total)), totalSuspicious: suspicious.length,
        suspiciousPercentage: round(percent(suspicious.length, total), 1),
        noProfileReviewers: total - known.length,
        oneReviewOnly: oneReviewOnly.length,
        oneReviewPercentage: round(percent(oneReviewOnly.length, known.length), 1),
        lowEffortReviews: lowEffort.length, lowEffortPercentage: round(percent(lowEffort.length, total), 1),
        ratingOnlyReviews: noText.length, ratingOnlyPercentage: round(percent(noText.length, total), 1),
        photolessReviewers: photoless.length, photolessPercentage: round(percent(photoless.length, known.length), 1),
        velocitySpikes: spikes.map(s => ({ period: s.month, count: s.reviews.length, normal: Math.round(s.usual) })),
        suspiciousPatterns: patterns,
        fakeScoreDistribution,
        topSuspiciousReviews: reviews.filter(r => r.fakeScore >= 40).sort((a, b) => b.fakeScore - a.fakeScore).slice(0, 10)
            .map(r => ({ reviewer: r.reviewerName, rating: r.rating, text: r.text ? clip(r.text, 200) : 'No text', score: r.fakeScore, reasons: r.fakeReasons })),
        reviewerDiversityIndex: round(diversity, 3),
        duplicateContentCount: duplicates.length,
        averageReviewerExperience: round(mean(known.map(r => r.reviewCount!)), 1),
    };
}

// ============================================================
// TEMPORAL
// ============================================================

export function computeTemporal(reviews: EnrichedReview[], context: AnalysisContext): TemporalMetrics {
    const { months, years, dated } = context.timeline;
    const exact = reviews.filter(r => r.publishedAt && !r.publishedAtEstimated).map(r => new Date(r.publishedAt!));
    const complete = completeMonths(context.timeline);
    const averageRating = (pool: EnrichedReview[]) => pool.length ? round(mean(pool.map(r => r.rating)), 2) : null;

    const average = mean(complete.map(m => m.reviews.length));
    const comparable = complete.length >= 2 ? complete : [];
    const busiest = comparable.length ? comparable.reduce((max, m) => m.reviews.length > max.reviews.length ? m : max) : null;
    const slowest = comparable.length ? comparable.reduce((min, m) => m.reviews.length < min.reviews.length ? m : min) : null;

    const volume = (from: number, to: number) => {
        const slice = complete.filter(m => m.monthsAgo >= from && m.monthsAgo <= to);
        return slice.length === to - from + 1 ? slice.reduce((s, m) => s + m.reviews.length, 0) : null;
    };
    const recent = volume(0, 2);
    const previous = volume(3, 5);
    const comparableVolumes = !context.coverage.isSelection && recent !== null && previous !== null && recent + previous >= 10;
    const recentTrend = !comparableVolumes ? 'NOT ENOUGH DATA'
        : recent > previous * 1.2 ? 'ACCELERATING' : recent < previous * 0.8 ? 'DECELERATING' : 'STEADY';
    const growthRate = comparableVolumes && previous > 0 ? ((recent - previous) / previous) * 100 : 0;

    return {
        reviewsPerMonth: months.map(m => ({ month: m.month, count: m.reviews.length, avgRating: averageRating(m.reviews), incomplete: m.incomplete })),
        reviewsPerYear: years.map(y => ({ period: y.period, count: y.reviews.length, avgRating: averageRating(y.reviews) })),
        averageReviewsPerMonth: round(average, 1),
        busiestMonth: busiest?.month ?? 'N/A', slowestMonth: slowest?.month ?? 'N/A',
        longestGap: longestSilence(complete), recentTrend, dayOfWeekDistribution: weekdays(exact),
        recencyScore: recencyScore(reviews),
        burstPeriods: findSpikes(context.timeline).map(m => ({ period: m.month, count: m.reviews.length, avgMonthly: round(average, 1) })),
        seasonalPattern: seasonalPattern(exact, context.capturedAt),
        firstReviewDate: years.length > 1 ? years[years.length - 1].period : months[0]?.month ?? 'N/A',
        lastReviewDate: [...months].reverse().find(m => m.reviews.length)?.month ?? years.find(y => y.reviews.length)?.period ?? 'N/A',
        reviewLifespan: dated ? Math.max(...reviews.map(r => r.age?.months ?? 0)) + 1 : 0,
        growthRate: round(growthRate, 1),
        datedReviews: dated,
    };
}

const WEEKDAYS = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];

/** Weekdays in the time zone of this computer. Relative dates cannot tell the day. */
function weekdays(dates: Date[]): TemporalMetrics['dayOfWeekDistribution'] {
    if (dates.length < 20) return [];
    return WEEKDAYS.map((day, i) => ({ day, count: dates.filter(d => (d.getDay() + 6) % 7 === i).length }));
}

const QUARTERS = ['January to March', 'April to June', 'July to September', 'October to December'];

/** The quarter that stood out in both of the last two years, if there is one. */
function seasonalPattern(dates: Date[], capturedAt: Date): string | null {
    const yearMs = 365.25 * 86_400_000;
    const yearsBack = (d: Date) => Math.floor((capturedAt.getTime() - d.getTime()) / yearMs);
    if (!dates.some(d => yearsBack(d) >= 2)) return null;
    const shares = [0, 1].map(year => {
        const pool = dates.filter(d => yearsBack(d) === year);
        return pool.length < 40 ? null : QUARTERS.map((_, q) => percent(pool.filter(d => Math.floor(d.getMonth() / 3) === q).length, pool.length));
    });
    if (!shares[0] || !shares[1]) return null;
    const peak = QUARTERS.findIndex((_, q) => shares.every(year => year![q] >= 35));
    return peak < 0 ? null : `Busiest from ${QUARTERS[peak]} in both of the last two years (${Math.round(mean(shares.map(year => year![peak])))}% of the reviews)`;
}

/** Longest run of months without any review inside the covered period. */
function longestSilence(months: AnalysisContext['timeline']['months']): { start: string; end: string; days: number } | null {
    let longest: typeof months = [];
    let run: typeof months = [];
    months.forEach(m => {
        run = m.reviews.length === 0 ? [...run, m] : [];
        if (run.length > longest.length) longest = run;
    });
    return longest.length ? { start: longest[0].month, end: longest[longest.length - 1].month, days: longest.length * 30 } : null;
}

/** 0-100: how fresh the profile looks to a visitor, from the age of the ten newest reviews. */
function recencyScore(reviews: EnrichedReview[]): number {
    const newest = reviews.filter(r => r.age).map(r => (r.age!.minDays + r.age!.maxDays) / 2).sort((a, b) => a - b).slice(0, 10);
    if (!newest.length) return 0;
    const freshness = mean(newest.map(days => 0.5 ** (days / 90)));
    return Math.round(freshness * Math.min(1, 0.5 + newest.length / 20) * 100);
}

// ============================================================
// ACTIONS
// ============================================================

export function computeActions(reviews: EnrichedReview[], metrics: Omit<ReviewAnalysisResult, 'actions' | 'competitive' | 'reviewer'>, context: AnalysisContext): ActionMetrics {
    const issues: ActionMetrics['priorityIssues'] = [];
    const actions: ActionMetrics['recommendedActions'] = [];
    const quickWins: string[] = [];
    const longTerm: string[] = [];
    const { overview, responses, ratings, legitimacy, content, temporal, sentiment } = metrics;
    const total = reviews.length;

    const current = readNow(reviews);
    const negatives = current.filter(r => r.rating <= 2);
    const unanswered = negatives.filter(r => !r.responseText).length;
    if (unanswered > 0) {
        const low = (responses.responseRateNegative ?? 100) < 50;
        issues.push({
            issue: 'Negative reviews without a reply', severity: low && unanswered >= 3 ? 'HIGH' : 'MEDIUM',
            evidence: `No owner reply to ${unanswered} of ${negatives.length} negative reviews (1-2 stars)`,
            suggestion: 'Reply to each of them with a specific, polite answer.',
        });
        quickWins.push(`Reply to the ${unanswered} unanswered negative review${unanswered === 1 ? '' : 's'}, newest first`);
        if (low) actions.push({ action: 'Check for new reviews every day', priority: 'HIGH', impact: 'A quick reply can win a customer back and shows readers that you care' });
    }

    if (responses.keptWithoutReply) {
        quickWins.push(`Check on Google whether ${responses.keptWithoutReply === 1 ? 'the older negative review that had no reply when it was last read is' : `the ${responses.keptWithoutReply} older negative reviews that had no reply when they were last read are`} still unanswered`);
    }

    if (responses.totalResponses >= 10 && responses.templateDetectionRate > 30) {
        issues.push({ issue: 'Many identical replies', severity: 'MEDIUM', evidence: `${responses.templateDetectionRate}% of replies reuse the same sentences`, suggestion: 'Mention something specific from each review in your reply.' });
        quickWins.push('Vary the standard reply and refer to what the reviewer wrote');
    }
    if ((responses.defensiveLanguageRate ?? 0) > 20 && current.filter(r => r.rating <= 3 && r.responseText).length >= 5) {
        issues.push({ issue: 'Defensive tone in replies to critics', severity: 'HIGH', evidence: `${responses.defensiveLanguageRate}% of replies to 1-3 star reviews dispute the review`, suggestion: 'Acknowledge the experience first and move the factual discussion to a private channel.' });
    }

    if (context.stars.total >= 10 && ratings.oneStarRatio > 15) {
        issues.push({ issue: 'High share of 1-star reviews', severity: 'HIGH', evidence: `${ratings.oneStarRatio}% of reviews have one star`, suggestion: 'Read them for recurring causes and fix the most frequent one first.' });
        longTerm.push('Review the causes of 1-star reviews every quarter');
    }
    if (ratings.improvingOrDeclining === 'DECLINING') {
        issues.push({ issue: 'Ratings are falling', severity: 'CRITICAL', evidence: `The last three months are ${Math.abs(ratings.recentVsOverallDelta).toFixed(2)} stars below the overall average`, suggestion: 'Check what changed recently: staff, suppliers, prices or opening hours.' });
        actions.push({ action: 'Find out what changed in the last three months', priority: 'URGENT', impact: 'Stops the decline before it shows in the public average' });
    }
    if (temporal.recentTrend === 'DECELERATING') {
        issues.push({ issue: 'Fewer new reviews', severity: 'MEDIUM', evidence: `${Math.abs(temporal.growthRate).toFixed(0)}% fewer reviews in the last three months than in the three before`, suggestion: 'Ask every customer for a review. A steady flow of recent reviews supports local rankings.' });
    }
    if (total >= 20 && legitimacy.suspiciousPercentage > 10) {
        issues.push({ issue: 'Suspicious review activity', severity: 'MEDIUM', evidence: `${legitimacy.totalSuspicious} review${legitimacy.totalSuspicious === 1 ? '' : 's'} (${legitimacy.suspiciousPercentage}%) with several suspicious signals`, suggestion: 'Check them by hand and report the ones that break Google policy.' });
    }

    const topComplaint = content.complaintThemes[0];
    if (topComplaint && topComplaint.count >= 3) {
        issues.push({
            issue: `Recurring complaint: ${topComplaint.theme}`, severity: percent(topComplaint.count, total) > 10 ? 'HIGH' : 'MEDIUM',
            evidence: `Mentioned critically in ${topComplaint.count} reviews`, suggestion: `Look at the listed reviews about "${topComplaint.theme}" and fix the common cause.`,
        });
        longTerm.push(`Track how often "${topComplaint.theme}" is criticised from one run to the next`);
    }

    if (current.length >= 10 && overview.responseRate < 50) actions.push({ action: 'Reply to every review', priority: 'HIGH', impact: 'Shows potential customers that the business listens' });
    if (sentiment.sarcasmSuspectCount > 0) {
        quickWins.push(`Read the ${sentiment.sarcasmSuspectCount} review${sentiment.sarcasmSuspectCount === 1 ? '' : 's'} whose text contradicts the stars: customers sometimes pick the wrong rating and can correct it`);
    }

    actions.push({ action: 'Ask satisfied customers for a review', priority: 'MEDIUM', impact: 'Keeps the profile fresh and the average representative' });
    if (content.praiseThemes[0]) actions.push({ action: `Use "${content.praiseThemes[0].theme}" in your profile description and posts`, priority: 'LOW', impact: `Praised in ${content.praiseThemes[0].count} reviews, so it is what customers value most` });
    longTerm.push('Make asking for a review a fixed step after every job or visit');

    const suggestedResponses = negatives.filter(r => !r.responseText)
        .sort((a, b) => (a.age?.minDays ?? Infinity) - (b.age?.minDays ?? Infinity)).slice(0, 5)
        .map((r, i) => {
            const drafts = draftReplies(r, context.businessName);
            return {
                reviewerName: r.reviewerName, reviewText: r.text ? clip(r.text, 200) : 'No text', rating: r.rating,
                sentiment: r.sentimentLabel, suggestedResponse: drafts[i % drafts.length].text,
            };
        });

    const overallRecommendation = context.coverage.confidence === 'LOW'
        ? `Only ${total} review${total === 1 ? '' : 's'} could be read, so treat topics, sentiment and replies as a first impression.${context.stars.fromGoogle ? ` The star figures cover all ${context.stars.total.toLocaleString('en-US')} reviews.` : ''}`
        : overview.healthScore >= 80
            ? 'Your review profile is strong. Keep the quality up and keep new reviews coming in.'
            : overview.healthScore >= 60
                ? 'Solid base with room for improvement. Answer negative reviews and work on the recurring complaints.'
                : 'Urgent attention needed. Fix the issues below and reply to every review.';

    return { priorityIssues: sortBySeverity(issues), recommendedActions: actions, suggestedResponses, overallRecommendation, quickWins, longTermStrategies: longTerm };
}

function sortBySeverity<T extends { severity: string }>(issues: T[]): T[] {
    const order = ['CRITICAL', 'URGENT', 'HIGH', 'MEDIUM', 'LOW'];
    return [...issues].sort((a, b) => order.indexOf(a.severity) - order.indexOf(b.severity));
}

// ============================================================
// COMPETITIVE & REVIEWER
// ============================================================

/**
 * Recommended targets for a healthy profile. They are rules of thumb: no industry data
 * is available locally, so nothing here may be presented as a measured average.
 */
/** Compares with a target only what at least ten reviews say something about. */
export function computeCompetitive(overview: OverviewMetrics, context: AnalysisContext): CompetitiveMetrics {
    const starsKnown = context.stars.total >= 10;
    const reviewsKnown = context.coverage.collected >= 10;
    const repliesKnown = context.coverage.collected - (context.coverage.kept ?? 0) >= 10;
    const targets: [string, number, number, boolean][] = [
        ['Average Rating', overview.averageRating, 4.2, starsKnown],
        ['Response Rate', overview.responseRate, 80, repliesKnown],
        ['Review Authenticity', overview.reviewAuthenticityScore, 90, reviewsKnown],
        ['Net Promoter Score', overview.netPromoterScore, 50, starsKnown],
        ['Engagement Score', overview.engagementScore, 60, repliesKnown],
    ];
    const industryBenchmark = targets.filter(([, , , known]) => known).map(([metric, yours, benchmark]) => ({ metric, yours, benchmark, verdict: yours >= benchmark ? 'On target' : 'Below target' }));
    return {
        industryBenchmark,
        strengthsVsCompetitors: industryBenchmark.filter(b => b.yours >= b.benchmark).map(b => `${b.metric} meets the recommended target of ${b.benchmark}`),
        weaknessesVsCompetitors: industryBenchmark.filter(b => b.yours < b.benchmark).map(b => `${b.metric} is below the recommended target of ${b.benchmark}`),
        marketPositioning: overview.healthScore >= 80 ? 'Strong review profile' : overview.healthScore >= 60 ? 'Solid review profile' : 'Weak review profile',
    };
}

export function computeReviewer(reviews: EnrichedReview[]): ReviewerMetrics {
    const known = reviews.filter(r => r.reviewCount != null);
    const edited = reviews.filter(r => r.age?.edited).length;
    const experienced = known.filter(r => r.reviewCount! >= 50).length;

    const indicators: string[] = [];
    if (edited > 0) indicators.push(`${edited} reviewer${edited === 1 ? '' : 's'} came back to update their review`);
    if (experienced > 0) indicators.push(`${experienced} reviewer${experienced === 1 ? ' has' : 's have'} written 50 or more reviews on Google`);

    return {
        averageReviewsPerReviewer: round(mean(known.map(r => r.reviewCount!)), 2),
        averagePhotosPerReviewer: round(mean(known.map(r => r.photoCount || 0)), 1),
        topReviewers: [...known].sort((a, b) => b.reviewCount! - a.reviewCount!).slice(0, 10).map(r => ({ name: r.reviewerName, reviewCount: r.reviewCount!, avgRating: r.rating })),
        returningReviewers: edited,
        reviewerLoyaltyIndicators: indicators,
    };
}
