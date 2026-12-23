import { NextResponse } from 'next/server';
import { logger } from '@/lib/logger';
import { GeocoderError, nominatim } from '@/lib/nominatim';

export async function GET(request: Request) {
    const { searchParams } = new URL(request.url);
    const lat = parseFloat(searchParams.get('lat') ?? '');
    const lng = parseFloat(searchParams.get('lng') ?? '');

    if (!(Math.abs(lat) <= 90) || !(Math.abs(lng) <= 180)) {
        return NextResponse.json({ error: 'lat and lng are required' }, { status: 400 });
    }

    try {
        // A grid point is an area, not a doorstep: 5 decimals (~1 m) lets
        // repeated runs of the same grid share one cached answer.
        const data = await nominatim('reverse', {
            format: 'jsonv2',
            lat: lat.toFixed(5),
            lon: lng.toFixed(5),
        });
        return NextResponse.json(data, {
            headers: { 'Cache-Control': 'private, max-age=2592000' },
        });
    } catch (error) {
        if (error instanceof GeocoderError) {
            return NextResponse.json({ error: error.message }, { status: error.status });
        }
        logger.error('Reverse geocoding failed', 'GEOCODER', { error: String(error) });
        return NextResponse.json({ error: 'Internal Server Error' }, { status: 500 });
    }
}
