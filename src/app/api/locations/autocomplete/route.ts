import { NextResponse } from 'next/server';
import { Country, State, City } from 'country-state-city';
import { logger } from '@/lib/logger';
import { findPostalCodesByPrefix, getAvailableCountries } from '@/lib/postalLookup';

const MAX_CITIES_WITHOUT_STATE = 2000;

export async function GET(request: Request) {
    const { searchParams } = new URL(request.url);
    const query = (searchParams.get('q') || '').trim().toLowerCase();
    const type = searchParams.get('type') || 'city'; // 'city', 'state', 'country', 'postal'
    const countryCode = searchParams.get('countryCode');
    const stateCode = searchParams.get('stateCode');
    const matches = (name: string) => !query || name.toLowerCase().includes(query);

    try {
        if (type === 'country') {
            const postal = getAvailableCountries();
            return NextResponse.json(Country.getAllCountries().filter(c => matches(c.name)).map(c => ({
                label: c.name,
                value: c.isoCode,
                emoji: c.flag,
                postalCodes: postal[c.isoCode] || 0
            })));
        }

        if (type === 'state') {
            if (!countryCode) return NextResponse.json([]);
            return NextResponse.json(State.getStatesOfCountry(countryCode).filter(s => matches(s.name)).map(s => ({
                label: s.name,
                value: s.isoCode
            })));
        }

        if (type === 'city') {
            if (!countryCode) return NextResponse.json([]);
            const cities = stateCode
                ? City.getCitiesOfState(countryCode, stateCode)
                : City.getCitiesOfCountry(countryCode) || [];

            const seen = new Set<string>();
            const unique = cities.filter(c => {
                if (!matches(c.name) || seen.has(c.name)) return false;
                seen.add(c.name);
                return true;
            });
            return NextResponse.json((stateCode ? unique : unique.slice(0, MAX_CITIES_WITHOUT_STATE)).map(c => ({
                label: c.name,
                value: c.name,
                lat: c.latitude,
                lng: c.longitude
            })));
        }

        if (type === 'postal') {
            if (!countryCode || !query) return NextResponse.json([]);
            return NextResponse.json(findPostalCodesByPrefix(countryCode, query).map(p => ({
                label: `${p.postalCode} — ${p.placeName}`,
                value: p.postalCode,
                lat: p.lat,
                lng: p.lng
            })));
        }

        return NextResponse.json([]);
    } catch (error) {
        logger.error('Location lookup failed', 'GEOCODER', { type, countryCode, error: String(error) });
        return NextResponse.json({ error: 'Failed to fetch locations' }, { status: 500 });
    }
}
