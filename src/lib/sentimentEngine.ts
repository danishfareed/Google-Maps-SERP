/**
 * sentimentEngine.ts
 *
 * Lexicon based sentiment for customer reviews:
 * 1. Multi-word expressions ("bait and switch", "no complaints") matched on word
 *    boundaries, longest first, so their words are not scored a second time.
 * 2. Single-word lexicon with negation, intensifier and diminisher handling that
 *    never reaches across a clause boundary.
 * 3. The star rating as a prior. The text can outweigh it only when it carries
 *    enough evidence; text in a language the lexicon does not cover adds nothing
 *    and the rating decides, with low confidence.
 * 4. Aspect sentiment read from the clause that mentions the aspect.
 */

// ============================================================
// LEXICON
// ============================================================
const NEGATIVE_PHRASES: [string, number][] = [
    ['bait and switch', -4], ['do not recommend', -4], ["don't recommend", -4], ['not recommend', -4],
    ['would not recommend', -4], ["wouldn't recommend", -4], ['not recommended', -4], ["can't recommend", -3],
    ["don't bother", -3], ['waste of time', -4], ['waste of my time', -4], ['waste of money', -4],
    ['waste your time', -4], ['waste your money', -4], ['wasted my time', -4], ['wasted our time', -4],
    ['rip off', -4], ['ripped off', -4], ['ripping off', -4], ['stay away', -4], ['be warned', -3],
    ['never again', -4], ['never come back', -3], ['never go back', -3], ['never going back', -3],
    ['never returning', -3], ['will not return', -3], ["won't return", -3], ["won't be back", -3],
    ['not coming back', -3], ['not be coming back', -3], ['not go back', -3], ["won't go back", -3],
    ['not come back', -3], ['last time', -1], ['worst experience', -4], ['worst ever', -4],
    ['con artist', -5], ['con artists', -5], ['took advantage', -3], ['taken advantage', -3], ['take advantage', -3],
    ['not worth', -3], ["isn't worth", -3], ["wasn't worth", -3], ['zero stars', -5], ['0 stars', -5],
    ['no stars', -4], ['one star', -2], ['health hazard', -5], ['food poisoning', -5], ['got sick', -4],
    ['made me sick', -4], ['called the police', -4], ['call the police', -4], ['filed a complaint', -4],
    ['better business bureau', -3], ['not impressed', -2], ['nothing special', -2], ['not that great', -2],
    ['false advertising', -4], ['lied to', -4], ['couldn\'t care less', -3], ["don't care", -2], ["didn't care", -2],
    ["doesn't care", -2], ['ignored me', -3], ['ignored us', -3], ['walked out', -3], ['hung up', -3],
    ['no accountability', -3], ['no responsibility', -3], ['price gouging', -4], ['highway robbery', -4],
    ['below average', -2], ['less than average', -2], ['very average', -2], ['just average', -1.5], ['needs improvement', -2],
    ['need improvement', -2], ['need to improve', -2], ['needs to improve', -2], ['should improve', -1.5],
    ['could be better', -1.5], ['expected better', -2], ['expected more', -2], ['let down', -2], ['too bad', -2],
    ['no show', -3], ["didn't show up", -3], ['did not show up', -3], ['never arrived', -4], ['never showed', -4], ['never came', -4], ['never called', -3], ['never called back', -4],
    ['never responded', -3], ['never answered', -3], ["didn't show", -3], ['no response', -3], ['no reply', -3],
    ['no answer', -2], ['no communication', -3], ['no manners', -3], ['no respect', -3], ['no professionalism', -3],
    ['no flavor', -2], ['no taste', -2], ["won't answer", -3], ["didn't answer", -2], ["doesn't answer", -3],
    ['stopped answering', -3], ['stop answering', -3], ['stop picking up', -3], ['not answering', -3],
    ['kicked out', -3], ['kicked me out', -3], ['kicked us out', -3], ['run around', -2], ['hot mess', -3],
    ['too expensive', -2.5], ['too pricey', -2.5], ['too much money', -2], ['very expensive', -2], ['extremely expensive', -2.5],
    ['too salty', -2], ['too sweet', -1.5], ['too sour', -1.5], ['too dry', -2], ['too loud', -2], ['too noisy', -2],
    ['too long', -2], ['too small', -1.5], ['too slow', -2.5], ['too cold', -2], ['too hot', -1.5], ['too crowded', -1.5],
    ['very small', -1], ['very loud', -1.5], ['very slow', -2.5], ['still waiting', -3], ['kept waiting', -3],
    ['waited forever', -3], ['waiting for hours', -3], ['keep waiting', -2], ['made us wait', -2.5], ['make you wait', -2.5],
    ['over an hour', -2], ['wrong order', -2], ['order wrong', -2], ['went wrong', -2], ['not good', -2], ['not happy', -2.5],
    ['no good', -2.5], ["don't like", -2], ['do not like', -2], ["didn't like", -2.5], ['did not like', -2.5], ["doesn't like", -1], ['not like', -1],
    ['high prices', -2], ['prices are high', -2], ['prices are very high', -2.5], ['price is high', -2], ['price is very high', -2.5], ['prices were high', -2], ['too high', -2],
    ['gone down', -2.5], ['went down', -2], ['going down', -2], ['below expectations', -3], ['below the expectation', -3], ['below the expectations', -3], ['below my expectations', -3],
    ['be my last', -3], ['be our last', -3], ['not allowed', -1.5], ['used to be better', -2.5], ['not what it used to be', -3], ['out of stock', -1], ['sold out', -0.5], ['not fresh', -2.5], ['not professional', -3], ['not fair', -2],
];

const POSITIVE_PHRASES: [string, number][] = [
    ['highly recommend', 4], ['highly recommended', 4], ['strongly recommend', 4], ['definitely recommend', 4],
    ["can't recommend enough", 5], ["can't recommend them enough", 5], ['above and beyond', 4],
    ['exceeded expectations', 4], ['exceeded my expectations', 4], ['exceeded our expectations', 4],
    ['five stars', 4], ['5 stars', 4], ['5 star', 3], ['five star', 3], ['10 10', 3], ['top notch', 4], ['first class', 3], ['world class', 4],
    ['on point', 3], ['best in town', 4], ['best in the city', 4], ['best ever', 4], ['the best', 3], ['life changing', 4],
    ['game changer', 4], ['hidden gem', 4], ['pleasant surprise', 3], ['pleasantly surprised', 3], ['blown away', 4],
    ["can't say enough", 4], ['nothing but praise', 4], ["couldn't be happier", 4], ["couldn't ask for more", 4],
    ["couldn't have asked for", 4], ["couldn't be better", 4], ['second to none', 4], ['a cut above', 3],
    ['worth every penny', 4], ['worth the money', 3], ['worth the price', 3], ['worth it', 2.5], ['worth a visit', 3],
    ['worth visiting', 3], ['well worth', 3], ['great value', 3], ['good value', 2.5], ['fair price', 2.5],
    ['fair prices', 2.5], ['reasonable price', 2], ['reasonable prices', 2], ['warm and welcoming', 3],
    ['attention to detail', 3], ['extra mile', 4], ['look forward', 2], ['looking forward', 2], ['coming back', 2],
    ['come back', 1.5], ['be back', 2], ['go back again', 2], ['will return', 2], ['must visit', 3], ['must try', 3],
    ["don't miss", 3], ['not to be missed', 3], ['never disappoints', 4], ['never disappoint', 4],
    ['did not disappoint', 3], ["didn't disappoint", 3], ["doesn't disappoint", 3], ['not disappointed', 2.5],
    ["won't be disappointed", 3], ['will not be disappointed', 3], ['no complaints', 3], ['no complaint', 3], ['zero complaints', 3], ['zero issues', 2.5], ['zero problems', 2.5],
    ['no issues', 2.5], ['no issue', 2.5], ['no problem', 2], ['no problems', 2.5], ['no hassle', 3], ['hassle free', 3],
    ['no hesitation', 3], ['without hesitation', 3], ['not a single mistake', 3], ['no worries', 2], ['no bs', 2], ['not bad', 1],
    ['no games', 2], ['i like', 1.8], ['we like', 1.8], ['really like', 2], ['i liked', 1.8], ['top dollar', 2.5], ['one of the top', 2.5], ['high quality', 2.5],
    ['highest quality', 3], ['high standard', 2.5], ['high standards', 2.5], ['so sweet', 2], ['very sweet', 1.5], ['no introduction', 2], ['no hidden fees', 3], ['nothing to complain', 3], ['on time', 2], ['same day', 1.5], ['showed up', 0.5], ['well done', 3],
    ['good job', 3], ['great job', 3], ['keep it up', 3], ['keep up', 2], ['thumbs up', 3], ['shout out', 2.5],
    ['special thanks', 2.5], ['big thanks', 2.5], ['many thanks', 2.5], ['thank you', 1.5], ['well executed', 2], ['made my day', 3],
    ['made our night', 3], ['made my night', 3], ['taken care of', 1], ['took care of', 2], ['takes care of', 2], ['made sure', 1.5],
    ['feel at home', 3], ['felt at home', 3], ['easy to work with', 3], ['easy to deal with', 3], ['pain free', 2], ['stress free', 3],
    ['generous portions', 2.5],
];

// Neutral multi-word expressions: matched so that their words are not scored.
const NEUTRAL_PHRASES = ['junk car', 'junk cars', 'junk my car', 'scrap car', 'pretty much', 'kind of', 'sort of', 'a kind', 'hot chocolate', 'hot and sour', 'sweet and sour', 'fine dining', 'cold cuts',
    'at best', 'best friend', 'best regards', 'good morning', 'good evening', 'more than', 'nice to have', 'no longer', 'no matter', 'supposed to',
    'happy hour', 'happy birthday', 'fast food', 'well as', 'free of charge', 'good faith', 'good amount', 'great deal of', 'miss a', 'nothing but'];

const WORD_SCORES: Record<string, number> = {
    // Strong negatives
    terrible: -4, terribly: -3, horrible: -4, horribly: -4, horrendous: -4, awful: -4, dreadful: -4, atrocious: -4,
    abysmal: -4, disgusting: -4, disgusted: -4, disgraceful: -4, disgrace: -4, revolting: -4, appalling: -4, pathetic: -3,
    worst: -4, hate: -3, hated: -3, angry: -3, furious: -4, outraged: -4, outrageous: -3, unacceptable: -3,
    inexcusable: -4, deplorable: -4, abominable: -4, inedible: -4, catastrophe: -4, catastrophic: -4, disaster: -4, nightmare: -4,
    scam: -4, scams: -4, scammed: -4, scammer: -4, scammers: -4, scamming: -4, fraud: -5, frauds: -5, fraudulent: -5,
    liar: -4, liars: -4, lied: -4, lying: -3, lies: -3, lie: -3, dishonest: -4, dishonesty: -4, deceptive: -4, deceived: -4, deceiving: -3,
    crook: -4, crooks: -4, thief: -5, thieves: -5, stole: -4, stolen: -3, steal: -3, stealing: -4, cheat: -3, cheated: -4, cheating: -3,
    robbed: -4, robbery: -4, ripoff: -4, beware: -4, avoid: -3, unsafe: -4, dangerous: -3, racist: -5, racism: -5, sexist: -5, discrimination: -5,
    discriminated: -5, harassed: -5, harassment: -5, threatened: -5, threatening: -4, insulted: -4, insulting: -4, humiliated: -4, humiliating: -4,
    manipulate: -3, manipulated: -3, manipulative: -3, misleading: -3, misled: -3, mislead: -3, garbage: -3, trash: -3, joke: -2,
    lawsuit: -3, sue: -3, sued: -3, illegal: -3, shameful: -3, shame: -2, ashamed: -3, bitter: -1.5, blame: -2, spoiled: -3, rotten: -4, moldy: -4, cockroach: -4, cockroaches: -4,
    hair: -0.5, vomit: -4, poisoned: -4, poisoning: -4,
    // Moderate negatives
    bad: -2.5, badly: -2.5, poor: -2.5, poorly: -2.5, disappointing: -3, disappointed: -3, disappointment: -3, disappoint: -2, disappoints: -2,
    mediocre: -2, subpar: -2, lackluster: -2, underwhelming: -2, underwhelmed: -2, frustrating: -3, frustrated: -3, frustration: -2,
    annoying: -2, annoyed: -2, irritating: -2, irritated: -2, unpleasant: -2.5, uncomfortable: -2, embarrassing: -2, embarrassed: -2,
    rude: -3, rudely: -3, rudeness: -3, disrespectful: -3, disrespect: -3, dismissive: -2, arrogant: -3, arrogance: -3, condescending: -3,
    unfriendly: -3, unwelcoming: -3, inhospitable: -3, impolite: -3, unhelpful: -2.5, unprofessional: -3, incompetent: -3, incompetence: -3,
    careless: -2, negligent: -3, negligence: -3, neglected: -2.5, ignored: -2.5, ignoring: -2.5, ignore: -2, unorganized: -2, disorganized: -2, chaotic: -2,
    slow: -1.5, slowly: -1, delayed: -2, delay: -1.5, delays: -2, late: -1.5, dirty: -2.5, filthy: -3.5, unclean: -2.5, messy: -2, smelly: -2.5, smelled: -1.5, stained: -1.5, stains: -1.5,
    stain: -1.5, unhygienic: -3.5, overpriced: -2.5, overcharged: -3, overcharge: -3, overcharging: -3, expensive: -1.5, pricey: -1.5, pricy: -1.5, exaggerated: -1.5,
    overrated: -2.5, overhyped: -2, stale: -2.5, bland: -2, tasteless: -2.5, flavorless: -2.5, undercooked: -2.5, overcooked: -2.5, raw: -0.5, burnt: -2, burned: -1.5,
    soggy: -2, greasy: -1.5, chewy: -1, mushy: -1.5, unappetizing: -3, watery: -1.5, salty: -1, dry: -1,
    broken: -2, broke: -1.5, damaged: -2.5, damage: -2, ruined: -3, ruin: -3, destroyed: -3, defective: -3, useless: -3, worthless: -3, pointless: -2.5,
    waste: -2.5, wasted: -2.5, wasting: -2.5, refused: -2, refuse: -1.5, refuses: -2, denied: -1.5, complaint: -1.5, complaints: -1.5, complained: -1.5,
    complain: -1.5, problem: -1.5, problems: -1.5, issue: -1, issues: -1, mistake: -1.5, mistakes: -1.5, error: -1.5, errors: -1.5, wrong: -1.5, fail: -2.5,
    failed: -2.5, failure: -3, lack: -1.5, lacked: -1.5, lacking: -1.5, lacks: -1.5, unfortunately: -1.5, sadly: -1.5, regret: -2.5, regretted: -2.5, upset: -2.5, sad: -2,
    unhappy: -2.5, unsatisfied: -2.5, dissatisfied: -3, unfair: -2.5, unreasonable: -2.5, unreliable: -3, ridiculous: -3, ridiculously: -2.5, absurd: -2.5, nonsense: -2.5,
    attitude: -1, yelled: -3, yelling: -3, shouted: -2.5, shouting: -2.5, screaming: -2.5, argued: -2, argue: -1.5, aggressive: -2.5, hostile: -3,
    noisy: -1.5, loud: -1, crowded: -1, cramped: -1.5, uninspiring: -2, boring: -2, dull: -1.5, depressing: -2.5, weird: -1.5, confusing: -1.5, confused: -1.5, confusion: -1.5,
    shady: -3, sketchy: -3, suspicious: -2, lowball: -3, lowballed: -3, unethical: -4, untrustworthy: -4, bothered: -1.5, shocked: -1.5, shocking: -2, shockingly: -2, unwilling: -1.5,
    cancelled: -1.5, canceled: -1.5, tiny: -1, minuscule: -1.5, declined: -1, worse: -2.5, worsened: -2.5, deteriorated: -2.5, dropping: -1, basic: -1, ordinary: -1, inadequate: -2, insufficient: -1.5,
    // Mild negatives
    okay: -0.3, ok: -0.3, meh: -1.5, average: -1,
    // Mild positives
    good: 1.8, nice: 1.8, nicely: 1.5, decent: 1, fine: 0.8, alright: 0.5, pleasant: 2, satisfactory: 1, adequate: 0.5, acceptable: 0.3, solid: 1.5,
    better: 0.7, improved: 1.5, easy: 1.5, easily: 1.5, simple: 0.8, smooth: 2, smoothly: 2, seamless: 2.5, quick: 1.5, quickly: 1.5, fast: 1.5, prompt: 2, promptly: 2,
    timely: 1.5, punctual: 2, convenient: 1.5, comfortable: 1.5, cozy: 2, relaxing: 2, relaxed: 1.5, calm: 1, warm: 1, warmth: 1.5, generous: 2, fair: 1.5, honest: 2.5, honesty: 2.5, honestly: 0,
    reasonable: 1.5, affordable: 2, clean: 1.8, neat: 1.5, tidy: 1.5, fresh: 1.8, hot: 0, tender: 1, crispy: 0.5, authentic: 1.5, rich: 0.8, elegant: 2, elegance: 2, classy: 2, luxurious: 1.5, stylish: 1.5,
    modern: 0.8, unique: 1.2, cool: 1.2, fun: 2, interesting: 1, liked: 1.8, cute: 1.5, luxury: 1.5, fancy: 1, distinguished: 2, distinctive: 1.5, sophisticated: 1.5,
    romantic: 1.5, finest: 3, deliciousness: 2.5, balanced: 1, skillful: 2, speedy: 1.5,
    // Moderate positives
    great: 2.5, greatly: 1.5, greatest: 3, excellent: 3, excellence: 3, wonderful: 3, wonderfully: 3, fantastic: 3, awesome: 3, amazing: 3, amazingly: 3, outstanding: 3, superb: 3,
    brilliant: 3, marvelous: 3, exceptional: 3, exceptionally: 2, impressive: 2.5, impressed: 2.5, remarkable: 2.5, delightful: 2.5, delighted: 2.5, lovely: 2.5, beautiful: 2.5, beautifully: 2.5,
    gorgeous: 3, stunning: 3, perfect: 3, perfectly: 3, perfection: 3.5, phenomenal: 3.5, incredible: 3, incredibly: 1, magnificent: 3, splendid: 3, stellar: 3, fabulous: 3, exquisite: 3, divine: 3,
    superior: 2.5, best: 3, favorite: 2.5, favourite: 2.5, friendly: 2.3, friendliest: 3, friendliness: 2, helpful: 2.3, professional: 2.3, professionally: 2.3, professionalism: 2.5, courteous: 2.5, polite: 2.3,
    respectful: 2.3, kind: 2, kindness: 2.5, caring: 2.3, welcoming: 2.5, welcomed: 1.5, hospitable: 2.5, hospitality: 1.5, accommodating: 2.3, cooperative: 2, charming: 2, cheerful: 2, attentive: 2.3, knowledgeable: 2.3,
    efficient: 2.3, efficiently: 2.3, thorough: 2, reliable: 2.5, trustworthy: 3, dependable: 2.5, skilled: 2, talented: 2.3, delicious: 2.7, tasty: 2.3, yummy: 2.3, flavorful: 2.3, enjoyed: 2.3, enjoy: 1.5, enjoyable: 2.3,
    memorable: 2.5, unforgettable: 3, happy: 2.3, happier: 2, pleased: 2.3, satisfied: 2.3, grateful: 2.5, thankful: 2.3, thanks: 1.8, thank: 1.5, appreciate: 1.8, appreciated: 1.8, blessed: 2, bravo: 3, kudos: 3, compliments: 2,
    recommend: 2.5, recommended: 2, wow: 2, bless: 2, inviting: 1.5, refined: 1.5, vibrant: 1.5, flawlessly: 4, standout: 2, highlight: 1.5, consistently: 0.5, legit: 2, champion: 2, champ: 2, helped: 1.2, patient: 1.5,
    // Strong positives
    love: 3, loved: 3, loves: 2.5, adore: 3, adored: 3, treasure: 2, extraordinary: 3.5, flawless: 4, impeccable: 4, spectacular: 3.5, sublime: 3.5, unmatched: 3, unbeatable: 3,
};

const EMOJI_SCORES: Record<string, number> = {
    '👍': 2, '👌': 2, '❤': 2.5, '😍': 3, '🥰': 3, '🌟': 2, '🔥': 1.5, '👏': 2, '💯': 2.5, '😊': 1.5, '😋': 2, '🤩': 3, '💖': 2.5, '💕': 2, '🤍': 1.5, '💙': 2,
    '💚': 2, '💛': 2, '💜': 2, '😁': 1.5, '😀': 1.5, '😃': 1.5, '😄': 1.5, '🙂': 0.5, '😘': 2, '🙏': 1, '🫰': 1.5, '🎉': 1.5, '🏆': 2,
    '👎': -3, '😡': -3, '😠': -3, '🤬': -4, '🤮': -4, '🤢': -4, '😤': -2, '😞': -2, '😔': -2, '😢': -2, '😭': -1, '💔': -2.5, '😒': -2, '🙄': -2, '😕': -1.5, '☹': -2, '🙁': -1.5, '🤡': -3, '💩': -3,
};

const NEGATORS = new Set([
    'not', 'no', 'never', 'neither', 'nor', 'nobody', 'nothing', 'nowhere', 'hardly', 'barely', 'scarcely', 'cannot', 'without', 'none', 'isnt', 'arent', 'dont',
    'doesnt', 'didnt', 'wasnt', 'werent', 'wont', 'wouldnt', 'shouldnt', 'cant', 'couldnt', 'aint', 'havent', 'hasnt', 'hadnt', 'far',
]);

const INTENSIFIERS: Record<string, number> = {
    very: 1.3, really: 1.25, extremely: 1.5, incredibly: 1.5, absolutely: 1.4, totally: 1.3, completely: 1.3, utterly: 1.4, truly: 1.3, quite: 1.1, particularly: 1.2,
    especially: 1.2, remarkably: 1.3, exceptionally: 1.4, so: 1.2, such: 1.2, super: 1.3, too: 1.2, highly: 1.3, genuinely: 1.2, beyond: 1.3, always: 1.1,
};

const DIMINISHERS: Record<string, number> = {
    somewhat: 0.6, slightly: 0.5, almost: 0.7, nearly: 0.8, fairly: 0.8, rather: 0.8, bit: 0.6, little: 0.6, partly: 0.6, mostly: 0.9,
};

// Words that open a clause with its own polarity.
const CONTRAST = new Set(['but', 'however', 'although', 'though', 'except', 'yet', 'despite', 'whereas', 'otherwise']);

// Frequent English function words, used only to decide whether the lexicon applies.
const ENGLISH_MARKERS = new Set(['the', 'and', 'is', 'was', 'were', 'are', 'a', 'an', 'i', 'it', 'to', 'of', 'for', 'in', 'my', 'we', 'you', 'they', 'with', 'this', 'that', 'very', 'at', 'on',
    'had', 'have', 'has', 'our', 'their', 'your', 'he', 'she', 'but', 'so', 'be', 'from', 'by', 'not', 'all', 'as', 'me', 'us', 'his', 'her', 'who', 'would', 'will', 'just', 'there', 'when', 'food', 'service', 'place', 'staff', 'people', 'car']);

interface PhraseEntry { tokens: string[]; score: number; text: string }
const PHRASES: Map<string, PhraseEntry[]> = (() => {
    const map = new Map<string, PhraseEntry[]>();
    const add = (text: string, score: number) => {
        const tokens = text.split(' ');
        const list = map.get(tokens[0]) || [];
        list.push({ tokens, score, text });
        map.set(tokens[0], list);
    };
    NEGATIVE_PHRASES.forEach(([p, s]) => add(p, s));
    POSITIVE_PHRASES.forEach(([p, s]) => add(p, s));
    NEUTRAL_PHRASES.forEach(p => add(p, 0));
    map.forEach(list => list.sort((a, b) => b.tokens.length - a.tokens.length));
    return map;
})();

export interface SentimentResult {
    score: number;        // -5 to +5 normalized
    compound: number;     // -1 to +1
    label: 'POSITIVE' | 'NEGATIVE' | 'NEUTRAL' | 'MIXED';
    confidence: number;   // 0-1
    positiveWords: string[];
    negativeWords: string[];
    emotion: string;
    aspects: { aspect: string; sentiment: string; score: number }[];
    language: 'en' | 'other' | 'none';
    textScore: number;    // polarity of the words alone, -1 to +1, ignoring the rating
}

export interface Clause {
    text: string;
    tokens: string[];
    positive: number;
    negative: number;
    score: number;
}

interface ScoredClause extends Clause {
    posWords: string[];
    negWords: string[];
}

const TOKEN_RE = /[\p{L}\p{M}\p{N}]+(?:'[\p{L}\p{M}]+)*|[.!?;,:()\n…،。！？]|\p{Extended_Pictographic}/gu;
const EMOJI_RE = /\p{Extended_Pictographic}/gu;
const BREAK_RE = /^[.!?;,:()\n…،。！？]$/;

function normalizeText(text: string): string {
    return text.replace(/[’‘`´]/g, "'").replace(/[-‐‑–—/]/g, ' ');
}

/** "sooo gooood" -> "so good": drops letters repeated for emphasis. */
function squashRepeats(word: string): string {
    if (!/([a-z])\1\1/.test(word)) return word;
    const twice = word.replace(/([a-z])\1{2,}/g, '$1$1');
    return WORD_SCORES[twice] !== undefined ? twice : word.replace(/([a-z])\1{2,}/g, '$1');
}

export function isNegator(word: string): boolean {
    return NEGATORS.has(word) || word.endsWith("n't");
}

/** Splits a review into clauses and scores each one on its own. */
export function scoreClauses(text: string): ScoredClause[] {
    const raw = normalizeText(text).match(TOKEN_RE) || [];
    const groups: string[][] = [[]];
    for (const token of raw) {
        const lower = squashRepeats(token.toLowerCase());
        if (BREAK_RE.test(token)) {
            if (groups[groups.length - 1].length) groups.push([]);
        } else if (CONTRAST.has(lower) && groups[groups.length - 1].length) {
            groups.push([lower]);
        } else {
            groups[groups.length - 1].push(lower);
        }
    }
    return groups.filter(g => g.length).map(scoreTokens);
}

function scoreTokens(tokens: string[]): ScoredClause {
    let positive = 0, negative = 0;
    const posWords: string[] = [];
    const negWords: string[] = [];
    const add = (value: number, word: string) => {
        if (value > 0) { positive += value; posWords.push(word); }
        else if (value < 0) { negative -= value; negWords.push(word); }
    };

    let i = 0;
    while (i < tokens.length) {
        const token = tokens[i];

        const phrase = PHRASES.get(token)?.find(p => p.tokens.every((t, k) => tokens[i + k] === t));
        if (phrase) {
            // "not worth it" is matched whole; "wasn't well worth" still needs the flip.
            const flipped = phrase.score > 0 && isNegated(tokens, i);
            add(flipped ? -phrase.score * 0.7 : phrase.score, phrase.text);
            i += phrase.tokens.length;
            continue;
        }

        const emoji = EMOJI_SCORES[token];
        if (emoji !== undefined) { add(emoji, token); i++; continue; }

        const base = Object.prototype.hasOwnProperty.call(WORD_SCORES, token) ? WORD_SCORES[token] : 0;
        if (base !== 0) {
            const prev = i > 0 ? tokens[i - 1] : '';
            const weight = INTENSIFIERS[prev] ?? DIMINISHERS[prev] ?? 1;
            const remedied = TROUBLE.has(token) ? remedyScore(tokens, i) : null;
            let value = remedied ?? base * weight;
            if (remedied === null && isNegated(tokens, i)) value = base > 0 ? -value * 0.8 : -value * 0.4;
            add(value, token);
        }
        i++;
    }

    return { text: tokens.join(' '), tokens, positive, negative, score: positive - negative, posWords, negWords };
}

const TROUBLE = new Set(['problem', 'problems', 'issue', 'issues', 'trouble', 'mistake', 'mistakes', 'error', 'errors']);
const REMEDY = new Set(['fix', 'fixed', 'fixes', 'fixing', 'solve', 'solved', 'solves', 'solving', 'resolve', 'resolved', 'resolves', 'resolving', 'rectified', 'corrected', 'sorted']);
const PREVENTS_REMEDY = new Set(['refused', 'refuse', 'refuses', 'failed', 'fail', 'fails', 'unable', 'without', 'instead']);

/**
 * "They fixed my problem" and "the issue was resolved" are praise, "could not fix the
 * issue" is not. Null when the trouble is mentioned without a remedy.
 */
function remedyScore(tokens: string[], index: number): number | null {
    for (let j = Math.max(0, index - 4); j <= Math.min(tokens.length - 1, index + 4); j++) {
        if (!REMEDY.has(tokens[j])) continue;
        const before = tokens.slice(Math.max(0, j - 3), j);
        return before.some(t => isNegator(t) || PREVENTS_REMEDY.has(t)) ? -2 : 1.5;
    }
    return null;
}

function isNegated(tokens: string[], index: number): boolean {
    for (let j = index - 1; j >= Math.max(0, index - 3); j--) {
        if (!isNegator(tokens[j])) continue;
        if (tokens[j] === 'not' && tokens[j + 1] === 'only') return false;
        if (tokens[j] === 'far' && tokens[j + 1] !== 'from') return false;
        return true;
    }
    return false;
}

function detectLanguage(text: string): SentimentResult['language'] {
    const words = (normalizeText(text).match(/[\p{L}\p{M}]+(?:'[\p{L}]+)*/gu) || []).map(w => w.toLowerCase());
    if (words.length === 0) return 'none';
    const known = words.filter(w => ENGLISH_MARKERS.has(w) || WORD_SCORES[w] !== undefined || NEGATORS.has(w)).length;
    const latin = words.filter(w => /^[a-z']+$/.test(w)).length;
    if (latin / words.length < 0.5) return 'other';
    if (words.length >= 5 && known / words.length < 0.12) return 'other';
    return 'en';
}

export function analyzeSentiment(text: string | null | undefined, rating?: number): SentimentResult {
    const hasRating = typeof rating === 'number' && rating >= 1 && rating <= 5;
    const prior = hasRating ? (rating! - 3) / 2 : 0;

    if (!text || text.trim().length === 0) {
        const compound = prior * 0.75;
        return {
            score: round(compound * 4, 3), compound: round(compound, 4), label: labelFromRating(hasRating ? rating : undefined),
            confidence: hasRating ? 0.3 : 0, positiveWords: [], negativeWords: [],
            emotion: emotionFromRating(hasRating ? rating : undefined), aspects: [], language: 'none', textScore: 0,
        };
    }

    const language = detectLanguage(text);
    const clauses = language === 'other' ? scoreClauses((text.match(EMOJI_RE) || []).join(' ')) : scoreClauses(text);
    const positive = clauses.reduce((s, c) => s + c.positive, 0);
    const negative = clauses.reduce((s, c) => s + c.negative, 0);
    const posWords = [...new Set(clauses.flatMap(c => c.posWords))];
    const negWords = [...new Set(clauses.flatMap(c => c.negWords))];

    const total = positive + negative;
    const textScore = total > 0 ? (positive - negative) / (total + 1) : 0;

    // The more the text says, the more it counts, but never above 60% when a rating exists.
    const evidence = Math.min(1, total / 4);
    const textWeight = hasRating ? 0.6 * evidence : evidence;
    const compound = hasRating
        ? textWeight * textScore + (1 - textWeight) * prior * 0.75
        : textWeight * textScore;

    const label = decideLabel({ positive, negative, compound, textScore, rating: hasRating ? rating : undefined });

    return {
        score: round(compound * 5, 3),
        compound: round(compound, 4),
        label,
        confidence: round(Math.min(1, evidence * 0.6 + (hasRating ? 0.3 : 0) + (label === 'MIXED' ? -0.1 : 0.1)), 2),
        positiveWords: posWords.slice(0, 10),
        negativeWords: negWords.slice(0, 10),
        emotion: detectEmotion(clauses, label, hasRating ? rating : undefined),
        aspects: extractAspects(clauses),
        language,
        textScore: round(textScore, 4),
    };
}

function decideLabel(input: { positive: number; negative: number; compound: number; textScore: number; rating?: number }): SentimentResult['label'] {
    const { positive, negative, compound, textScore, rating } = input;
    const weaker = Math.min(positive, negative);
    const stronger = Math.max(positive, negative);

    if (stronger === 0) return labelFromRating(rating);

    // Real praise and real criticism in the same review. The further the rating is
    // from the middle, the more balanced the two sides must be.
    const needed = rating === 1 || rating === 5 ? 0.85 : rating === 2 ? 0.5 : rating === 3 ? 0.22 : 0.3;
    if (weaker >= 1.5 && weaker / stronger >= needed) return 'MIXED';

    if (rating === undefined) return textScore > 0.2 ? 'POSITIVE' : textScore < -0.2 ? 'NEGATIVE' : 'NEUTRAL';

    // The words may contradict the stars only when they are clear and one-sided.
    if (rating >= 4) return negative >= 4 && positive < negative * 0.3 ? 'NEGATIVE' : 'POSITIVE';
    // Praise next to one or two stars is a reviewer who liked parts of the visit.
    if (rating <= 2) return positive >= 4 && negative < positive * 0.3 ? 'MIXED' : 'NEGATIVE';
    return compound >= 0.12 ? 'POSITIVE' : compound <= -0.12 ? 'NEGATIVE' : 'NEUTRAL';
}

function labelFromRating(rating?: number): SentimentResult['label'] {
    if (rating === undefined) return 'NEUTRAL';
    return rating >= 4 ? 'POSITIVE' : rating <= 2 ? 'NEGATIVE' : 'NEUTRAL';
}

function emotionFromRating(rating?: number): string {
    if (rating === undefined) return 'Neutral';
    return rating >= 4 ? 'Satisfaction' : rating <= 2 ? 'Dissatisfaction' : 'Neutral';
}

const NEGATIVE_EMOTIONS: [string, string[]][] = [
    ['Distrust', ['scam', 'scams', 'scammed', 'scammer', 'scammers', 'fraud', 'crook', 'crooks', 'liar', 'liars', 'lied', 'lie', 'lies', 'lying', 'cheat', 'cheated', 'dishonest', 'shady', 'stole', 'misleading', 'bait']],
    ['Anger', ['angry', 'furious', 'outraged', 'unacceptable', 'disgusted', 'disgusting', 'rude', 'disrespectful', 'insulting', 'insulted', 'humiliating', 'yelled', 'yelling', 'racist', 'disgrace', 'pathetic', 'arrogant', 'worst']],
    ['Frustration', ['frustrated', 'frustrating', 'annoying', 'annoyed', 'irritating', 'waited', 'waiting', 'slow', 'wasted', 'waste', 'ridiculous', 'useless', 'pointless', 'incompetent', 'delayed', 'ignored', 'refused']],
    ['Disappointment', ['disappointed', 'disappointing', 'disappointment', 'unfortunately', 'underwhelming', 'mediocre', 'overrated', 'expected', 'sadly', 'regret', 'bland', 'tasteless', 'average']],
    ['Concern', ['unsafe', 'dangerous', 'scared', 'worried', 'concerning', 'alarming', 'beware', 'warning', 'hazard', 'sick', 'poisoning']],
];
const POSITIVE_EMOTIONS: [string, string[]][] = [
    ['Joy', ['amazing', 'wonderful', 'fantastic', 'love', 'loved', 'awesome', 'delighted', 'happy', 'thrilled', 'enjoyed', 'beautiful', 'perfect', 'incredible', 'delicious', 'lovely']],
    ['Gratitude', ['thank', 'thanks', 'grateful', 'appreciate', 'appreciated', 'thankful', 'blessed', 'kudos', 'compliments']],
    ['Trust', ['reliable', 'professional', 'professionalism', 'trustworthy', 'honest', 'honesty', 'dependable', 'consistent', 'integrity', 'legit', 'recommend', 'recommended']],
    ['Surprise', ['surprised', 'surprise', 'unexpected', 'wow', 'exceeded', 'astonished', 'stunned', 'speechless']],
];

function detectEmotion(clauses: ScoredClause[], label: SentimentResult['label'], rating?: number): string {
    const words = new Set(clauses.flatMap(c => c.tokens));
    const leansNegative = label === 'NEGATIVE' || (label === 'MIXED' && rating !== undefined && rating <= 3);
    const pool = leansNegative ? NEGATIVE_EMOTIONS : POSITIVE_EMOTIONS;

    let best = '';
    let bestCount = 0;
    for (const [emotion, vocabulary] of pool) {
        const count = vocabulary.filter(w => words.has(w)).length;
        if (count > bestCount) { bestCount = count; best = emotion; }
    }
    if (best && label !== 'NEUTRAL') return best;
    if (label === 'POSITIVE') return 'Satisfaction';
    if (label === 'NEGATIVE') return 'Dissatisfaction';
    return 'Neutral';
}

const ASPECT_KEYWORDS: Record<string, string[]> = {
    'Service': ['service', 'services', 'staff', 'employee', 'employees', 'team', 'crew', 'server', 'servers', 'waiter', 'waiters', 'waitress', 'waitresses', 'manager', 'management', 'receptionist', 'reception', 'hostess', 'host', 'driver', 'technician', 'hospitality'],
    'Food/Product': ['food', 'meal', 'meals', 'dish', 'dishes', 'menu', 'taste', 'tasted', 'flavor', 'flavors', 'flavour', 'product', 'products', 'item', 'items', 'quality', 'dessert', 'desserts', 'drink', 'drinks', 'coffee'],
    'Price': ['price', 'prices', 'priced', 'pricing', 'cost', 'costs', 'expensive', 'cheap', 'affordable', 'value', 'overpriced', 'pricey', 'money', 'quote', 'quoted', 'charged', 'overcharged', 'fee', 'fees', 'bill'],
    'Cleanliness': ['clean', 'cleanliness', 'dirty', 'filthy', 'hygiene', 'hygienic', 'unhygienic', 'sanitary', 'spotless', 'tidy', 'messy', 'smell', 'smelled'],
    'Atmosphere': ['atmosphere', 'ambiance', 'ambience', 'vibe', 'vibes', 'decor', 'décor', 'music', 'lighting', 'cozy', 'interior', 'setting', 'noise', 'noisy', 'loud'],
    'Wait Time': ['wait', 'waited', 'waiting', 'slow', 'fast', 'quick', 'quickly', 'prompt', 'promptly', 'delay', 'delayed', 'late', 'timely', 'punctual', 'hours'],
    'Location': ['location', 'located', 'parking', 'accessible', 'neighborhood', 'neighbourhood', 'view'],
    'Communication': ['communication', 'communicate', 'communicated', 'response', 'responded', 'respond', 'called', 'calling', 'email', 'phone', 'voicemail', 'answer', 'answered', 'contacted'],
};
const ASPECT_LOOKUP: Map<string, string> = new Map(
    Object.entries(ASPECT_KEYWORDS).flatMap(([aspect, words]) => words.map(w => [w, aspect] as [string, string]))
);

export function aspectsInClause(tokens: string[]): string[] {
    const found = new Set<string>();
    tokens.forEach(t => { const aspect = ASPECT_LOOKUP.get(t); if (aspect) found.add(aspect); });
    return [...found];
}

function extractAspects(clauses: ScoredClause[]): { aspect: string; sentiment: string; score: number }[] {
    const totals = new Map<string, { score: number; mentions: number }>();
    clauses.forEach(clause => {
        aspectsInClause(clause.tokens).forEach(aspect => {
            const entry = totals.get(aspect) || { score: 0, mentions: 0 };
            entry.score += clause.score;
            entry.mentions++;
            totals.set(aspect, entry);
        });
    });
    return [...totals].map(([aspect, { score, mentions }]) => {
        const average = score / mentions;
        return {
            aspect,
            sentiment: average > 0.5 ? 'positive' : average < -0.5 ? 'negative' : 'neutral',
            score: round(average, 2),
        };
    });
}

function round(value: number, digits: number): number {
    return parseFloat(value.toFixed(digits));
}

// ============================================================
// READABILITY
// ============================================================
export function computeReadability(text: string): { fleschKincaid: number; avgSentenceLength: number; avgWordLength: number } {
    const sentences = text.split(/[.!?]+/).filter(s => s.trim().length > 0);
    const words = text.split(/\s+/).filter(w => w.length > 0);
    const syllableCount = words.reduce((sum, w) => sum + countSyllables(w), 0);

    const avgSentLen = sentences.length ? words.length / sentences.length : words.length;
    const avgSyllPerWord = words.length ? syllableCount / words.length : 1;
    const avgWordLen = words.length ? words.reduce((s, w) => s + w.length, 0) / words.length : 0;

    // Flesch-Kincaid Grade Level
    const fk = 0.39 * avgSentLen + 11.8 * avgSyllPerWord - 15.59;

    return {
        fleschKincaid: round(Math.max(0, fk), 1),
        avgSentenceLength: round(avgSentLen, 1),
        avgWordLength: round(avgWordLen, 1),
    };
}

function countSyllables(word: string): number {
    word = word.toLowerCase().replace(/[^a-z]/g, '');
    if (word.length <= 2) return 1;
    word = word.replace(/(?:[^laeiouy]es|ed|[^laeiouy]e)$/, '');
    word = word.replace(/^y/, '');
    const matches = word.match(/[aeiouy]{1,2}/g);
    return matches ? matches.length : 1;
}
