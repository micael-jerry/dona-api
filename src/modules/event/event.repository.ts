import {
	Event,
	EventCategory,
	EventStatus,
	Prisma,
	UserConfirmEvent,
	UserResolveEvent,
} from '../../../prisma/generated/client';
import { EventUncheckedCreateInput, EventUpdateInput } from '../../../prisma/generated/models';
import { Injectable } from '@nestjs/common';
import { DbService } from '../../db/db.service';
import { computeExtendedExpiresAt } from './utils/event-geo-ttl.util';

export type EventWithDetails = Prisma.EventGetPayload<{
	include: {
		user: {
			select: {
				id: true;
				name: true;
				pseudo: true;
				avatar: true;
				_count: {
					select: {
						userConfirmEvents: true;
						userResolveEvents: true;
						events: true;
					};
				};
			};
		};
		eventCategory: true;
		_count: {
			select: {
				confirmations: true;
				resolutions: true;
			};
		};
		confirmations: {
			select: { id: true };
		};
		resolutions: {
			select: { id: true };
		};
	};
}>;

export type ResolveEventResult =
	{ kind: 'not_found' } | { kind: 'expired' } | { kind: 'duplicate' } | { kind: 'resolved'; status: EventStatus };

export type ConfirmEventResult =
	{ kind: 'not_found' } | { kind: 'expired' } | { kind: 'duplicate'; isOwner: boolean } | { kind: 'confirmed' };

export function calculateResolutionStatus(confirmations: number, resolutions: number): EventStatus {
	const nextResolutions = resolutions + 1;
	return nextResolutions >= 3 && nextResolutions >= confirmations ? EventStatus.EXPIRED : EventStatus.RESOLVING;
}

/**
 * Persistence gateway for road events, categories, community confirmations, and resolution votes.
 * Uses strictly generated Prisma client types without raw SQL coupling.
 */
@Injectable()
export class EventRepository {
	constructor(private readonly dbService: DbService) {}

	async findAllCategories(): Promise<EventCategory[]> {
		return this.dbService.eventCategory.findMany({
			orderBy: { value: 'asc' },
		});
	}

	async findCategoryById(id: string): Promise<EventCategory | null> {
		return this.dbService.eventCategory.findUnique({
			where: { id },
		});
	}

	/**
	 * Creates an event and records the author's initial confirmation atomically in a single transaction.
	 */
	async createWithConfirmation(data: EventUncheckedCreateInput): Promise<Event> {
		return this.dbService.$transaction(async (tx) => {
			const newEvent = await tx.event.create({ data });

			if (data.userId) {
				await tx.userConfirmEvent.create({
					data: {
						userId: data.userId,
						eventId: newEvent.id,
					},
				});
			}

			return newEvent;
		});
	}

	async findById(id: string): Promise<Event | null> {
		return this.dbService.event.findUnique({
			where: { id },
		});
	}

	async findConfirmation(userId: string, eventId: string): Promise<UserConfirmEvent | null> {
		return this.dbService.userConfirmEvent.findUnique({
			where: {
				userId_eventId: {
					userId,
					eventId,
				},
			},
		});
	}

	async createConfirmation(userId: string, eventId: string): Promise<UserConfirmEvent> {
		return this.dbService.userConfirmEvent.create({
			data: {
				userId,
				eventId,
			},
		});
	}

	async confirmEventAtomically(userId: string, eventId: string, now = new Date()): Promise<ConfirmEventResult> {
		for (let attempt = 0; attempt < 3; attempt += 1) {
			try {
				return await this.dbService.$transaction(
					async (tx) => {
						await tx.$queryRaw`SELECT "id" FROM "events" WHERE "id" = ${eventId} FOR UPDATE`;

						const event = await tx.event.findUnique({
							where: { id: eventId },
							include: this.buildDetailsInclude(userId),
						});
						if (!event) {
							return { kind: 'not_found' };
						}
						if (event.status === EventStatus.EXPIRED || (event.expiresAt && event.expiresAt <= now)) {
							return { kind: 'expired' };
						}

						const existingConfirmation = await tx.userConfirmEvent.findUnique({
							where: { userId_eventId: { userId, eventId } },
						});
						if (existingConfirmation) {
							return { kind: 'duplicate', isOwner: event.userId === userId };
						}

						try {
							await tx.userConfirmEvent.create({ data: { userId, eventId } });
						} catch (error) {
							if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
								return { kind: 'duplicate', isOwner: event.userId === userId };
							}
							throw error;
						}

						const nextConfirmations = event._count.confirmations + 1;
						const shouldRestoreActive =
							event.status === EventStatus.RESOLVING && nextConfirmations > event._count.resolutions;
						const extendedExpiresAt = computeExtendedExpiresAt(event.expiresAt, event.eventCategory?.value, now);

						await tx.event.update({
							where: { id: eventId },
							data: {
								expiresAt: extendedExpiresAt,
								...(shouldRestoreActive && { status: EventStatus.ACTIVE }),
							},
						});

						return { kind: 'confirmed' };
					},
					{
						isolationLevel: Prisma.TransactionIsolationLevel.Serializable,
						maxWait: 5_000,
						timeout: 10_000,
					},
				);
			} catch (error) {
				if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2034' && attempt < 2) {
					await new Promise((resolve) => setTimeout(resolve, 50 * (attempt + 1)));
					continue;
				}
				throw error;
			}
		}

		throw new Error('Unable to confirm event after retrying serialization conflicts.');
	}

	async findResolution(userId: string, eventId: string): Promise<UserResolveEvent | null> {
		return this.dbService.userResolveEvent.findUnique({
			where: {
				userId_eventId: {
					userId,
					eventId,
				},
			},
		});
	}

	async createResolution(userId: string, eventId: string): Promise<UserResolveEvent> {
		return this.dbService.userResolveEvent.create({
			data: {
				userId,
				eventId,
			},
		});
	}

	async resolveEventAtomically(userId: string, eventId: string, now = new Date()): Promise<ResolveEventResult> {
		for (let attempt = 0; attempt < 3; attempt += 1) {
			try {
				return await this.dbService.$transaction(
					async (tx) => {
						await tx.$queryRaw`SELECT "id" FROM "events" WHERE "id" = ${eventId} FOR UPDATE`;

						const event = await tx.event.findUnique({
							where: { id: eventId },
							include: this.buildDetailsInclude(userId),
						});
						if (!event) {
							return { kind: 'not_found' };
						}
						if (event.status === EventStatus.EXPIRED || (event.expiresAt && event.expiresAt <= now)) {
							return { kind: 'expired' };
						}

						const existingResolution = await tx.userResolveEvent.findUnique({
							where: { userId_eventId: { userId, eventId } },
						});
						if (existingResolution) {
							return { kind: 'duplicate' };
						}

						try {
							await tx.userResolveEvent.create({ data: { userId, eventId } });
						} catch (error) {
							if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
								return { kind: 'duplicate' };
							}
							throw error;
						}

						const nextStatus = calculateResolutionStatus(event._count.confirmations, event._count.resolutions);

						if (event.status !== nextStatus) {
							await tx.event.update({
								where: { id: eventId },
								data: { status: nextStatus },
							});
						}

						return { kind: 'resolved', status: nextStatus };
					},
					{
						isolationLevel: Prisma.TransactionIsolationLevel.Serializable,
						maxWait: 5_000,
						timeout: 10_000,
					},
				);
			} catch (error) {
				if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2034' && attempt < 2) {
					await new Promise((resolve) => setTimeout(resolve, 50 * (attempt + 1)));
					continue;
				}
				throw error;
			}
		}

		throw new Error('Unable to resolve event after retrying serialization conflicts.');
	}

	async update(id: string, data: EventUpdateInput): Promise<Event> {
		return this.dbService.event.update({
			where: { id },
			data,
		});
	}

	async delete(id: string): Promise<Event> {
		return this.dbService.event.delete({
			where: { id },
		});
	}

	/**
	 * Marks all non-expired events whose `expiresAt` timestamp has elapsed as `EXPIRED`.
	 */
	async expireStaleEvents(now = new Date()): Promise<number> {
		const result = await this.dbService.event.updateMany({
			where: {
				status: { not: EventStatus.EXPIRED },
				expiresAt: { lte: now },
			},
			data: {
				status: EventStatus.EXPIRED,
			},
		});

		return result.count;
	}

	/**
	 * Fetches events matching `where` with author reputation counts and caller-specific vote state.
	 */
	async findAllWithDetails(
		userId: string | null = null,
		where: Prisma.EventWhereInput = {},
		take = 100,
		skip = 0,
	): Promise<EventWithDetails[]> {
		return this.dbService.event.findMany({
			where,
			include: this.buildDetailsInclude(userId),
			orderBy: { createdAt: 'desc' },
			take,
			skip,
		});
	}

	/**
	 * Fetches a single event by ID with full category, author, and caller-specific vote details.
	 */
	async findOneWithDetails(id: string, userId: string | null = null): Promise<EventWithDetails | null> {
		return this.dbService.event.findUnique({
			where: { id },
			include: this.buildDetailsInclude(userId),
		});
	}

	private buildDetailsInclude(userId: string | null) {
		const userScopedFilter = userId
			? {
					where: { userId },
					select: { id: true },
				}
			: {
					where: { id: 'non-existing' },
					select: { id: true },
				};

		return {
			user: {
				select: {
					id: true,
					name: true,
					pseudo: true,
					avatar: true,
					_count: {
						select: {
							userConfirmEvents: true,
							userResolveEvents: true,
							events: true,
						},
					},
				},
			},
			eventCategory: true,
			_count: {
				select: {
					confirmations: true,
					resolutions: true,
				},
			},
			confirmations: userScopedFilter,
			resolutions: userScopedFilter,
		} as const;
	}
}
