import { Card } from '@/components/ui';
import { AddressResolver } from '@/components/scans/AddressResolver';
import { BusinessCard } from '@/components/scans/BusinessCard';
import { Store, Target, X } from 'lucide-react';
import { parseListings, pointTitle, type MapPoint } from './reportData';

interface PinInspectionSidebarProps {
    point: MapPoint | null;
    /** The stored search result of the pin. */
    topResults?: string;
    /** Name of the business the ranks are shown for. */
    businessName?: string;
    onClose: () => void;
}

const EXPLANATIONS: Partial<Record<MapPoint['state'], string>> = {
    not_found: 'This business is not among the results captured here.',
    no_target: 'This scan does not track a business. Pick one above the map to see its position here.',
    no_data: 'Left out of all averages.',
    pending: 'This pin has not been searched in this run.',
};

export function PinInspectionSidebar({ point, topResults, businessName, onClose }: PinInspectionSidebarProps) {
    const listings = parseListings(topResults);

    return (
        <Card noPadding className="h-full max-h-[85vh] flex flex-col overflow-hidden">
            <div className="px-3 py-2.5 border-b border-gray-200 shrink-0 flex items-center gap-2">
                <Store size={16} className="text-blue-600" />
                <h3 className="font-bold text-gray-900 text-sm flex-1">Pin Inspection</h3>
                {point && (
                    <button type="button" onClick={onClose} aria-label="Close pin details" className="rounded p-1 text-gray-500 hover:bg-gray-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500">
                        <X size={16} />
                    </button>
                )}
            </div>

            {point ? (
                <div className="flex-1 min-h-0 overflow-y-auto custom-scrollbar p-3 space-y-4">
                    <div className="bg-gray-50 border border-gray-200 rounded-lg p-3 space-y-2">
                        <div>
                            <p className="text-xs text-gray-600">{point.state === 'ranked' || point.state === 'not_found' ? businessName || 'Tracked business' : 'Result at this pin'}</p>
                            <p className="text-xl font-black text-gray-900">{pointTitle(point)}</p>
                            {point.state === 'no_data' && <p className="text-xs text-purple-800">{point.reason}</p>}
                            {EXPLANATIONS[point.state] && <p className="text-xs text-gray-600">{EXPLANATIONS[point.state]}</p>}
                        </div>
                        <p className="text-xs font-mono text-gray-600">{point.lat.toFixed(5)}, {point.lng.toFixed(5)}</p>
                        <AddressResolver lat={point.lat} lng={point.lng} />
                    </div>

                    {listings.length > 0 && (
                        <div className="space-y-2.5">
                            <h4 className="text-xs font-bold text-gray-600">{listings.length} listings at this pin</h4>
                            {listings.map((biz, i) => (
                                <BusinessCard
                                    key={`${biz.name}-${biz.rank}-${i}`}
                                    biz={biz}
                                    highlighted={point.state === 'ranked' && !biz.sponsored && biz.rank === point.rank}
                                />
                            ))}
                        </div>
                    )}
                </div>
            ) : (
                <div className="flex-1 flex flex-col items-center justify-center p-8 text-center">
                    <Target size={32} className="text-gray-300 mb-3" />
                    <p className="text-sm text-gray-600 max-w-[240px]">Select a pin on the map to see who ranks there.</p>
                </div>
            )}
        </Card>
    );
}
