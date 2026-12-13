import { EventSeverity, EventStatus } from '../../../prisma/generated/enums';
import { EventMapper } from './event.mapper';
import { EventWithDetails } from './event.repository';

describe('EventMapper', () => {
	const baseEvent = {
		id: 'evt_1',
		userId: 'user_1',
		eventCategoryId: 'cat_accident_01',
		severity: EventSeverity.HIGH,
		status: EventStatus.ACTIVE,
		latitude: -18.8792,
		longitude: 47.5079,
		title: 'Accident on Avenue',
		description: 'Blocked right lane',
		address: 'Analakely',
		imageUrl: 'https://proj.supabase.co/storage/v1/object/public/dona/events/photo.jpg',
		expiresAt: new Date(Date.now() + 60 * 60 * 1000),
		createdAt: new Date(),
		updatedAt: new Date(),
		user: {
			id: 'user_1',
			name: 'Alice Martin',
			pseudo: 'alice42',
			avatar: null,
			_count: {
				userConfirmEvents: 2,
				userResolveEvents: 1,
				events: 3,
			},
		},
		eventCategory: {
			id: 'cat_accident_01',
			value: 'accident',
			createdAt: new Date(),
			updatedAt: new Date(),
		},
		_count: {
			confirmations: 3,
			resolutions: 1,
		},
		confirmations: [{ id: 'conf_1' }],
		resolutions: [],
	} as unknown as EventWithDetails;

	it('penalizes veracityScore when resolution votes exist and maps hasUserResolved', () => {
		const dto = EventMapper.toDto(baseEvent, 'user_1');

		// 3 confirmations - 1 resolution = 2 net signals => round(2/3 * 100) = 67
		expect(dto.veracityScore).toBe(67);
		expect(dto.hasUserConfirmed).toBe(true);
		expect(dto.hasUserResolved).toBe(false);
		expect(dto.expiresAt).toEqual(baseEvent.expiresAt);
	});

	it('anonymizes reportedBy gracefully when the original author deleted their account (user === null)', () => {
		const anonymizedEvent = {
			...baseEvent,
			userId: null,
			user: null,
			confirmations: [],
			resolutions: [{ id: 'res_1' }],
		} as unknown as EventWithDetails;

		const dto = EventMapper.toDto(anonymizedEvent, 'user_2');

		expect(dto.reportedBy.isOwner).toBe(false);
		expect(dto.reportedBy.name).toBe('Deleted User');
		expect(dto.reportedBy.reputationScore).toBe(0);
		expect(dto.hasUserResolved).toBe(true);
	});
});
