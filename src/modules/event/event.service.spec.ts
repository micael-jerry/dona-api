import { BadRequestException, ConflictException, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import 'multer';
import { EventSeverity, EventStatus } from '../../../prisma/generated/enums';
import { NodeEnv } from '../../config/app';
import { BucketS3Service } from '../bucketS3/bucketS3.service';
import { calculateResolutionStatus, EventRepository, EventWithDetails } from './event.repository';
import { EventService } from './event.service';
import { computeBoundingBoxFromRadius } from './utils/event-geo-ttl.util';

const VALID_PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d]);

describe('EventService (S3 images, TTL lifecycle, spatial filter & resolveEvent)', () => {
	let service: EventService;
	let repo: jest.Mocked<EventRepository>;
	let bucketS3: jest.Mocked<
		Pick<BucketS3Service, 'uploadImage' | 'replaceImage' | 'removeImage' | 'deleteFileIfManaged'>
	>;
	let configService: jest.Mocked<ConfigService>;

	const makeDetailedEvent = (overrides: Partial<EventWithDetails> = {}): EventWithDetails => ({
		id: 'evt_100',
		userId: 'user_alice',
		eventCategoryId: 'cat_accident_01',
		severity: EventSeverity.MEDIUM,
		status: EventStatus.ACTIVE,
		latitude: -18.8792,
		longitude: 47.5079,
		title: 'Road Collision',
		description: 'Minor collision',
		address: 'Station Ave',
		imageUrl: 'https://proj.supabase.co/storage/v1/object/public/dona/events/init.png',
		expiresAt: new Date(Date.now() + 2 * 60 * 60 * 1000),
		createdAt: new Date(),
		updatedAt: new Date(),
		user: {
			id: 'user_alice',
			name: 'Alice',
			pseudo: 'alice42',
			avatar: null,
			_count: { userConfirmEvents: 1, userResolveEvents: 0, events: 1 },
		},
		eventCategory: {
			id: 'cat_accident_01',
			value: 'accident',
			createdAt: new Date(),
			updatedAt: new Date(),
		},
		_count: { confirmations: 1, resolutions: 0 },
		confirmations: [{ id: 'c1' }],
		resolutions: [],
		...overrides,
	});

	beforeEach(() => {
		repo = {
			findCategoryById: jest.fn().mockResolvedValue({
				id: 'cat_accident_01',
				value: 'accident',
				createdAt: new Date(),
				updatedAt: new Date(),
			}),
			findAllCategories: jest.fn().mockResolvedValue([]),
			createWithConfirmation: jest.fn().mockResolvedValue({ id: 'evt_100' }),
			findById: jest.fn().mockResolvedValue(makeDetailedEvent()),
			findConfirmation: jest.fn().mockResolvedValue(null),
			createConfirmation: jest.fn().mockResolvedValue({ id: 'c2' }),
			confirmEventAtomically: jest.fn().mockResolvedValue({ kind: 'confirmed' }),
			findResolution: jest.fn().mockResolvedValue(null),
			createResolution: jest.fn().mockResolvedValue({ id: 'r1' }),
			resolveEventAtomically: jest.fn().mockResolvedValue({ kind: 'resolved', status: EventStatus.RESOLVING }),
			update: jest.fn().mockResolvedValue(makeDetailedEvent()),
			delete: jest.fn().mockResolvedValue(makeDetailedEvent()),
			findAllWithDetails: jest.fn().mockResolvedValue([makeDetailedEvent()]),
			findOneWithDetails: jest.fn().mockResolvedValue(makeDetailedEvent()),
			expireStaleEvents: jest.fn().mockResolvedValue(0),
		} as unknown as jest.Mocked<EventRepository>;

		bucketS3 = {
			uploadImage: jest
				.fn()
				.mockResolvedValue('https://proj.supabase.co/storage/v1/object/public/dona/events/uploaded.png'),
			replaceImage: jest
				.fn()
				.mockResolvedValue('https://proj.supabase.co/storage/v1/object/public/dona/events/replaced.png'),
			removeImage: jest.fn().mockResolvedValue(undefined),
			deleteFileIfManaged: jest.fn().mockResolvedValue(undefined),
		};

		configService = {
			get: jest.fn().mockReturnValue(NodeEnv.TEST),
		} as unknown as jest.Mocked<ConfigService>;

		service = new EventService(repo, bucketS3 as unknown as BucketS3Service, configService);
	});

	it('uploads an attached photo to S3 on create, computes default expiresAt, and cleans up S3 if DB fails', async () => {
		const fakeFile = {
			buffer: VALID_PNG,
			mimetype: 'image/png',
			originalname: 'crash.png',
		} as Express.Multer.File;

		await service.create(
			'user_alice',
			{
				eventCategoryId: 'cat_accident_01',
				title: 'Crash',
				description: 'Two cars',
				address: 'Main Rd',
				latitude: -18.8792,
				longitude: 47.5079,
			},
			fakeFile,
		);

		expect(bucketS3.uploadImage.mock.calls[0]).toEqual([fakeFile, 'events']);
		const createdArg = repo.createWithConfirmation.mock.calls[0]?.[0];
		expect(createdArg?.imageUrl).toBe('https://proj.supabase.co/storage/v1/object/public/dona/events/uploaded.png');
		expect(createdArg?.expiresAt).toBeInstanceOf(Date);

		// Simulate DB failure on create -> must rollback uploaded S3 file
		repo.createWithConfirmation.mockRejectedValueOnce(new Error('DB write error'));
		await expect(
			service.create(
				'user_alice',
				{
					eventCategoryId: 'cat_accident_01',
					title: 'Crash',
					description: 'Two cars',
					address: 'Main Rd',
					latitude: -18.8792,
					longitude: 47.5079,
				},
				fakeFile,
			),
		).rejects.toThrow('DB write error');

		expect(bucketS3.deleteFileIfManaged.mock.calls).toContainEqual([
			'https://proj.supabase.co/storage/v1/object/public/dona/events/uploaded.png',
		]);
	});

	it('expires an event after three resolutions when it has only one confirmation', () => {
		expect(calculateResolutionStatus(1, 2)).toBe(EventStatus.EXPIRED);
	});

	it('commits confirmation votes and event TTL updates atomically', async () => {
		repo.findOneWithDetails.mockResolvedValueOnce(
			makeDetailedEvent({
				status: EventStatus.RESOLVING,
				_count: { confirmations: 1, resolutions: 1 },
			}),
		);

		await service.confirmEvent('user_bob', 'evt_100');

		const [userId, eventId, confirmedAt] = repo.confirmEventAtomically.mock.calls[0];
		expect(userId).toBe('user_bob');
		expect(eventId).toBe('evt_100');
		expect(confirmedAt).toBeInstanceOf(Date);
	});

	it('logs expiration sweep failures and keeps subsequent sweeps enabled', async () => {
		jest.useFakeTimers();
		const loggerError = jest.spyOn(Logger.prototype, 'error').mockImplementation();
		try {
			configService.get.mockReturnValue(NodeEnv.PROD);
			repo.expireStaleEvents.mockRejectedValueOnce(new Error('temporary database failure')).mockResolvedValueOnce(0);

			service.onModuleInit();
			await jest.advanceTimersByTimeAsync(2 * 60 * 1000);
			await jest.advanceTimersByTimeAsync(2 * 60 * 1000);

			expect(repo.expireStaleEvents.mock.calls.length).toBe(2);
			expect(loggerError.mock.calls.length).toBeGreaterThan(0);
		} finally {
			service.onModuleDestroy();
			loggerError.mockRestore();
			jest.useRealTimers();
		}
	});

	it('persists a replacement image before deleting the previous object', async () => {
		const fakeFile = {
			buffer: VALID_PNG,
			mimetype: 'image/png',
			originalname: 'replacement.png',
		} as Express.Multer.File;

		await service.updateImage('user_alice', 'evt_100', fakeFile, undefined);

		expect(repo.update.mock.calls).toContainEqual([
			'evt_100',
			{ imageUrl: 'https://proj.supabase.co/storage/v1/object/public/dona/events/replaced.png' },
		]);
		expect(bucketS3.removeImage.mock.calls).toContainEqual([
			'https://proj.supabase.co/storage/v1/object/public/dona/events/init.png',
		]);
		expect(repo.update.mock.invocationCallOrder[0]).toBeLessThan(bucketS3.removeImage.mock.invocationCallOrder[0]);
	});

	it('deletes a newly uploaded replacement when image URL persistence fails', async () => {
		const fakeFile = {
			buffer: VALID_PNG,
			mimetype: 'image/png',
			originalname: 'replacement.png',
		} as Express.Multer.File;
		repo.update.mockRejectedValueOnce(new Error('DB write error'));

		await expect(service.updateImage('user_alice', 'evt_100', fakeFile, undefined)).rejects.toThrow('DB write error');

		expect(bucketS3.removeImage.mock.calls).toContainEqual([
			'https://proj.supabase.co/storage/v1/object/public/dona/events/replaced.png',
		]);
	});

	it('persists removal of an image before deleting the previous object', async () => {
		await service.removeImage('user_alice', 'evt_100');

		expect(repo.update.mock.calls).toContainEqual(['evt_100', { imageUrl: null }]);
		expect(bucketS3.removeImage.mock.calls).toContainEqual([
			'https://proj.supabase.co/storage/v1/object/public/dona/events/init.png',
		]);
		expect(repo.update.mock.invocationCallOrder[0]).toBeLessThan(bucketS3.removeImage.mock.invocationCallOrder[0]);
	});

	it('records user resolution vote, transitions status to RESOLVING, and rejects duplicate resolution', async () => {
		repo.findOneWithDetails.mockResolvedValueOnce(
			makeDetailedEvent({
				status: EventStatus.RESOLVING,
				_count: { confirmations: 1, resolutions: 1 },
				resolutions: [{ id: 'r1' }],
			}),
		);

		const resolvedDto = await service.resolveEvent('user_bob', 'evt_100');

		const [userId, eventId, resolvedAt] = repo.resolveEventAtomically.mock.calls[0];
		expect(userId).toBe('user_bob');
		expect(eventId).toBe('evt_100');
		expect(resolvedAt).toBeInstanceOf(Date);
		expect(resolvedDto.hasUserResolved).toBe(true);

		repo.resolveEventAtomically.mockResolvedValueOnce({
			kind: 'duplicate',
		});

		await expect(service.resolveEvent('user_bob', 'evt_100')).rejects.toThrow(ConflictException);
	});

	it('rejects confirmation on an already expired event', async () => {
		repo.confirmEventAtomically.mockResolvedValueOnce({ kind: 'expired' });

		await expect(service.confirmEvent('user_bob', 'evt_100')).rejects.toThrow(BadRequestException);
	});

	it('filters events by radius (Haversine) and deletes S3 image when an event is removed', async () => {
		const nearEvent = makeDetailedEvent({ id: 'near', latitude: -18.8792, longitude: 47.5079 });
		const farEvent = makeDetailedEvent({ id: 'far', latitude: -19.5, longitude: 47.5079 });
		repo.findAllWithDetails.mockResolvedValueOnce([nearEvent, farEvent]);

		const filtered = await service.findAllPersonalized(null, {
			lat: -18.8792,
			lng: 47.5079,
			radiusKm: 5,
		});

		expect(filtered).toHaveLength(1);
		expect(filtered[0].id).toBe('near');

		await service.remove('user_alice', 'evt_100');
		expect(bucketS3.deleteFileIfManaged.mock.calls).toContainEqual([
			'https://proj.supabase.co/storage/v1/object/public/dona/events/init.png',
		]);
	});

	it('applies radius pagination across all candidate batches, not only the first batch', async () => {
		const outsideRadiusEvents = [...Array(500).keys()].map((index) =>
			makeDetailedEvent({ id: `outside-${index}`, latitude: -19.5, longitude: 47.5079 }),
		);
		const inRadiusEvents = [
			makeDetailedEvent({ id: 'near-first', latitude: -18.8792, longitude: 47.5079 }),
			makeDetailedEvent({ id: 'near-second', latitude: -18.8792, longitude: 47.5079 }),
		];
		repo.findAllWithDetails
			.mockReset()
			.mockResolvedValueOnce(outsideRadiusEvents)
			.mockResolvedValueOnce(inRadiusEvents);

		const filtered = await service.findAllPersonalized(null, {
			lat: -18.8792,
			lng: 47.5079,
			radiusKm: 5,
			offset: 1,
			limit: 1,
		});

		expect(filtered.map((event) => event.id)).toEqual(['near-second']);
		expect(repo.findAllWithDetails.mock.calls.map(([, , take, skip]) => [take, skip])).toEqual([
			[500, 0],
			[500, 500],
		]);
	});

	it('includes both sides of the antimeridian in the SQL candidate filter', async () => {
		const acrossBoundary = makeDetailedEvent({
			id: 'across-boundary',
			latitude: 0,
			longitude: -179.99,
		});
		repo.findAllWithDetails.mockResolvedValueOnce([acrossBoundary]);

		const filtered = await service.findAllPersonalized(null, {
			lat: 0,
			lng: 179.99,
			radiusKm: 5,
		});

		expect(filtered.map((event) => event.id)).toEqual(['across-boundary']);
		const expectedRanges = computeBoundingBoxFromRadius(0, 179.99, 5).longitudeRanges;
		const whereJson = JSON.stringify(repo.findAllWithDetails.mock.calls[0][1]);
		const longitudeRangesJson = JSON.stringify(
			expectedRanges.map((range) => ({
				longitude: { gte: range.minLng, lte: range.maxLng },
			})),
		);
		expect(whereJson).toContain(longitudeRangesJson);
	});

	it('includes opposite-longitude events when a radius reaches a pole', async () => {
		const nearPoleEvent = makeDetailedEvent({
			id: 'near-pole',
			latitude: 89.9,
			longitude: 179.9,
		});
		repo.findAllWithDetails.mockResolvedValueOnce([nearPoleEvent]);

		const filtered = await service.findAllPersonalized(null, {
			lat: 89.9,
			lng: 0,
			radiusKm: 50,
		});

		expect(filtered.map((event) => event.id)).toEqual(['near-pole']);
		const whereJson = JSON.stringify(repo.findAllWithDetails.mock.calls[0][1]);
		expect(whereJson).toContain('"longitude":{"gte":-180,"lte":180}');
	});
});
