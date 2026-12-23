import { describe, expect, it, vi } from 'vitest';
import { classifyLookup, resolveLink } from '@/lib/mapsLookup';
import { isGoogleHost } from '@/lib/mapsPage';
import { countryAt } from '@/lib/countryAt';

vi.mock('@/lib/logger', () => ({ logger: { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() } }));

const CID = '197653116721562462';
const HEX = '0x89c25853c46c584d:0x2be347662f0035e';
const PLACE_ID = 'ChIJTVhsxFNYwokRXgPwYnY0vgI';

describe('classifyLookup', () => {
    it.each([
        `https://www.google.com/maps/place/Bird+%26+Branch/@40.76,-73.99,17z/data=!3m1!4b1!4m6!3m5!1s${HEX}!8m2!3d40.7602998!4d-73.9907758!16s%2Fg%2F11hbtg2w_k?entry=ttu`,
        `https://www.google.com/maps/place/Bird/data=!4m2!3m1!1s${encodeURIComponent(HEX)}?sa=X`,
        `https://www.google.com/maps?cid=${CID}`,
        `https://maps.google.com/?cid=${CID}&hl=de`,
        `https://www.google.co.uk/maps/place/?q=place_id:${PLACE_ID}`,
        `https://www.google.com/maps/search/?api=1&query=Bird&query_place_id=${PLACE_ID}`,
        `https://search.google.com/local/writereview?placeid=${PLACE_ID}`,
        `https://www.google.com/search?q=bird+branch&ludocid=${CID}#lrd=${HEX},1`,
        `https://www.google.com/search?hl=en#lrd=${HEX},1,,,`,
        `https://www.google.com/maps/dir/A/B/data=!4m14!4m13!1m5!1m1!1s0x1:0x2!1m5!1m1!1s${HEX}!3e0`,
        `https://consent.google.com/m?continue=${encodeURIComponent(`https://www.google.com/maps?cid=${CID}`)}&gl=DE`,
        PLACE_ID, HEX, CID,
    ])('finds the business in %s', input => {
        expect(classifyLookup(input)).toMatchObject({ kind: 'place', cid: CID });
    });

    it('takes the location of the business, not of the map', () => {
        const target = classifyLookup(`https://www.google.com/maps/place/Bird+%26+Branch/@1.5,2.5,17z/data=!4m6!1s${HEX}!8m2!3d40.7602998!4d-73.9907758`);
        expect(target).toMatchObject({ name: 'Bird & Branch', near: { lat: 40.7602998, lng: -73.9907758 } });
    });

    it.each([
        ['Joe\'s Pizza New York', 'Joe\'s Pizza New York'],
        ['  Café: The "Corner"  ', 'Café: The "Corner"'],
        ['joespizza.com', 'joespizza.com'],
        ['+1 212 366 1182', '+1 212 366 1182'],
        ['24/7 Plumbing', '24/7 Plumbing'],
        ['https://www.google.com/maps/search/coffee+shop/@40.7,-73.9,15z', 'coffee shop'],
        ['https://www.google.com/maps?q=coffee+shop', 'coffee shop'],
        ['https://www.google.com/maps/place/Joe%27s+Pizza/@40.7,-73.9,15z', 'Joe\'s Pizza'],
    ])('searches for %s', (input, text) => {
        expect(classifyLookup(input)).toMatchObject({ kind: 'search', text });
    });

    it('follows short links, however they were pasted', () => {
        const link = { kind: 'link', url: 'https://maps.app.goo.gl/5A5xc4qnSdL8DcVp6' };
        expect(classifyLookup('https://maps.app.goo.gl/5A5xc4qnSdL8DcVp6')).toEqual(link);
        expect(classifyLookup('maps.app.goo.gl/5A5xc4qnSdL8DcVp6')).toEqual(link);
        expect(classifyLookup('Joe\'s Pizza\nhttps://maps.app.goo.gl/5A5xc4qnSdL8DcVp6')).toEqual(link);
    });

    it.each([
        '', 'https://', 'https://example.com/maps/place/x', 'http://127.0.0.1:3000/api/settings', 'http://169.254.169.254/',
        'https://www.google.com.evil.io/maps', 'https://www.google.com@evil.io/maps', 'https://notgoogle.com/maps',
        'https://www.google.com/url?q=http://127.0.0.1/', 'file:///etc/passwd', 'javascript:alert(1)', 'a'.repeat(5000),
    ])('refuses %s', input => {
        expect(classifyLookup(input).kind).toBe('invalid');
    });
});

describe('isGoogleHost', () => {
    it('accepts Google and its shorteners only', () => {
        for (const host of ['google.com', 'www.google.co.uk', 'maps.google.com.au', 'google.sa', 'maps.app.goo.gl', 'goo.gl', 'g.co', 'g.page', 'share.google']) {
            expect(isGoogleHost(host), host).toBe(true);
        }
        for (const host of ['google.com.evil.io', 'evilgoogle.com', 'evilgoo.gl', 'google.evil', 'localhost', '127.0.0.1', '']) {
            expect(isGoogleHost(host), host).toBe(false);
        }
    });
});

describe('resolveLink', () => {
    const redirects = (hops: Record<string, string>) => vi.fn(async (url: any) => {
        const location = hops[String(url)];
        return new Response(null, { status: location ? 302 : 200, headers: location ? { location } : {} });
    }) as unknown as typeof fetch & ReturnType<typeof vi.fn>;

    it('stops as soon as the business is known', async () => {
        const fetchPage = redirects({ 'https://g.page/r/abc': 'https://g.page/r/abc/', 'https://g.page/r/abc/': `https://www.google.com/maps?cid=${CID}` });
        expect(await resolveLink('https://g.page/r/abc', fetchPage)).toMatchObject({ kind: 'place', cid: CID });
        expect(fetchPage).toHaveBeenCalledTimes(2);
    });

    it('never requests an address outside Google', async () => {
        const fetchPage = redirects({ 'https://goo.gl/x': 'http://127.0.0.1:3000/api/settings' });
        expect(await resolveLink('https://goo.gl/x', fetchPage)).toMatchObject({ kind: 'invalid' });
        expect(fetchPage).toHaveBeenCalledTimes(1);
    });

    it('gives up on a loop', async () => {
        const fetchPage = redirects({ 'https://goo.gl/x': 'https://goo.gl/x' });
        expect(await resolveLink('https://goo.gl/x', fetchPage)).toMatchObject({ kind: 'link' });
        expect(fetchPage.mock.calls.length).toBeLessThan(10);
    });
});

describe('countryAt', () => {
    it.each([
        ['Chicago', 41.8781, -87.6298, 'us'], ['London', 51.5136, -0.1365, 'gb'], ['Jeddah', 21.5433, 39.1728, 'sa'],
        ['Toronto', 43.65, -79.38, 'ca'], ['Bangalore', 12.9716, 77.5946, 'in'], ['Sydney', -33.86, 151.2, 'au'],
    ])('knows %s', async (_name, lat, lng, country) => {
        expect(await countryAt(lat, lng)).toBe(country);
    });

    it.each([
        ['Windsor, across from Detroit', 42.3149, -83.0364], ['Juárez, across from El Paso', 31.7381, -106.487],
        ['Hong Kong, missing from the data', 22.3193, 114.1694], ['the open ocean', 0, -140],
    ])('does not guess for %s', async (_name, lat, lng) => {
        expect(await countryAt(lat, lng)).toBeNull();
    });
});
