'use client';

import { useState, useEffect, useRef } from 'react';
import { MapPin } from 'lucide-react';

interface AddressResolverProps {
    lat: number;
    lng: number;
}

// Addresses already looked up in this session
const addressCache = new Map<string, string>();

type QueueItem = {
    lat: number;
    lng: number;
    resolve: (address: string) => void;
    reject: (err: unknown) => void;
};

const geocodeQueue: QueueItem[] = [];
let isProcessingQueue = false;

async function requestAddress(lat: number, lng: number): Promise<string> {
    // Our own API route: it caches answers and keeps to the rate limit of Nominatim
    const res = await fetch(`/api/system/reverse-geocode?lat=${lat}&lng=${lng}`);
    if (!res.ok) throw new Error(`Geocoding failed: ${res.status}`);
    const data = await res.json();
    if (data.display_name) return data.display_name;
    const { road, house_number, neighbourhood, suburb, city } = data.address ?? {};
    const parts = [house_number && road ? `${house_number} ${road}` : road, neighbourhood || suburb || city].filter(Boolean);
    return parts.join(', ') || 'No address at this spot';
}

// One request at a time, so rows that scroll out of view can still leave the queue
const processQueue = async () => {
    if (isProcessingQueue) return;
    isProcessingQueue = true;
    for (let item = geocodeQueue.shift(); item; item = geocodeQueue.shift()) {
        try {
            item.resolve(await requestAddress(item.lat, item.lng));
        } catch (err) {
            item.reject(err);
        }
    }
    isProcessingQueue = false;
};

export function AddressResolver({ lat, lng }: AddressResolverProps) {
    const containerRef = useRef<HTMLDivElement>(null);
    const cacheKey = `${lat.toFixed(5)},${lng.toFixed(5)}`;
    const [resolved, setResolved] = useState<{ key: string; address: string | null } | null>(null);
    const current = resolved?.key === cacheKey ? resolved : null;
    const address = current?.address ?? addressCache.get(cacheKey);
    const failed = current !== null && current.address === null;

    useEffect(() => {
        const element = containerRef.current;
        if (!element || addressCache.has(cacheKey)) return;

        let item: QueueItem | null = null;
        let cancelled = false;
        const observer = new IntersectionObserver(([entry]) => {
            if (!entry.isIntersecting) return;
            observer.disconnect();
            item = {
                lat,
                lng,
                resolve: (found) => {
                    addressCache.set(cacheKey, found);
                    if (!cancelled) setResolved({ key: cacheKey, address: found });
                },
                reject: () => { if (!cancelled) setResolved({ key: cacheKey, address: null }); },
            };
            geocodeQueue.push(item);
            processQueue();
        }, { rootMargin: '100px' });
        observer.observe(element);

        return () => {
            cancelled = true;
            observer.disconnect();
            const index = item ? geocodeQueue.indexOf(item) : -1;
            if (index >= 0) geocodeQueue.splice(index, 1);
        };
    }, [lat, lng, cacheKey]);

    return (
        <div ref={containerRef} className="flex items-start gap-1.5 text-xs">
            <MapPin size={12} className={`shrink-0 mt-0.5 ${address ? 'text-blue-500' : 'text-gray-400'}`} />
            <span className={`leading-tight ${address ? 'text-gray-700 font-medium' : 'text-gray-500'}`}>
                {address ?? (failed ? 'Address not available' : 'Looking up address...')}
            </span>
        </div>
    );
}
