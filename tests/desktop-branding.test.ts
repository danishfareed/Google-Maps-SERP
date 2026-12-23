import { describe, expect, it } from 'vitest';
import { DEFAULT_BRANDING, inkColor, textColorOn, toBranding, toRgb } from '../src/lib/branding';

const PNG = 'data:image/png;base64,iVBORw0KGgo=';

describe('toBranding', () => {
    it('uses the defaults for everything that is not set', () => {
        expect(toBranding({})).toEqual(DEFAULT_BRANDING);
        expect(toBranding({ wl_company_name: '', wl_brand_color: '', wl_logo_url: '' })).toEqual(DEFAULT_BRANDING);
    });

    it('takes over the stored values and writes short colours in full', () => {
        expect(toBranding({ wl_company_name: 'Agency', wl_logo_url: PNG, wl_brand_color: '#0a7', wl_support_email: 'hi@agency.test' }))
            .toEqual({ companyName: 'Agency', logo: PNG, color: '#00aa77', supportEmail: 'hi@agency.test' });
    });

    it('ignores what older versions accepted but no report can show', () => {
        const branding = toBranding({ wl_logo_url: 'https://agency.test/logo.svg', wl_brand_color: 'teal' });
        expect(branding.logo).toBe('');
        expect(branding.color).toBe(DEFAULT_BRANDING.color);
    });
});

describe('colours of reports', () => {
    it('writes in white on dark colours and in near black on light ones', () => {
        expect(textColorOn('#2563eb')).toEqual([255, 255, 255]);
        expect(textColorOn('#0f766e')).toEqual([255, 255, 255]);
        expect(textColorOn('#ffd400')).toEqual([17, 24, 39]);
        expect(textColorOn('#ffffff')).toEqual([17, 24, 39]);
    });

    it('keeps a readable colour and darkens a light one', () => {
        expect(inkColor('#2563eb')).toEqual(toRgb('#2563eb'));
        const ink = inkColor('#ffd400');
        expect(ink[0]).toBeLessThan(160);
        expect(ink[0]).toBeGreaterThan(ink[2]);
        expect(Math.max(...inkColor('#ffffff'))).toBeLessThan(130);
    });
});
