import { NextResponse } from 'next/server';
import { coordKey, isRank, mean, NOT_FOUND_RANK, pointStatus, round, standardDeviation } from '@/lib/rankMetrics';
import { comparableRuns, listRuns, loadRankHistory } from '@/lib/runHistory';
import { findScan, ReportError, reportErrorResponse } from '@/lib/scanReport';

interface PointMetrics {
  lat: number;
  lng: number;
  volatilityScore: number;
  trend: 'improving' | 'declining' | 'stable';
  currentRank: number | null;
  bestRank: number | null;
  worstRank: number | null;
  runs: number;
}

// Least-squares slope: positive slope = rank number increasing = declining performance
function linearRegressionSlope(values: number[]): number {
  if (values.length < 2) return 0;
  const avgX = (values.length - 1) / 2;
  const avgY = mean(values)!;
  let numerator = 0, denominator = 0;
  values.forEach((y, x) => {
    numerator += (x - avgX) * (y - avgY);
    denominator += (x - avgX) ** 2;
  });
  return numerator / denominator;
}

function stabilityGrade(volatility: number): string {
  if (volatility < 1.0) return 'A';
  if (volatility < 2.0) return 'B';
  if (volatility < 3.5) return 'C';
  if (volatility < 5.0) return 'D';
  return 'F';
}

/**
 * How much the rank moves between runs. Dropping out of the results is movement too, so
 * "not found" counts as 21. Points where a run has no data skip that run, and points where the
 * business never showed up are left out.
 */
export async function GET(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const { id } = await params;
  try {
    const scan = await findScan(id);
    const allRuns = await listRuns(id);
    if (allRuns.length === 0) throw new ReportError(404, 'No results found for this scan');

    const runs = comparableRuns(scan, allRuns);
    if (runs.length < 2) {
      throw new ReportError(400, 'At least 2 runs are required to calculate volatility', { runsAvailable: runs.length });
    }

    const byPoint = new Map<string, { lat: number; lng: number; ranks: Array<number | null> }>();
    for (const run of await loadRankHistory(id, runs)) {
      for (const point of run.points) {
        if (pointStatus(point) === 'not_captured') continue;
        const key = coordKey(point.lat, point.lng);
        const entry = byPoint.get(key) ?? { lat: point.lat, lng: point.lng, ranks: [] };
        entry.ranks.push(isRank(point.rank) ? point.rank : null);
        byPoint.set(key, entry);
      }
    }

    const pointMetrics: PointMetrics[] = [];
    for (const { lat, lng, ranks } of byPoint.values()) {
      if (ranks.length < 2 || ranks.every(rank => rank === null)) continue;

      const positions = ranks.map(rank => Math.min(rank ?? NOT_FOUND_RANK, NOT_FOUND_RANK));
      const slope = linearRegressionSlope(positions);
      pointMetrics.push({
        lat, lng,
        volatilityScore: round(standardDeviation(positions), 2),
        trend: slope < -0.3 ? 'improving' : slope > 0.3 ? 'declining' : 'stable',
        currentRank: ranks[ranks.length - 1],
        bestRank: Math.min(...positions),
        worstRank: Math.max(...positions),
        runs: ranks.length,
      });
    }

    if (pointMetrics.length === 0) throw new ReportError(400, 'Not enough ranked data points across runs');

    const overallVolatility = round(mean(pointMetrics.map(p => p.volatilityScore))!, 2);
    const byVolatility = [...pointMetrics].sort((a, b) => b.volatilityScore - a.volatilityScore);
    const count = (trend: PointMetrics['trend']) => pointMetrics.filter(p => p.trend === trend).length;

    return NextResponse.json({
      scanId: id,
      runsAnalyzed: runs.length,
      totalPoints: pointMetrics.length,
      overallVolatility,
      stabilityGrade: stabilityGrade(overallVolatility),
      mostVolatilePoints: byVolatility.slice(0, 5),
      mostStablePoints: byVolatility.slice(-5).reverse(),
      improvingPoints: count('improving'),
      decliningPoints: count('declining'),
      stablePoints: count('stable'),
      points: pointMetrics,
    });
  } catch (error) {
    return reportErrorResponse(error, 'Failed to calculate volatility', 'VOLATILITY', { scanId: id });
  }
}
