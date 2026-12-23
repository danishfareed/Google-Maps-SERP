import { prisma } from '@/lib/prisma';
import { NextResponse } from 'next/server';
import { logger } from '@/lib/logger';

const DEFAULTS: Record<string, string> = {
  wl_company_name: 'GBP Rank Tracker',
  wl_logo_url: '',
  wl_brand_color: '#2563eb',
  wl_favicon_url: '',
  wl_support_email: '',
  wl_custom_domain: '',
};

const WL_KEYS = Object.keys(DEFAULTS);

const HEX_COLOR_RE = /^#([0-9A-Fa-f]{3}|[0-9A-Fa-f]{6})$/;
/** Enough for a logo of 600 x 200 pixels. It is loaded with every page. */
const MAX_LOGO = 400_000;

/** What is wrong with a value, or null. Empty values go back to the default. */
function validate(field: string, value: string): string | null {
  if (!value) return null;
  switch (field) {
    case 'company_name':
      return value.length > 60 ? 'The company name can have up to 60 characters' : null;
    case 'logo_url':
      if (value.length > MAX_LOGO) return 'The logo is too large';
      // Pictures from the web would be missing offline and can not be put into PDF files
      return /^data:image\/(png|jpeg);base64,[A-Za-z0-9+/=]+$/.test(value) ? null : 'The logo must be a PNG or JPEG picture';
    case 'brand_color':
      return HEX_COLOR_RE.test(value) ? null : 'Invalid hex color for brand_color';
    case 'support_email':
      return value.length <= 200 && /^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(value) ? null : 'The e-mail address is not valid';
    default:
      return value.length > 500 ? `${field} can have up to 500 characters` : null;
  }
}

async function readSettings(): Promise<Record<string, string>> {
  const rows = await prisma.globalSetting.findMany({
    where: { key: { in: WL_KEYS } },
  });

  const settings: Record<string, string> = { ...DEFAULTS };
  for (const row of rows) {
    settings[row.key] = row.value;
  }
  return settings;
}

export async function GET() {
  try {
    return NextResponse.json({ settings: await readSettings() });
  } catch (error) {
    logger.error('White-label GET error', 'WHITELABEL', { error: String(error) });
    return NextResponse.json({ settings: {}, error: 'Failed to fetch white-label settings' }, { status: 500 });
  }
}

export async function PUT(req: Request) {
  try {
    const body = await req.json().catch(() => null);
    if (!body || typeof body !== 'object') {
      return NextResponse.json({ error: 'Request body must be a JSON object' }, { status: 400 });
    }

    const updates: Record<string, string> = {};
    for (const shortKey of Object.keys(DEFAULTS).map((k) => k.replace('wl_', ''))) {
      if (body[shortKey] === undefined) continue;
      const value = String(body[shortKey] ?? '').trim();
      const problem = validate(shortKey, value);
      if (problem) return NextResponse.json({ error: problem }, { status: 400 });
      updates[`wl_${shortKey}`] = value || DEFAULTS[`wl_${shortKey}`];
    }

    if (Object.keys(updates).length === 0) {
      return NextResponse.json({ error: 'No valid fields provided' }, { status: 400 });
    }

    await prisma.$transaction(
      Object.entries(updates).map(([key, value]) =>
        prisma.globalSetting.upsert({
          where: { key },
          update: { value },
          create: { key, value },
        })
      )
    );

    return NextResponse.json({ settings: await readSettings() });
  } catch (error) {
    logger.error('White-label PUT error', 'WHITELABEL', { error: String(error) });
    return NextResponse.json({ error: 'Failed to update white-label settings' }, { status: 500 });
  }
}
