import {
	BadRequestException,
	ConflictException,
	ForbiddenException,
	Injectable,
	Logger,
	NotFoundException,
	OnModuleDestroy,
	OnModuleInit,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import 'multer';
import { Prisma } from '../../../prisma/generated/client';
import { EventStatus, UserRole } from '../../../prisma/generated/enums';
import { NodeEnv } from '../../config/app';
import { BucketS3Service } from '../bucketS3/bucketS3.service';
import {
	CreateEventRequest,
	DeleteEventResponse,
	DonaEventResponseDto,
	EventCategoryResponseDto,
	GetEventsQueryDto,
	UpdateEventRequest,
} from './dto';
import { EventMapper } from './event.mapper';
import { EventRepository, EventWithDetails } from './event.repository';
import {
	computeBoundingBoxFromRadius,
	computeInitialExpiresAt,
	getDefaultTtlMinutesForCategory,
	haversineDistanceKm,
} from './utils/event-geo-ttl.util';

const EXPIRATION_SWEEP_INTERVAL_MS = 2 * 60 * 1000;
const RADIUS_CANDIDATE_BATCH_SIZE = 500;

/**
 * Application service governing road event creation, S3 photo lifecycle, spatial map queries,
 * community confirmation/resolution voting, and automatic TTL expiration.
 */
@Injectable()
export class EventService implements OnModuleInit, OnModuleDestroy {
	private expirationTimer?: NodeJS.Timeout;
	private readonly logger = new Logger(EventService.name);

	constructor(
		private readonly eventRepository: EventRepository,
		private readonly bucketS3Service: BucketS3Service,
		private readonly configService: ConfigService,
	) {}

	onModuleInit(): void {
		if (this.configService.get<NodeEnv>('app.env') === NodeEnv.TEST) {
			return;
		}

		this.expirationTimer = setInterval(() => {
			void this.eventRepository.expireStaleEvents().catch((error: unknown) => {
				this.logger.error('Failed to expire stale events.', error instanceof Error ? error.stack : String(error));
			});
		}, EXPIRATION_SWEEP_INTERVAL_MS);
		this.expirationTimer.unref();
	}

	onModuleDestroy(): void {
		if (this.expirationTimer) {
			clearInterval(this.expirationTimer);
		}
	}

	/**
	 * Lists all supported incident categories with their default TTL durations.
	 */
	async findCategories(): Promise<EventCategoryResponseDto[]> {
		const categories = await this.eventRepository.findAllCategories();
		return categories.map((cat) => ({
			id: cat.id,
			value: cat.value,
			defaultTtlMinutes: getDefaultTtlMinutesForCategory(cat.value),
		}));
	}

	/**
	 * Creates a road event with category TTL, uploads any attached photo to S3 (with compensating cleanup on DB failure),
	 * and records the author's initial confirmation.
	 */
	async create(
		userId: string,
		createEventDto: CreateEventRequest,
		imageFile?: Express.Multer.File,
	): Promise<DonaEventResponseDto> {
		const category = await this.eventRepository.findCategoryById(createEventDto.eventCategoryId);
		if (!category) {
			throw new BadRequestException(`Unknown event category ID "${createEventDto.eventCategoryId}".`);
		}

		const expiresAt = computeInitialExpiresAt(category.value, createEventDto.expiresAt);
		let uploadedImageUrl: string | undefined;

		if (imageFile) {
			uploadedImageUrl = await this.bucketS3Service.uploadImage(imageFile, 'events');
		}

		try {
			const newEvent = await this.eventRepository.createWithConfirmation({
				eventCategoryId: createEventDto.eventCategoryId,
				title: createEventDto.title,
				description: createEventDto.description,
				address: createEventDto.address,
				latitude: createEventDto.latitude,
				longitude: createEventDto.longitude,
				...(createEventDto.severity && { severity: createEventDto.severity }),
				userId,
				expiresAt,
				...(uploadedImageUrl && { imageUrl: uploadedImageUrl }),
			});

			return this.findOnePersonalized(newEvent.id, userId);
		} catch (error) {
			if (uploadedImageUrl) {
				await this.bucketS3Service.deleteFileIfManaged(uploadedImageUrl);
			}
			throw error;
		}
	}

	/**
	 * Records a user's "still present" confirmation on an active event and extends its expiration window.
	 */
	async confirmEvent(userId: string, eventId: string): Promise<DonaEventResponseDto> {
		const now = new Date();
		const result = await this.eventRepository.confirmEventAtomically(userId, eventId, now);

		if (result.kind === 'not_found') {
			throw new NotFoundException('Event not found.');
		}
		if (result.kind === 'expired') {
			throw new BadRequestException('Cannot confirm an expired event.');
		}
		if (result.kind === 'duplicate') {
			const message = result.isOwner
				? 'You have already confirmed this event upon creation.'
				: 'You have already marked this event as still present.';
			throw new ConflictException(message);
		}

		return this.findOnePersonalized(eventId, userId);
	}

	/**
	 * Records a user's "no longer present" resolution vote and transitions the event to `RESOLVING` or `EXPIRED`.
	 */
	async resolveEvent(userId: string, eventId: string): Promise<DonaEventResponseDto> {
		const now = new Date();
		const result = await this.eventRepository.resolveEventAtomically(userId, eventId, now);

		if (result.kind === 'not_found') {
			throw new NotFoundException('Event not found.');
		}
		if (result.kind === 'expired') {
			throw new BadRequestException('This event has already expired.');
		}
		if (result.kind === 'duplicate') {
			throw new ConflictException('You have already marked this event as resolved.');
		}

		return this.findOnePersonalized(eventId, userId);
	}

	/**
	 * Retrieves events filtered by bounding box or Haversine radius, excluding expired records by default.
	 */
	async findAllPersonalized(
		userId: string | null = null,
		query: GetEventsQueryDto = {},
	): Promise<DonaEventResponseDto[]> {
		const now = new Date();
		const where = this.buildWhereFilter(query, now);
		const limit = query.limit ?? 100;
		const offset = query.offset ?? 0;

		const radiusCenter =
			query.lat !== undefined && query.lng !== undefined ? { lat: query.lat, lng: query.lng } : undefined;
		const radiusKm = query.radiusKm ?? 10;

		if (radiusCenter) {
			const matchingEvents: EventWithDetails[] = [];
			let candidateOffset = 0;

			while (matchingEvents.length < offset + limit) {
				const candidates = await this.eventRepository.findAllWithDetails(
					userId,
					where,
					RADIUS_CANDIDATE_BATCH_SIZE,
					candidateOffset,
				);
				matchingEvents.push(
					...candidates.filter(
						(event) =>
							haversineDistanceKm(radiusCenter.lat, radiusCenter.lng, event.latitude, event.longitude) <= radiusKm,
					),
				);
				candidateOffset += candidates.length;

				if (candidates.length < RADIUS_CANDIDATE_BATCH_SIZE) {
					break;
				}
			}

			return matchingEvents.slice(offset, offset + limit).map((event) => EventMapper.toDto(event, userId));
		}

		const events = await this.eventRepository.findAllWithDetails(userId, where, limit, offset);
		return events.map((event) => EventMapper.toDto(event, userId));
	}

	/**
	 * Retrieves a single event by ID with personalized `isOwner`, `hasUserConfirmed`, and `hasUserResolved` flags.
	 */
	async findOnePersonalized(id: string, userId: string | null = null): Promise<DonaEventResponseDto> {
		const event = await this.eventRepository.findOneWithDetails(id, userId);
		if (!event) {
			throw new NotFoundException(`Event with ID #${id} not found.`);
		}

		return EventMapper.toDto(event, userId);
	}

	/**
	 * Updates event metadata (and optionally replaces its S3 photo) if the caller is the author or an `ADMIN`.
	 */
	async update(
		userId: string,
		id: string,
		updateEventDto: UpdateEventRequest,
		userRole?: UserRole,
		imageFile?: Express.Multer.File,
	): Promise<DonaEventResponseDto> {
		const event = await this.assertCanModifyEvent(userId, id, userRole);

		const { expiresAt: rawExpiresAt, ...restDto } = updateEventDto;
		let parsedExpiresAt: Date | undefined;
		if (rawExpiresAt !== undefined) {
			parsedExpiresAt = computeInitialExpiresAt(null, rawExpiresAt);
		}

		let nextImageUrl: string | undefined;
		if (imageFile) {
			nextImageUrl = await this.bucketS3Service.replaceImage(imageFile, 'events', event.imageUrl);
		}

		try {
			await this.eventRepository.update(id, {
				...restDto,
				...(parsedExpiresAt && { expiresAt: parsedExpiresAt }),
				...(nextImageUrl && { imageUrl: nextImageUrl }),
			});
		} catch (error) {
			if (nextImageUrl) {
				await this.bucketS3Service.removeImage(nextImageUrl);
			}
			throw error;
		}

		if (nextImageUrl) {
			await this.bucketS3Service.removeImage(event.imageUrl);
		}

		return this.findOnePersonalized(id, userId);
	}

	/**
	 * Uploads or replaces an incident photo in the S3 bucket and persists only the public URL.
	 */
	async updateImage(
		userId: string,
		id: string,
		imageFile: Express.Multer.File,
		userRole?: UserRole,
	): Promise<DonaEventResponseDto> {
		const event = await this.assertCanModifyEvent(userId, id, userRole);
		const imageUrl = await this.bucketS3Service.replaceImage(imageFile, 'events', event.imageUrl);

		try {
			await this.eventRepository.update(id, { imageUrl });
		} catch (error) {
			await this.bucketS3Service.removeImage(imageUrl);
			throw error;
		}

		await this.bucketS3Service.removeImage(event.imageUrl);
		return this.findOnePersonalized(id, userId);
	}

	/**
	 * Deletes an event's stored S3 image and clears `imageUrl` in PostgreSQL.
	 */
	async removeImage(userId: string, id: string, userRole?: UserRole): Promise<DonaEventResponseDto> {
		const event = await this.assertCanModifyEvent(userId, id, userRole);
		await this.eventRepository.update(id, { imageUrl: null });
		await this.bucketS3Service.removeImage(event.imageUrl);
		return this.findOnePersonalized(id, userId);
	}

	/**
	 * Deletes an event and removes its associated S3 photo if the caller is the author or an `ADMIN`.
	 */
	async remove(userId: string, id: string, userRole?: UserRole): Promise<DeleteEventResponse> {
		const event = await this.assertCanModifyEvent(userId, id, userRole);

		await this.eventRepository.delete(id);
		await this.bucketS3Service.deleteFileIfManaged(event.imageUrl);

		return { message: 'Event deleted successfully.' };
	}

	private async assertCanModifyEvent(userId: string, eventId: string, userRole?: UserRole) {
		const event = await this.eventRepository.findById(eventId);
		if (!event) {
			throw new NotFoundException(`Event with ID #${eventId} not found.`);
		}

		if (event.userId !== userId && userRole !== UserRole.ADMIN) {
			throw new ForbiddenException('You do not have permission to modify this event.');
		}

		return event;
	}

	private buildWhereFilter(query: GetEventsQueryDto, now: Date): Prisma.EventWhereInput {
		const andConditions: Prisma.EventWhereInput[] = [];

		if (query.status) {
			andConditions.push({ status: query.status });
		} else if (!query.includeExpired) {
			andConditions.push({
				status: { not: EventStatus.EXPIRED },
				OR: [{ expiresAt: null }, { expiresAt: { gt: now } }],
			});
		}

		if (query.severity) {
			andConditions.push({ severity: query.severity });
		}

		if (query.category) {
			andConditions.push({
				OR: [
					{ eventCategoryId: query.category },
					{ eventCategory: { value: { equals: query.category, mode: 'insensitive' } } },
				],
			});
		}

		if (query.lat !== undefined && query.lng !== undefined) {
			const bbox = computeBoundingBoxFromRadius(query.lat, query.lng, query.radiusKm ?? 10);
			andConditions.push({
				latitude: { gte: bbox.minLat, lte: bbox.maxLat },
				...(bbox.longitudeRanges.length === 1
					? { longitude: { gte: bbox.longitudeRanges[0].minLng, lte: bbox.longitudeRanges[0].maxLng } }
					: {
							OR: bbox.longitudeRanges.map((range) => ({
								longitude: { gte: range.minLng, lte: range.maxLng },
							})),
						}),
			});
		} else if (
			query.minLat !== undefined ||
			query.maxLat !== undefined ||
			query.minLng !== undefined ||
			query.maxLng !== undefined
		) {
			andConditions.push({
				...(query.minLat !== undefined || query.maxLat !== undefined
					? {
							latitude: {
								...(query.minLat !== undefined && { gte: query.minLat }),
								...(query.maxLat !== undefined && { lte: query.maxLat }),
							},
						}
					: {}),
				...(query.minLng !== undefined || query.maxLng !== undefined
					? {
							longitude: {
								...(query.minLng !== undefined && { gte: query.minLng }),
								...(query.maxLng !== undefined && { lte: query.maxLng }),
							},
						}
					: {}),
			});
		}

		return andConditions.length > 0 ? { AND: andConditions } : {};
	}
}
