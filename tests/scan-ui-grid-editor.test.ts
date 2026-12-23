import { describe, expect, it } from 'vitest';
import {
    buildGrid, buildPinnedGrid, changeGeometry, distanceKm, moveGrid, movePin, normalizePins, nudgePin,
    redo, removePin, removedPins, restoreRemoved, startHistory, undo,
} from '@/components/scans/gridHistory';

const geometry = { centerLat: 32.7763, centerLng: -96.7969, radius: 5, gridSize: 3, shape: 'SQUARE' as const };
const start = () => startHistory(buildGrid(geometry));

describe('removing pins', () => {
    it('takes exactly the chosen pin out and remembers it', () => {
        const before = start();
        const target = before.present.pins[4];
        const after = removePin(before, target.id);
        expect(after.present.pins).toHaveLength(8);
        expect(after.present.pins).not.toContainEqual(target);
        expect(removedPins(after.present)).toEqual([target]);
        expect(before.present.pins).toHaveLength(9);
    });

    it('never removes the last pin', () => {
        let history = start();
        for (const pin of history.present.pins) history = removePin(history, pin.id);
        expect(history.present.pins).toHaveLength(1);
        expect(removePin(history, history.present.pins[0].id)).toBe(history);
    });

    it('ignores a pin that is already gone', () => {
        const history = removePin(start(), 'does-not-exist');
        expect(history.past).toHaveLength(0);
    });

    it('can be undone and redone', () => {
        const before = start();
        const after = removePin(before, before.present.pins[0].id);
        expect(undo(after).present).toBe(before.present);
        expect(redo(undo(after)).present).toBe(after.present);
        expect(undo(before)).toBe(before);
        expect(redo(before)).toBe(before);
    });

    it('restores all removed pins in place but leaves moved pins where the user put them', () => {
        let history = start();
        const [first, second, moved] = history.present.pins;
        history = movePin(history, moved.id, 32.8, -96.8);
        history = removePin(removePin(history, first.id), second.id);
        history = restoreRemoved(history);
        expect(history.present.pins.map(p => p.id)).toEqual(history.present.original.map(p => p.id));
        expect(history.present.pins[0]).toEqual(first);
        expect(history.present.pins[2]).toMatchObject({ lat: 32.8, lng: -96.8 });
        expect(restoreRemoved(history)).toBe(history);
    });
});

describe('changing the grid', () => {
    it('lays out a new grid for new settings and can return to the edited one', () => {
        const edited = removePin(start(), start().present.pins[0].id);
        const changed = changeGeometry(edited, { gridSize: 5 });
        expect(changed.present.pins).toHaveLength(25);
        expect(removedPins(changed.present)).toHaveLength(0);
        expect(undo(changed).present.pins).toHaveLength(8);
    });

    it('treats a slider drag as one undo step', () => {
        let history = start();
        for (const radius of [6, 7, 8]) history = changeGeometry(history, { radius });
        expect(history.present.radius).toBe(8);
        expect(undo(history).present.radius).toBe(5);
    });

    it('moves the whole grid without changing its size on the ground or bringing removed pins back', () => {
        const before = removePin(start(), start().present.pins[0].id);
        const after = moveGrid(before, 60, 10);
        expect(after.present.pins).toHaveLength(8);
        const spread = (h: typeof before) => {
            const [a, , , , , , , b] = h.present.pins;
            return distanceKm(a.lat, a.lng, b.lat, b.lng);
        };
        expect(spread(after)).toBeCloseTo(spread(before), 1);
    });

    it('nudges a pin by a distance on the ground and merges repeated key presses', () => {
        const before = start();
        const { id, lat, lng } = before.present.pins[0];
        const after = nudgePin(nudgePin(before, id, 0, 1), id, 0, 1);
        const pin = after.present.pins[0];
        expect(distanceKm(lat, lng, pin.lat, pin.lng)).toBeCloseTo(2, 1);
        expect(undo(after).present).toBe(before.present);
    });
});

describe('pins from outside', () => {
    it('drops invalid and repeated locations and gives every pin its own id', () => {
        const pins = normalizePins([
            { lat: '30.1', lng: '-97.1', id: 'a', name: '78701' },
            { lat: 30.1, lng: -97.1, id: 'b' },
            { lat: 30.2, lng: -97.2, id: 'a' },
            { lat: NaN, lng: 1 },
            { lat: 95, lng: 1 },
            { lat: 30.3, lng: -97.3 },
        ]);
        expect(pins).toHaveLength(3);
        expect(pins[0]).toEqual({ lat: 30.1, lng: -97.1, id: 'a', name: '78701' });
        expect(new Set(pins.map(p => p.id)).size).toBe(3);
    });

    it('uses a radius that covers all pins of a city grid', () => {
        const grid = buildPinnedGrid(
            { centerLat: 30.25, centerLng: -97.75, gridSize: 3, shape: 'ZIP' },
            [{ lat: 30.25, lng: -97.75 }, { lat: 30.33, lng: -97.75 }],
        );
        expect(grid.radius).toBeGreaterThanOrEqual(distanceKm(30.25, -97.75, 30.33, -97.75));
        expect(grid.radius).toBeLessThan(10);
    });
});
