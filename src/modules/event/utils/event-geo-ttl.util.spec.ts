import { computeBoundingBoxFromRadius } from './event-geo-ttl.util';

describe('computeBoundingBoxFromRadius', () => {
	it('uses one longitude range when the bounds do not cross the antimeridian', () => {
		const { longitudeRanges } = computeBoundingBoxFromRadius(0, 0, 10);
		const longitudeDelta = (10 / 6371) * (180 / Math.PI);

		expect(longitudeRanges).toHaveLength(1);
		expect(longitudeRanges[0].minLng).toBeCloseTo(-longitudeDelta);
		expect(longitudeRanges[0].maxLng).toBeCloseTo(longitudeDelta);
	});

	it('splits longitude bounds that cross the antimeridian into two ranges', () => {
		const eastCrossing = computeBoundingBoxFromRadius(0, 179.9, 50).longitudeRanges;
		const westCrossing = computeBoundingBoxFromRadius(0, -179.9, 50).longitudeRanges;
		const longitudeDelta = (50 / 6371) * (180 / Math.PI);

		expect(eastCrossing).toHaveLength(2);
		expect(eastCrossing[0].minLng).toBe(-180);
		expect(eastCrossing[0].maxLng).toBeCloseTo(179.9 + longitudeDelta - 360);
		expect(eastCrossing[1].minLng).toBeCloseTo(179.9 - longitudeDelta);
		expect(eastCrossing[1].maxLng).toBe(180);

		expect(westCrossing).toHaveLength(2);
		expect(westCrossing[0].minLng).toBe(-180);
		expect(westCrossing[0].maxLng).toBeCloseTo(-179.9 + longitudeDelta);
		expect(westCrossing[1].minLng).toBeCloseTo(-179.9 - longitudeDelta + 360);
		expect(westCrossing[1].maxLng).toBe(180);
	});
});
