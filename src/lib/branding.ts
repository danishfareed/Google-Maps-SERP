/** The company name, logo and colour from Settings > Branding, for the interface and for reports. */

export interface Branding {
    companyName: string;
    /** A PNG or JPEG as a data: URL, or empty. */
    logo: string;
    /** "#rrggbb" */
    color: string;
    supportEmail: string;
}

export const DEFAULT_BRANDING: Branding = { companyName: 'GBP Rank Tracker', logo: '', color: '#2563eb', supportEmail: '' };

/**
 * Reads the wl_* values as stored in the settings table or returned by /api/settings/whitelabel.
 * Older versions stored any text, so a logo or colour that cannot be used is ignored.
 */
export function toBranding(settings: Record<string, string | undefined>): Branding {
    const logo = settings.wl_logo_url || '';
    const color = (settings.wl_brand_color || '').replace(/^#(.)(.)(.)$/, '#$1$1$2$2$3$3');
    return {
        companyName: settings.wl_company_name || DEFAULT_BRANDING.companyName,
        logo: /^data:image\/(png|jpeg);base64,/.test(logo) ? logo : '',
        color: /^#[0-9a-f]{6}$/i.test(color) ? color : DEFAULT_BRANDING.color,
        supportEmail: settings.wl_support_email || '',
    };
}

/** For code that runs in the browser. Falls back to the defaults, a report is worth more than its logo. */
export async function loadBranding(): Promise<Branding> {
    try {
        const res = await fetch('/api/settings/whitelabel');
        if (!res.ok) return DEFAULT_BRANDING;
        return toBranding((await res.json()).settings);
    } catch {
        return DEFAULT_BRANDING;
    }
}

export type Rgb = [number, number, number];

export function toRgb(color: string): Rgb {
    return [1, 3, 5].map(i => parseInt(color.slice(i, i + 2), 16)) as Rgb;
}

/** Contrast with white from 1 (white itself) to 21 (black), as defined by WCAG. */
function contrastWithWhite(rgb: Rgb): number {
    const [r, g, b] = rgb.map(v => (v / 255 <= 0.04045 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4));
    return 1.05 / (0.2126 * r + 0.7152 * g + 0.0722 * b + 0.05);
}

/** White, or near black on a light brand colour. */
export function textColorOn(color: string): Rgb {
    return contrastWithWhite(toRgb(color)) >= 3 ? [255, 255, 255] : [17, 24, 39];
}

/** The brand colour for text on white paper: a light one is darkened until it can be read. */
export function inkColor(color: string): Rgb {
    let rgb = toRgb(color);
    while (contrastWithWhite(rgb) < 4.5) rgb = rgb.map(v => Math.floor(v * 0.95)) as Rgb;
    return rgb;
}
