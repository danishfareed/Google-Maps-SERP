import { NextResponse } from 'next/server';
import { logger } from '@/lib/logger';
import { GeocoderError, nominatim } from '@/lib/nominatim';

/** "40.7128, -74.0060" typed or pasted instead of an address. */
function parseCoordinates(input: string): { lat: number; lng: number } | null {
    const match = input.trim().match(/^(-?\d{1,2}(?:\.\d+)?)\s*[,;\s]\s*(-?\d{1,3}(?:\.\d+)?)$/);
    if (!match) return null;
    const lat = parseFloat(match[1]);
    const lng = parseFloat(match[2]);
    return Math.abs(lat) <= 90 && Math.abs(lng) <= 180 ? { lat, lng } : null;
}

export async function GET(request: Request) {
    const { searchParams } = new URL(request.url);
    const address = searchParams.get('address')?.trim();

    if (!address) {
        return NextResponse.json({ error: 'Address is required' }, { status: 400 });
    }

    const coordinates = parseCoordinates(address);
    if (coordinates) {
        return NextResponse.json({ ...coordinates, display_name: `${coordinates.lat}, ${coordinates.lng}` });
    }

    try {
        const data = await nominatim<any[]>('search', { format: 'json', q: address, limit: 1 });

        if (data && data.length > 0) {
            return NextResponse.json({
                lat: parseFloat(data[0].lat),
                lng: parseFloat(data[0].lon),
                display_name: data[0].display_name,
            });
        }

        return NextResponse.json({ error: 'Address not found' }, { status: 404 });
    } catch (error) {
        if (error instanceof GeocoderError) {
            return NextResponse.json({ error: error.message }, { status: error.status });
        }
        logger.error('Geocoding failed', 'GEOCODER', { error: String(error) });
        return NextResponse.json({ error: 'Geocoding failed' }, { status: 500 });
    }
}
