import { Injectable } from '@nestjs/common';
import {
	Event,
	EventCategory,
	EventStatus,
	Prisma,
	UserConfirmEvent,
	UserResolveEvent,
} from '../../../prisma/generated/client';
import { EventUncheckedCreateInput, EventUpdateInput } from '../../../prisma/generated/models';
import { DbService } from '../../db/db.service';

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

	// Creates an event and its initial author confirmation in a single database transaction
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
