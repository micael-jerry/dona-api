import { EventStatus } from '../../../prisma/generated/enums';
import { DonaEventResponseDto } from './dto/response';
import { EventWithDetails } from './event.repository';

const ANONYMIZED_AVATAR_URL = 'https://api.dicebear.com/10.x/avataaars-neutral/png?seed=deleted';

/**
 * Transforms detailed Prisma event records into personalized `DonaEventResponseDto` payloads,
 * computing net veracity score, effective expiration status, and anonymized author fallbacks.
 */
export class EventMapper {
	static toDto(event: EventWithDetails, currentUserId: string | null = null): DonaEventResponseDto {
		const confirmationsCount = event._count.confirmations;
		const resolutionsCount = event._count.resolutions;
		const isOwner = Boolean(currentUserId && event.userId && event.userId === currentUserId);
		const hasUserConfirmed = Boolean(currentUserId && event.confirmations && event.confirmations.length > 0);
		const hasUserResolved = Boolean(currentUserId && event.resolutions && event.resolutions.length > 0);

		const netSignals = Math.max(0, confirmationsCount - resolutionsCount);
		const veracityScore = netSignals >= 3 ? 100 : Math.round((netSignals / 3) * 100);
		const isOfficialValidated = netSignals >= 3;

		const isPastExpiry = Boolean(event.expiresAt && event.expiresAt <= new Date());
		const effectiveStatus = isPastExpiry ? EventStatus.EXPIRED : event.status;

		const reportedBy = event.user
			? {
					isOwner,
					name: event.user.name ?? 'Unknown User',
					avatarUrl:
						event.user.avatar ??
						`https://api.dicebear.com/10.x/avataaars-neutral/png?seed=${encodeURIComponent(event.user.pseudo)}`,
					reputationScore:
						(event.user._count?.userConfirmEvents ?? 0) +
						(event.user._count?.userResolveEvents ?? 0) +
						(event.user._count?.events ?? 0),
				}
			: {
					isOwner: false,
					name: 'Deleted User',
					avatarUrl: ANONYMIZED_AVATAR_URL,
					reputationScore: 0,
				};

		return {
			id: event.id,
			title: event.title,
			description: event.description,
			location: {
				lat: event.latitude,
				lng: event.longitude,
			},
			addressName: event.address,
			category: event.eventCategory?.value ? event.eventCategory.value.toLowerCase() : null,
			severity: event.severity,
			status: effectiveStatus ? effectiveStatus.toLowerCase() : null,
			veracityScore,
			confirmationsCount,
			resolutionsCount,
			isOfficialValidated,
			hasUserConfirmed,
			hasUserResolved,
			createdAt: event.createdAt,
			expiresAt: event.expiresAt ?? null,
			reportedBy,
			imageUrl: event.imageUrl,
		};
	}
}
