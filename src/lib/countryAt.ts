/**
 * Which country a grid point is in, worked out offline from the bundled city list.
 *
 * Google ranks results for a country (`gl`) as well as for a location, and when
 * a request does not name one it uses the country of the visitor's IP address.
 * A scan of a Chicago business run from abroad would then show rankings nobody
 * in Chicago sees.
 */

interface CityIndex {
    countries: string[];
    lat: Float32Array;
    lng: Float32Array;
    country: Uint16Array;
    /** Territories the city list leaves out, known only by a centre point. */
    uncovered: { lat: number; lng: number }[];
}

const KM_PER_DEGREE = 111.32;
/** Beyond this the nearest city says little about the country. */
const MAX_CITY_DISTANCE = 100;
/** A foreign city about as close as the nearest one means the point is near a border. */
const BORDER_MARGIN = 20;

let index: Promise<CityIndex> | null = null;

async function buildIndex(): Promise<CityIndex> {
    const { City, Country } = await import('country-state-city');
    const cities = City.getAllCities().filter(city => city.latitude && city.longitude);
    const countries = [...new Set(cities.map(city => city.countryCode))];
    const numberOf = new Map(countries.map((code, i) => [code, i]));
    return {
        countries,
        lat: Float32Array.from(cities, city => Number(city.latitude)),
        lng: Float32Array.from(cities, city => Number(city.longitude)),
        country: Uint16Array.from(cities, city => numberOf.get(city.countryCode)!),
        uncovered: Country.getAllCountries()
            .filter(country => !numberOf.has(country.isoCode))
            .map(country => ({ lat: Number(country.latitude), lng: Number(country.longitude) })),
    };
}

/**
 * The two-letter country code, in lower case, or null when it is not clear:
 * near a border, far from any city, or in a territory without data. Leaving it
 * to Google is better than guessing there.
 */
export async function countryAt(lat: number, lng: number): Promise<string | null> {
    index ||= buildIndex();
    const { countries, lat: lats, lng: lngs, country, uncovered } = await index;

    const lngScale = Math.cos(lat * Math.PI / 180);
    const distance = (toLat: number, toLng: number) => {
        const dLat = toLat - lat;
        let dLng = Math.abs(toLng - lng);
        if (dLng > 180) dLng = 360 - dLng;
        return Math.hypot(dLat, dLng * lngScale) * KM_PER_DEGREE;
    };

    if (uncovered.some(place => distance(place.lat, place.lng) < MAX_CITY_DISTANCE)) return null;

    const nearest = new Float64Array(countries.length).fill(Infinity);
    for (let i = 0; i < lats.length; i++) {
        // Skip the exact calculation for the bulk of cities, which are nowhere near.
        if (Math.abs(lats[i] - lat) > 2) continue;
        const km = distance(lats[i], lngs[i]);
        if (km < nearest[country[i]]) nearest[country[i]] = km;
    }

    let best = 0;
    for (let i = 1; i < nearest.length; i++) if (nearest[i] < nearest[best]) best = i;
    if (nearest[best] > MAX_CITY_DISTANCE) return null;
    if (nearest.some((km, i) => i !== best && km < nearest[best] + BORDER_MARGIN)) return null;
    return countries[best].toLowerCase();
}
