import { HttpStatus, INestApplication, ValidationPipe } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import request from 'supertest';
import { App } from 'supertest/types';
import { AppModule } from '../src/app.module';
import { BucketS3Service } from '../src/modules/bucketS3/bucketS3.service';
import { DonaEventResponseDto, EventCategoryResponseDto } from '../src/modules/event/dto';
import { MailerService } from '../src/modules/mailer/mailer.service';

const VALID_PNG_BUFFER = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d]);

describe('EventController (e2e)', () => {
	jest.setTimeout(30000);

	let app: INestApplication<App>;
	let aliceToken: string;
	let bobToken: string;
	let createdEventId: string;

	const mockMailerService = {
		sendWelcomeEmail: jest.fn(),
		sendVerificationEmail: jest.fn(),
		sendResetPasswordEmail: jest.fn(),
	};

	const mockBucketS3Service = {
		endpoint: 'https://proj.supabase.co/storage/v1/s3',
		uploadImage: jest
			.fn()
			.mockResolvedValue('https://proj.supabase.co/storage/v1/object/public/dona/events/e2e-photo.png'),
		replaceImage: jest
			.fn()
			.mockResolvedValue('https://proj.supabase.co/storage/v1/object/public/dona/events/e2e-replaced.png'),
		removeImage: jest.fn().mockResolvedValue(undefined),
		deleteFileIfManaged: jest.fn().mockResolvedValue(undefined),
		isManagedUrl: jest.fn().mockReturnValue(true),
		uploadFile: jest.fn(),
		deleteFile: jest.fn(),
		getPublicUrl: jest.fn(),
	};

	beforeAll(async () => {
		const moduleFixture: TestingModule = await Test.createTestingModule({
			imports: [AppModule],
		})
			.overrideProvider(MailerService)
			.useValue(mockMailerService)
			.overrideProvider(BucketS3Service)
			.useValue(mockBucketS3Service)
			.compile();

		app = moduleFixture.createNestApplication();
		app.useGlobalPipes(new ValidationPipe({ transform: true, whitelist: true, forbidNonWhitelisted: true }));
		await app.init();

		// Log in Alice (verified user from seed)
		const aliceLogin = await request(app.getHttpServer())
			.post('/auth/login')
			.send({ email: 'alice@dona.app', password: 'Alice@1234!' });
		aliceToken = (aliceLogin.body as { token: string }).token;

		// Log in Bob (verified user from seed)
		const bobLogin = await request(app.getHttpServer())
			.post('/auth/login')
			.send({ email: 'bob@dona.app', password: 'Bob@1234!' });
		bobToken = (bobLogin.body as { token: string }).token;
	});

	afterAll(async () => {
		await app.close();
	});

	describe('GET /events/categories', () => {
		it('should list seeded event categories with default TTL publicly', async () => {
			const response = await request(app.getHttpServer()).get('/events/categories').expect(HttpStatus.OK);
			const categories = response.body as EventCategoryResponseDto[];

			expect(categories.length).toBeGreaterThanOrEqual(6);
			expect(categories.some((c) => c.value === 'accident' && c.defaultTtlMinutes === 120)).toBe(true);
		});
	});

	describe('POST /events', () => {
		it('should reject unauthenticated request', async () => {
			await request(app.getHttpServer())
				.post('/events')
				.send({
					eventCategoryId: 'cat_accident_01',
					title: 'Intersection Accident',
					description: 'Two vehicles involved',
					address: 'Station Avenue',
					latitude: -18.8792,
					longitude: 47.5079,
				})
				.expect(HttpStatus.UNAUTHORIZED);
		});

		it('should reject invalid payload (missing title)', async () => {
			await request(app.getHttpServer())
				.post('/events')
				.set('Authorization', `Bearer ${aliceToken}`)
				.send({
					eventCategoryId: 'cat_accident_01',
					description: 'Two vehicles involved',
					address: 'Station Avenue',
					latitude: -18.8792,
					longitude: 47.5079,
				})
				.expect(HttpStatus.BAD_REQUEST);
		});

		it('should create an event via multipart/form-data, upload photo to S3 bucket, and store only the URL', async () => {
			const response = await request(app.getHttpServer())
				.post('/events')
				.set('Authorization', `Bearer ${aliceToken}`)
				.field('eventCategoryId', 'cat_accident_01')
				.field('title', 'Intersection Accident')
				.field('description', 'Two vehicles involved')
				.field('address', 'Station Avenue')
				.field('latitude', '-18.8792')
				.field('longitude', '47.5079')
				.attach('image', VALID_PNG_BUFFER, { filename: 'crash.png', contentType: 'image/png' })
				.expect(HttpStatus.CREATED);

			const event = response.body as DonaEventResponseDto;
			expect(event.id).toBeDefined();
			expect(event.title).toBe('Intersection Accident');
			expect(event.location.lat).toBe(-18.8792);
			expect(event.location.lng).toBe(47.5079);
			expect(event.imageUrl).toBe('https://proj.supabase.co/storage/v1/object/public/dona/events/e2e-photo.png');
			expect(event.expiresAt).toBeDefined();
			expect(event.reportedBy.isOwner).toBe(true);
			expect(event.hasUserConfirmed).toBe(true);
			expect(event.hasUserResolved).toBe(false);
			expect(event.confirmationsCount).toBeGreaterThanOrEqual(1);

			createdEventId = event.id;
		});
	});

	describe('GET /events (public, personalized & spatial filtering)', () => {
		it('should allow public access for guests without token', async () => {
			const response = await request(app.getHttpServer()).get('/events').expect(HttpStatus.OK);

			const events = response.body as DonaEventResponseDto[];
			expect(Array.isArray(events)).toBe(true);
			const found = events.find((e) => e.id === createdEventId);
			expect(found).toBeDefined();
			expect(found?.reportedBy.isOwner).toBe(false);
			expect(found?.hasUserConfirmed).toBe(false);
		});

		it('should show isOwner and hasUserConfirmed when authenticated as creator', async () => {
			const response = await request(app.getHttpServer())
				.get('/events')
				.set('Authorization', `Bearer ${aliceToken}`)
				.expect(HttpStatus.OK);

			const events = response.body as DonaEventResponseDto[];
			const found = events.find((e) => e.id === createdEventId);
			expect(found).toBeDefined();
			expect(found?.reportedBy.isOwner).toBe(true);
			expect(found?.hasUserConfirmed).toBe(true);
		});

		it('should filter events within GPS radius and exclude events outside the search area', async () => {
			const nearRes = await request(app.getHttpServer())
				.get('/events?lat=-18.8792&lng=47.5079&radiusKm=5')
				.expect(HttpStatus.OK);
			expect((nearRes.body as DonaEventResponseDto[]).some((e) => e.id === createdEventId)).toBe(true);

			const farRes = await request(app.getHttpServer())
				.get('/events?lat=48.8566&lng=2.3522&radiusKm=5')
				.expect(HttpStatus.OK);
			expect((farRes.body as DonaEventResponseDto[]).some((e) => e.id === createdEventId)).toBe(false);
		});
	});

	describe('POST /events/:id/confirm & POST /events/:id/resolve', () => {
		it('should reject confirmation without token', async () => {
			await request(app.getHttpServer()).post(`/events/${createdEventId}/confirm`).expect(HttpStatus.UNAUTHORIZED);
		});

		it('should reject creator confirming again', async () => {
			await request(app.getHttpServer())
				.post(`/events/${createdEventId}/confirm`)
				.set('Authorization', `Bearer ${aliceToken}`)
				.expect(HttpStatus.CONFLICT);
		});

		it('should allow Bob to confirm the event and reject duplicate confirmation', async () => {
			const response = await request(app.getHttpServer())
				.post(`/events/${createdEventId}/confirm`)
				.set('Authorization', `Bearer ${bobToken}`)
				.expect(HttpStatus.OK);

			const event = response.body as DonaEventResponseDto;
			expect(event.id).toBe(createdEventId);
			expect(event.confirmationsCount).toBeGreaterThanOrEqual(2);
			expect(event.hasUserConfirmed).toBe(true);
			expect(event.reportedBy.isOwner).toBe(false);

			await request(app.getHttpServer())
				.post(`/events/${createdEventId}/confirm`)
				.set('Authorization', `Bearer ${bobToken}`)
				.expect(HttpStatus.CONFLICT);
		});

		it('should allow Bob to report the event as resolved and reject duplicate resolution', async () => {
			const response = await request(app.getHttpServer())
				.post(`/events/${createdEventId}/resolve`)
				.set('Authorization', `Bearer ${bobToken}`)
				.expect(HttpStatus.OK);

			const event = response.body as DonaEventResponseDto;
			expect(event.resolutionsCount).toBe(1);
			expect(event.hasUserResolved).toBe(true);
			expect(event.status).toBe('resolving');

			await request(app.getHttpServer())
				.post(`/events/${createdEventId}/resolve`)
				.set('Authorization', `Bearer ${bobToken}`)
				.expect(HttpStatus.CONFLICT);
		});
	});

	describe('PATCH /events/:id & PATCH /events/:id/image', () => {
		it('should reject update without token', async () => {
			await request(app.getHttpServer())
				.patch(`/events/${createdEventId}`)
				.send({ title: 'Modified Title' })
				.expect(HttpStatus.UNAUTHORIZED);
		});

		it('should forbid non-owner non-admin from updating', async () => {
			await request(app.getHttpServer())
				.patch(`/events/${createdEventId}`)
				.set('Authorization', `Bearer ${bobToken}`)
				.send({ title: 'Modified Title by Bob' })
				.expect(HttpStatus.FORBIDDEN);
		});

		it('should allow creator to update the event details and replace its S3 image', async () => {
			const response = await request(app.getHttpServer())
				.patch(`/events/${createdEventId}`)
				.set('Authorization', `Bearer ${aliceToken}`)
				.send({ title: 'Major Intersection Accident' })
				.expect(HttpStatus.OK);

			const event = response.body as DonaEventResponseDto;
			expect(event.title).toBe('Major Intersection Accident');

			const imgRes = await request(app.getHttpServer())
				.patch(`/events/${createdEventId}/image`)
				.set('Authorization', `Bearer ${aliceToken}`)
				.attach('file', VALID_PNG_BUFFER, { filename: 'updated.png', contentType: 'image/png' })
				.expect(HttpStatus.OK);

			expect((imgRes.body as DonaEventResponseDto).imageUrl).toBe(
				'https://proj.supabase.co/storage/v1/object/public/dona/events/e2e-replaced.png',
			);
			expect(mockBucketS3Service.replaceImage).toHaveBeenCalled();
			expect(mockBucketS3Service.removeImage).toHaveBeenCalled();
		});
	});

	describe('DELETE /events/:id', () => {
		it('should reject delete without token', async () => {
			await request(app.getHttpServer()).delete(`/events/${createdEventId}`).expect(HttpStatus.UNAUTHORIZED);
		});

		it('should forbid non-owner non-admin from deleting', async () => {
			await request(app.getHttpServer())
				.delete(`/events/${createdEventId}`)
				.set('Authorization', `Bearer ${bobToken}`)
				.expect(HttpStatus.FORBIDDEN);
		});

		it('should allow creator to delete the event and clean up its S3 photo', async () => {
			await request(app.getHttpServer())
				.delete(`/events/${createdEventId}`)
				.set('Authorization', `Bearer ${aliceToken}`)
				.expect(HttpStatus.OK);

			expect(mockBucketS3Service.deleteFileIfManaged).toHaveBeenCalledWith(
				'https://proj.supabase.co/storage/v1/object/public/dona/events/e2e-replaced.png',
			);

			await request(app.getHttpServer()).get(`/events/${createdEventId}`).expect(HttpStatus.NOT_FOUND);
		});
	});
});
