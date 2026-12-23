import { useEffect, useState } from 'react';
import { DEFAULT_BRANDING, loadBranding, type Branding } from '@/lib/branding';

/** Sent by the settings page after saving. */
export const BRANDING_CHANGED = 'branding-changed';

export function useBranding(): Branding {
    const [branding, setBranding] = useState(DEFAULT_BRANDING);

    useEffect(() => {
        const load = () => loadBranding().then(setBranding);
        load();
        window.addEventListener(BRANDING_CHANGED, load);
        return () => window.removeEventListener(BRANDING_CHANGED, load);
    }, []);

    return branding;
}
