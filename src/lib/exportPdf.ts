import { jsPDF } from 'jspdf';
import autoTable, { type CellHookData, type Styles } from 'jspdf-autotable';
import { DEFAULT_BRANDING, inkColor, textColorOn, toRgb, type Branding } from './branding';
import { gridDescription, pointStatusLabel, type ExportReport } from './exportReport';
import { generateInsights } from './insightEngine';
import type { MarketGridPoint } from './marketAnalysis';
import { concentrationLabel, median, NOT_FOUND_RANK, round } from './rankMetrics';

type Color = [number, number, number];

const GREEN: Color = [22, 163, 74];
const AMBER: Color = [217, 119, 6];
const RED: Color = [220, 38, 38];
const GRAY: Color = [107, 114, 128];
const DARK: Color = [17, 24, 39];
const PALE: Color = [248, 250, 252];

const MARGIN = 14;
const MM_PER_PT = 25.4 / 72;
const LINE_HEIGHT = 1.25;
const MAX_BUSINESSES = 25;

interface TextStyle {
    size: number;
    bold?: boolean;
    color?: Color;
    align?: 'left' | 'center' | 'right';
}

/** The characters the built-in PDF fonts can show (Windows-1252). */
const PDF_FONT_TEXT = /^[\x20-\x7e\xa0-\xff€‚ƒ„…†‡ˆ‰Š‹ŒŽ‘’“”•–—˜™š›œžŸ]*$/;

function cleanText(text: string): string {
    return text.normalize('NFC')
        .replace(/[\u2000-\u200a\u202f\u00a0\s]+/g, ' ')
        .replace(/[\p{Cc}\u200b\u2060\ufeff]/gu, '')
        .trim();
}

/**
 * Draws text in any script. What the built-in PDF fonts cannot show (Arabic, Chinese, emoji, ...)
 * is drawn by the browser with the fonts of the computer and placed in the PDF as a picture.
 */
class TextPainter {
    private context: CanvasRenderingContext2D | null;

    constructor(private doc: jsPDF) {
        this.context = typeof document === 'undefined' ? null : document.createElement('canvas').getContext('2d');
    }

    needsPicture(text: string): boolean {
        return this.context !== null && !PDF_FONT_TEXT.test(text);
    }

    private printable(text: string): string {
        return PDF_FONT_TEXT.test(text) ? text : [...text].map(c => (PDF_FONT_TEXT.test(c) ? c : '?')).join('');
    }

    private canvasFont({ size, bold }: TextStyle, scale = 1): string {
        return `${bold ? 'bold ' : ''}${size * scale}px Helvetica, Arial, "Noto Sans", "Segoe UI", sans-serif`;
    }

    width(text: string, style: TextStyle): number {
        if (this.needsPicture(text)) {
            this.context!.font = this.canvasFont(style, 10);
            return (this.context!.measureText(text).width / 10) * MM_PER_PT;
        }
        this.doc.setFont('helvetica', style.bold ? 'bold' : 'normal').setFontSize(style.size);
        return this.doc.getTextWidth(this.printable(text));
    }

    /** Splits text into lines of at most `maxWidth` mm; words that are too long are broken. */
    wrap(text: string, maxWidth: number, style: TextStyle): string[] {
        const lines: string[] = [];
        let line = '';
        for (const word of cleanText(text).split(' ')) {
            const joined = line ? `${line} ${word}` : word;
            if (this.width(joined, style) <= maxWidth) {
                line = joined;
                continue;
            }
            if (line) lines.push(line);
            line = '';
            for (const char of word) {
                if (line && this.width(line + char, style) > maxWidth) {
                    lines.push(line);
                    line = '';
                }
                line += char;
            }
        }
        if (line || lines.length === 0) lines.push(line);
        return lines;
    }

    /** Draws one line; `y` is the baseline. */
    line(text: string, x: number, y: number, style: TextStyle) {
        const color = style.color ?? DARK;
        if (!this.needsPicture(text)) {
            this.doc.setFont('helvetica', style.bold ? 'bold' : 'normal').setFontSize(style.size).setTextColor(...color);
            this.doc.text(this.printable(text), x, y, { align: style.align ?? 'left' });
            return;
        }
        const scale = 4;
        const width = this.width(text, style);
        const canvas = document.createElement('canvas');
        canvas.width = Math.max(1, Math.ceil((width / MM_PER_PT) * scale) + 2);
        canvas.height = Math.ceil(style.size * scale * 1.5);
        const context = canvas.getContext('2d')!;
        context.font = this.canvasFont(style, scale);
        context.fillStyle = `rgb(${color.join(',')})`;
        context.fillText(text, 0, style.size * scale * 1.1);

        const left = style.align === 'center' ? x - width / 2 : style.align === 'right' ? x - width : x;
        const toMm = MM_PER_PT / scale;
        // The same alias lets the PDF store a repeated name once
        const alias = `text:${text}:${style.size}:${style.bold ? 'b' : ''}:${color.join('-')}`;
        this.doc.addImage(canvas, 'PNG', left, y - style.size * 1.1 * MM_PER_PT, canvas.width * toMm, canvas.height * toMm, alias, 'FAST');
    }

    /** Draws wrapped text and returns the baseline below it. A cut text ends in "...". */
    paragraph(text: string, x: number, y: number, maxWidth: number, style: TextStyle, maxLines = Infinity): number {
        const lines = this.wrap(text, maxWidth, style);
        if (lines.length > maxLines) {
            let last = lines[maxLines - 1];
            while (last && this.width(`${last}...`, style) > maxWidth) last = [...last].slice(0, -1).join('');
            lines.splice(maxLines - 1, lines.length, `${last}...`);
        }
        const step = lineStep(style.size);
        lines.forEach((line, i) => this.line(line, x, y + i * step, style));
        return y + lines.length * step;
    }
}

function lineStep(size: number): number {
    return size * MM_PER_PT * LINE_HEIGHT;
}

/** Same colours as the pins on the map. */
function rankColor(rank: number | null): Color {
    if (rank === null) return RED;
    return rank <= 3 ? GREEN : rank <= 10 ? AMBER : RED;
}

const position = (rank: number | null) => (rank === null ? '-' : `#${rank.toFixed(1)}`);
const percent = (value: number) => `${value.toFixed(value > 0 && value < 10 ? 1 : 0)}%`;

export function buildScanPdf(report: ExportReport, branding: Branding = DEFAULT_BRANDING): jsPDF {
    const doc = new jsPDF();
    const page = {
        doc, report, branding,
        accent: inkColor(branding.color),
        paint: new TextPainter(doc),
        width: doc.internal.pageSize.getWidth(),
        height: doc.internal.pageSize.getHeight(),
    };
    doc.setProperties({ title: `Ranking report: ${report.keyword}`, author: branding.companyName, creator: branding.companyName });

    overviewPage(page);
    if (report.market.businesses.length > 0) businessPage(page);
    if (report.points.length > 0) gridPages(page);
    addFooters(page);
    return doc;
}

interface Page {
    doc: jsPDF;
    report: ExportReport;
    branding: Branding;
    /** The brand colour, dark enough for white text on it and for text on paper. */
    accent: Color;
    paint: TextPainter;
    width: number;
    height: number;
}

const BANNER_HEIGHT = 30;

function banner({ doc, paint, width, branding }: Page, title: string, subtitle: string, logo = '') {
    doc.setFillColor(...toRgb(branding.color)).rect(0, 0, width, BANNER_HEIGHT, 'F');
    const color = textColorOn(branding.color);
    const right = logo ? drawLogo(doc, logo, width) : width - MARGIN;
    paint.paragraph(title, MARGIN, 14, right - MARGIN, { size: 17, bold: true, color }, 1);
    paint.line(subtitle, MARGIN, 22, { size: 9.5, color });
}

/** The logo on a white plate at the right of the banner. Returns where the space for text ends. */
function drawLogo(doc: jsPDF, logo: string, width: number): number {
    const image = doc.getImageProperties(logo);
    const scale = Math.min(50 / image.width, 16 / image.height);
    const [w, h] = [image.width * scale, image.height * scale];
    const left = width - MARGIN - w;
    const top = (BANNER_HEIGHT - h) / 2;
    doc.setFillColor(255, 255, 255).roundedRect(left - 3, top - 2, w + 6, h + 4, 1.5, 1.5, 'F');
    doc.addImage(logo, image.fileType, left, top, w, h, 'logo');
    return left - 8;
}

function overviewPage(page: Page) {
    const { paint, width, report } = page;
    const { keyword, scan, market, tracksBusiness, targetName, matchNote, capturedAt } = report;
    const { summary } = market;
    const inner = width - MARGIN * 2;

    banner(page, page.branding.companyName, 'Local ranking report', page.branding.logo);

    let y = paint.paragraph(`"${keyword}"`, MARGIN, 43, inner, { size: 18, bold: true }, 3);
    if (tracksBusiness) {
        y = paint.paragraph(`Tracked business: ${targetName ?? scan.placeId}`, MARGIN, y, inner, { size: 12, color: page.accent, bold: true }, 2);
    }
    if (matchNote) y = paint.paragraph(matchNote, MARGIN, y, inner, { size: 9, color: RED }, 6) + 1;
    const facts = [
        capturedAt && `Captured ${capturedAt.toLocaleString('en-US', { dateStyle: 'long', timeStyle: 'short' })}`,
        gridDescription(scan) && `Grid: ${gridDescription(scan)}`,
        scan.radius && `Radius: ${scan.radius} km`,
        scan.centerLat !== undefined && scan.centerLng !== undefined && `Center: ${scan.centerLat.toFixed(4)}, ${scan.centerLng.toFixed(4)}`,
    ].filter(Boolean).join('   |   ');
    y = paint.paragraph(facts, MARGIN, y + 1, inner, { size: 9, color: GRAY });
    const captured = summary.failedPoints > 0
        ? `${summary.capturedPoints} of ${summary.totalPoints} grid points captured. The other ${summary.failedPoints} have no data and are left out of all figures.`
        : `${summary.totalPoints} grid points captured.`;
    y = paint.paragraph(captured, MARGIN, y, inner, { size: 9, color: summary.failedPoints > 0 ? RED : GRAY });

    if (summary.capturedPoints === 0) {
        paint.paragraph('No grid point of this run could be captured, so there is nothing to report. Run the scan again.', MARGIN, y + 8, inner, { size: 11 });
        return;
    }

    y = metricBoxes(page, y + 3);
    if (tracksBusiness) {
        y = paint.paragraph(
            `Average rank counts only the points where the business was found. ATGR covers the whole grid and counts "not found" as ${NOT_FOUND_RANK}. Visibility weights every position by its typical click rate; 100% means #1 at every point.`,
            MARGIN, y + 5, inner, { size: 7.5, color: GRAY });
    }

    y = findings(page, y + 5);
    rankMap(page, y + 4);
}

function metricBoxes({ doc, paint, width, report, accent }: Page, y: number): number {
    const { market, tracksBusiness } = report;
    const s = market.summary;
    const share = (value: number, good: number, fair: number): Color => (value >= good ? GREEN : value >= fair ? AMBER : RED);
    const leader = market.businesses[0];

    const boxes: Array<[label: string, value: string, color: Color]> = tracksBusiness
        ? [
            ['Found at', percent(s.coverage), share(s.coverage, 70, 40)],
            ['Average rank', position(s.avgRank), rankColor(s.avgRank)],
            ['ATGR', position(s.atgr), rankColor(s.atgr)],
            ['Top 3 (SoLV)', percent(s.solv), share(s.solv, 50, 25)],
            ['Visibility', percent(s.visibility), accent],
        ]
        : [
            ['Points captured', String(s.capturedPoints), accent],
            ['Businesses', String(market.businesses.length), accent],
            ['Leader share of voice', leader ? percent(leader.shareOfVoice) : '-', accent],
            ['Leader top 3', leader ? percent(leader.solv) : '-', accent],
        ];

    const gap = 4;
    const boxWidth = (width - MARGIN * 2 - gap * (boxes.length - 1)) / boxes.length;
    boxes.forEach(([label, value, color], i) => {
        const x = MARGIN + i * (boxWidth + gap);
        doc.setFillColor(...color).roundedRect(x, y, boxWidth, 21, 2, 2, 'F');
        paint.line(value, x + boxWidth / 2, y + 10.5, { size: 16, bold: true, color: [255, 255, 255], align: 'center' });
        paint.line(label, x + boxWidth / 2, y + 17, { size: 8, color: [255, 255, 255], align: 'center' });
    });
    return y + 21;
}

function findings({ paint, width, report }: Page, y: number): number {
    const { market, points, scan, tracksBusiness } = report;
    const leader = market.competitors[0];
    const lines: string[] = [];
    if (leader) {
        lines.push(`${leader.label} leads ${tracksBusiness ? 'the competitors' : 'this market'} with ${percent(leader.shareOfVoice)} share of voice; it is in the top 3 at ${leader.top3Points} of ${market.capturedPoints} points.`);
    }
    lines.push(market.businesses.length > 0
        ? `${market.businesses.length} different businesses appear on this grid. Concentration of the #1 positions: ${concentrationLabel(market.hhi, market.capturedPoints).toLowerCase()}.`
        : 'Google has no results for this keyword at any captured point.');
    if (tracksBusiness) {
        const { recommendations } = generateInsights([], market.capturedPoints, null, points, scan);
        lines.push(...recommendations.slice(0, 3).map(r => `${r.action}. ${r.reason}`));
    }

    paint.line('Findings', MARGIN, y + 3, { size: 12, bold: true });
    y += 9;
    for (const text of lines) {
        paint.line('•', MARGIN, y, { size: 9 });
        y = paint.paragraph(text, MARGIN + 4, y, width - MARGIN * 2 - 4, { size: 9 }, 4) + 0.8;
    }
    return y;
}

const distance = (a: { x: number; y: number }, b: { x: number; y: number }) => Math.hypot(a.x - b.x, a.y - b.y);

/** The grid drawn to scale, north up, with the rank at every point. */
function rankMap(page: Page, top: number) {
    const { doc, paint, width, report, accent } = page;
    const { market: { points }, tracksBusiness } = report;
    const HEADER = 14;
    let available = page.height - top - HEADER - 14;
    if (available < 70) {
        doc.addPage();
        top = 16;
        available = page.height - top - HEADER - 14;
    }

    const centerLat = median(points.map(p => p.lat))!;
    const centerLng = median(points.map(p => p.lng))!;
    const kmPerLng = 111.32 * Math.cos((centerLat * Math.PI) / 180);
    const placed = points.map(point => ({ point, x: (point.lng - centerLng) * kmPerLng, y: (centerLat - point.lat) * 110.57 }));

    // One wrongly located postal code would shrink the rest of the grid to a dot
    const reach = median(placed.map(p => distance(p, { x: 0, y: 0 })))! * 5;
    const shown = reach > 0 ? placed.filter(p => distance(p, { x: 0, y: 0 }) <= reach) : placed;

    const range = (values: number[]) => [values.reduce((a, b) => Math.min(a, b)), values.reduce((a, b) => Math.max(a, b))];
    const [minX, maxX] = range(shown.map(p => p.x));
    const [minY, maxY] = range(shown.map(p => p.y));
    const pad = 6;
    const boxWidth = width - MARGIN * 2;
    const scale = Math.min((boxWidth - pad * 2) / Math.max(maxX - minX, 0.1), (available - pad * 2) / Math.max(maxY - minY, 0.1));
    const boxHeight = Math.min(available, (maxY - minY) * scale + pad * 2 + 4);

    paint.line(tracksBusiness ? 'Rank map' : 'Grid map', MARGIN, top + 4, { size: 12, bold: true });
    const legend: Array<[string, Color]> = tracksBusiness
        ? [['1-3', GREEN], ['4-10', AMBER], ['11-20', RED], ['Not in results', GRAY], ['No data', [209, 213, 219]]]
        : [['Captured', accent], ['No data', [209, 213, 219]]];
    let legendX = MARGIN + 26;
    for (const [label, color] of legend) {
        doc.setFillColor(...color).circle(legendX, top + 3, 1.4, 'F');
        paint.line(label, legendX + 2.4, top + 4, { size: 8, color: GRAY });
        legendX += paint.width(label, { size: 8 }) + 7;
    }
    const hidden = placed.length - shown.length;
    const size = `${round(maxX - minX)} x ${round(maxY - minY)} km, north is up${hidden > 0 ? `; ${hidden} far-away ${hidden === 1 ? 'point is' : 'points are'} not shown` : ''}`;
    paint.line(size, MARGIN, top + 9.5, { size: 8, color: GRAY });

    const boxTop = top + HEADER;
    doc.setFillColor(...PALE).setDrawColor(226, 232, 240).roundedRect(MARGIN, boxTop, boxWidth, boxHeight, 2, 2, 'FD');

    const offsetX = MARGIN + (boxWidth - (maxX - minX) * scale) / 2 - minX * scale;
    const offsetY = boxTop + (boxHeight - (maxY - minY) * scale) / 2 - minY * scale;
    const pins = shown.map(p => ({ point: p.point, x: offsetX + p.x * scale, y: offsetY + p.y * scale }));

    const spacing = median(pins.map(a => pins.reduce((nearest, b) => (a === b ? nearest : Math.min(nearest, distance(a, b))), Infinity)))!;
    const radius = Math.min(4, Math.max(1.3, spacing * 0.42));
    for (const pin of pins) drawPin(page, pin.point, pin.x, pin.y, radius);
}

function drawPin({ doc, paint, report, accent }: Page, point: MarketGridPoint, x: number, y: number, radius: number) {
    const label = point.targetRank === null ? '' : String(point.targetRank);
    const color: Color = point.status === 'not_captured' ? [209, 213, 219]
        : !report.tracksBusiness ? accent
            : point.targetRank === null ? GRAY : rankColor(point.targetRank);
    doc.setFillColor(...color).setDrawColor(255, 255, 255).setLineWidth(0.2).circle(x, y, radius, 'FD');
    if (label && radius >= 1.3) {
        const size = Math.min(9, radius * 2.9);
        paint.line(label, x, y + size * MM_PER_PT * 0.35, { size, bold: true, color: [255, 255, 255], align: 'center' });
    }
}

/** Lets a table hold text in any script: such cells are wrapped and drawn by the painter. */
function anyScript({ doc, paint }: Page) {
    const styleOf = (styles: Styles): TextStyle => ({
        size: styles.fontSize, bold: styles.fontStyle === 'bold', color: styles.textColor as Color,
    });
    const pending = new Map<CellHookData['cell'], string[]>();
    return {
        didParseCell: ({ cell }: CellHookData) => {
            const text = cleanText(cell.text.join(' '));
            cell.text = [text];
            if (paint.needsPicture(text)) {
                cell.styles.overflow = (_text, width) => paint.wrap(text, width, styleOf(cell.styles));
            } else if (!PDF_FONT_TEXT.test(text)) {
                cell.text = [[...text].map(c => (PDF_FONT_TEXT.test(c) ? c : '?')).join('')];
            }
        },
        willDrawCell: ({ cell }: CellHookData) => {
            if (!cell.text.some(line => paint.needsPicture(line))) return;
            pending.set(cell, cell.text);
            cell.text = [];
        },
        didDrawCell: ({ cell }: CellHookData) => {
            const lines = pending.get(cell);
            if (!lines) return;
            pending.delete(cell);
            const { size } = styleOf(cell.styles);
            const step = size * MM_PER_PT * doc.getLineHeightFactor();
            const top = cell.y + (cell.height - lines.length * step) / 2;
            lines.forEach((line, i) => paint.line(line, cell.x + cell.padding('left'), top + step * (i + 0.8), styleOf(cell.styles)));
        },
    };
}

const tableStyle = ({ accent }: Page) => ({
    theme: 'grid' as const,
    margin: { left: MARGIN, right: MARGIN, top: 16, bottom: 18 },
    headStyles: { fillColor: accent, textColor: [255, 255, 255] as Color, fontStyle: 'bold' as const, fontSize: 8 },
    styles: { fontSize: 7.5, cellPadding: 1.6, textColor: DARK, valign: 'middle' as const },
    alternateRowStyles: { fillColor: PALE },
    rowPageBreak: 'avoid' as const,
});

function businessPage(page: Page) {
    const { doc, paint, report, width } = page;
    const { market } = report;
    const listed = market.businesses.slice(0, MAX_BUSINESSES);
    if (market.target && !listed.includes(market.target)) listed.push(market.target);

    doc.addPage();
    banner(page, 'Businesses', listed.length < market.businesses.length
        ? `The strongest ${MAX_BUSINESSES} of ${market.businesses.length} by share of voice. The Excel export lists all of them.`
        : `All ${market.businesses.length} businesses, by share of voice.`);

    const center = { halign: 'center' as const };
    const hooks = anyScript(page);
    autoTable(doc, {
        ...tableStyle(page), ...hooks,
        startY: 37,
        head: [['', 'Business', 'Found at', 'Avg rank', 'ATGR', 'Top 3', 'Share of voice', 'Rating', 'Reviews']],
        body: listed.map(b => [
            market.businesses.indexOf(b) + 1, b.label + (b.isTarget ? ' (tracked)' : ''), percent(b.coverage), b.avgRank.toFixed(1), b.atgr.toFixed(1),
            percent(b.solv), percent(b.shareOfVoice), b.rating?.toFixed(1) ?? '-', b.reviews ?? '-',
        ]),
        columnStyles: {
            0: { cellWidth: 9, ...center }, 1: { cellWidth: 66 }, 2: { cellWidth: 16, ...center }, 3: { cellWidth: 16, ...center },
            4: { cellWidth: 14, ...center }, 5: { cellWidth: 14, ...center }, 6: { cellWidth: 19, ...center }, 7: { cellWidth: 13, ...center }, 8: { cellWidth: 15, ...center },
        },
        didParseCell: data => {
            if (data.section === 'body' && listed[data.row.index].isTarget) {
                data.cell.styles.fillColor = [219, 234, 254];
                data.cell.styles.fontStyle = 'bold';
            }
            hooks.didParseCell(data);
        },
    });

    const y = lastTableEnd(doc) + 6;
    if (y < page.height - 24) {
        paint.paragraph(`Avg rank counts only the points where a business appears. ATGR counts "not in the results" as ${NOT_FOUND_RANK}. Share of voice is the share of all modelled clicks on the grid. "-" means the search results did not show the value.`,
            MARGIN, y, width - MARGIN * 2, { size: 7.5, color: GRAY });
    }
}

function gridPages(page: Page) {
    const { doc, report } = page;
    const { market, points, tracksBusiness } = report;

    doc.addPage();
    banner(page, 'Grid points', `All ${points.length} points with the first three results.`);
    autoTable(doc, {
        ...tableStyle(page), ...anyScript(page),
        startY: 37,
        head: [['', 'Coordinates', tracksBusiness ? 'Rank' : 'Status', '#1', '#2', '#3']],
        body: market.points.map((point, i) => {
            const at = (rank: number) => point.entries.find(e => e.rank === rank)?.business.name ?? '';
            const status = point.targetRank !== null ? `#${point.targetRank}` : pointStatusLabel(point, tracksBusiness);
            return [i + 1, `${point.lat.toFixed(4)}, ${point.lng.toFixed(4)}`, status, at(1), at(2), at(3)];
        }),
        columnStyles: {
            0: { cellWidth: 9, halign: 'center' }, 1: { cellWidth: 31 }, 2: { cellWidth: 19, halign: 'center' },
            3: { cellWidth: 41 }, 4: { cellWidth: 41 }, 5: { cellWidth: 41 },
        },
    });
}

function lastTableEnd(doc: jsPDF): number {
    return (doc as jsPDF & { lastAutoTable?: { finalY: number } }).lastAutoTable?.finalY ?? 0;
}

function addFooters({ doc, paint, width, height, report, branding }: Page) {
    const pages = doc.getNumberOfPages();
    const keyword = paint.wrap(report.keyword, 55, { size: 8 })[0];
    const sender = [branding.companyName, branding.supportEmail].filter(Boolean).join('  |  ');
    for (let i = 1; i <= pages; i++) {
        doc.setPage(i);
        paint.paragraph(sender, MARGIN, height - 8, 100, { size: 8, color: GRAY }, 1);
        paint.line(`${keyword}  |  Page ${i} of ${pages}`, width - MARGIN, height - 8, { size: 8, color: GRAY, align: 'right' });
    }
}
