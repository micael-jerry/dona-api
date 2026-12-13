import { BadRequestException } from '@nestjs/common';

const EARTH_RADIUS_KM = 6371;

const CATEGORY_DEFAULT_TTL_MINUTES: Record<string, number> = {
	police: 45,
	traffic_jam: 60,
	accident: 120,
	hazard: 24 * 60,
	closure: 72 * 60,
	other: 120,
};

/**
 * Returns the default expiration time-to-live (in minutes) configured for an incident category slug.
 */
export function getDefaultTtlMinutesForCategory(categoryValue?: string | null): number {
	if (!categoryValue) {
		return 120;
	}
	const key = categoryValue.toLowerCase();
	return Object.hasOwn(CATEGORY_DEFAULT_TTL_MINUTES, key) ? CATEGORY_DEFAULT_TTL_MINUTES[key] : 120;
}

/**
 * Resolves the initial `expiresAt` timestamp from either a validated future date or the category's default TTL.
 */
export function computeInitialExpiresAt(
	categoryValue?: string | null,
	explicitExpiresAt?: string | Date | null,
	now = new Date(),
): Date {
	if (explicitExpiresAt) {
		const parsed = explicitExpiresAt instanceof Date ? explicitExpiresAt : new Date(explicitExpiresAt);
		if (Number.isNaN(parsed.getTime()) || parsed <= now) {
			throw new BadRequestException('Event expiration timestamp must be a valid date in the future.');
		}
		return parsed;
	}

	const ttlMinutes = getDefaultTtlMinutesForCategory(categoryValue);
	return new Date(now.getTime() + ttlMinutes * 60_000);
}

/**
 * Extends an active event's expiration window by 50% of its category TTL upon confirmation, capped at 2x default TTL.
 */
export function computeExtendedExpiresAt(
	currentExpiresAt: Date | null,
	categoryValue?: string | null,
	now = new Date(),
): Date {
	const ttlMinutes = getDefaultTtlMinutesForCategory(categoryValue);
	const extensionMs = Math.round(ttlMinutes * 0.5) * 60_000;
	const maxAllowedExpiry = new Date(now.getTime() + ttlMinutes * 2 * 60_000);
	const baseTime = currentExpiresAt && currentExpiresAt > now ? currentExpiresAt.getTime() : now.getTime();
	const extended = new Date(baseTime + extensionMs);

	return extended > maxAllowedExpiry ? maxAllowedExpiry : extended;
}

/**
 * Computes a latitude/longitude SQL bounding box enclosing a circular radius around `(lat, lng)`.
 */
export function computeBoundingBoxFromRadius(
	lat: number,
	lng: number,
	radiusKm: number,
): { minLat: number; maxLat: number; longitudeRanges: { minLng: number; maxLng: number }[] } {
	const angularRadius = radiusKm / EARTH_RADIUS_KM;
	const latitudeRadians = (lat * Math.PI) / 180;
	const latDelta = (angularRadius * 180) / Math.PI;
	const reachesPole = Math.abs(latitudeRadians) + angularRadius >= Math.PI / 2;
	const lngDelta = reachesPole ? 180 : (Math.asin(Math.sin(angularRadius) / Math.cos(latitudeRadians)) * 180) / Math.PI;
	const minLng = lng - lngDelta;
	const maxLng = lng + lngDelta;
	let longitudeRanges: { minLng: number; maxLng: number }[];

	if (reachesPole || lngDelta >= 180) {
		longitudeRanges = [{ minLng: -180, maxLng: 180 }];
	} else if (minLng < -180) {
		longitudeRanges = [
			{ minLng: -180, maxLng },
			{ minLng: minLng + 360, maxLng: 180 },
		];
	} else if (maxLng > 180) {
		longitudeRanges = [
			{ minLng: -180, maxLng: maxLng - 360 },
			{ minLng, maxLng: 180 },
		];
	} else {
		longitudeRanges = [{ minLng, maxLng }];
	}

	return {
		minLat: Math.max(-90, lat - latDelta),
		maxLat: Math.min(90, lat + latDelta),
		longitudeRanges,
	};
}

/**
 * Computes great-circle distance in kilometers between two GPS coordinates using the Haversine formula.
 */
export function haversineDistanceKm(lat1: number, lng1: number, lat2: number, lng2: number): number {
	const toRad = (deg: number) => (deg * Math.PI) / 180;
	const dLat = toRad(lat2 - lat1);
	const dLng = toRad(lng2 - lng1);
	const a =
		Math.sin(dLat / 2) * Math.sin(dLat / 2) +
		Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) * Math.sin(dLng / 2);

	return 2 * EARTH_RADIUS_KM * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}
