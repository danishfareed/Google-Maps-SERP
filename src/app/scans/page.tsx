import { connection } from 'next/server';
import { prisma } from '@/lib/prisma';
import { toListItem } from '@/components/scans/scanList';
import ScansClient from './ScansClient';

export default async function ScansPage() {
    // Without this the page is rendered once at build time and never shows a scan
    await connection();
    const scans = await prisma.scan.findMany({ orderBy: { createdAt: 'desc' } });
    return <ScansClient initialScans={scans.map(toListItem)} />;
}
