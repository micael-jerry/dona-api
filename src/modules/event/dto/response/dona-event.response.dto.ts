import { ApiProperty } from '@nestjs/swagger';
import { EventLocationResponseDto } from './event-location.response.dto';
import { EventReportedByResponseDto } from './event-reported-by.response.dto';

export class DonaEventResponseDto {
	@ApiProperty({ description: 'Unique identifier of the event', example: 'clx9876543210fedcba' })
	id!: string;

	@ApiProperty({ description: 'Event title', example: 'Traffic Accident' })
	title!: string;

	@ApiProperty({
		description: 'Event description',
		example: 'Collision between two vehicles at the intersection.',
	})
	description!: string;

	@ApiProperty({ description: 'GPS coordinates', type: () => EventLocationResponseDto })
	location!: EventLocationResponseDto;

	@ApiProperty({ description: 'Physical address or landmark name', example: 'Rue Raseta, Antananarivo' })
	addressName!: string;

	@ApiProperty({ description: 'Incident category value', example: 'accident', nullable: true })
	category!: string | null;

	@ApiProperty({ description: 'Severity level (LOW, MEDIUM, HIGH, CRITICAL)', example: 'LOW' })
	severity!: string;

	@ApiProperty({ description: 'Current status (active, resolving, expired)', example: 'active', nullable: true })
	status!: string | null;

	@ApiProperty({ description: 'Dynamic veracity score (0 to 100)', example: 66 })
	veracityScore!: number;

	@ApiProperty({ description: 'Number of community confirmations', example: 2 })
	confirmationsCount!: number;

	@ApiProperty({ description: 'Number of resolution reports', example: 0 })
	resolutionsCount!: number;

	@ApiProperty({ description: 'Whether the event has reached validation threshold', example: false })
	isOfficialValidated!: boolean;

	@ApiProperty({
		description: 'Whether the current authenticated user has confirmed this event',
		example: true,
	})
	hasUserConfirmed!: boolean;

	@ApiProperty({
		description: 'Whether the current authenticated user has reported this event as resolved',
		example: false,
	})
	hasUserResolved!: boolean;

	@ApiProperty({ description: 'Creation timestamp', example: '2026-12-13T08:00:00.000Z' })
	createdAt!: Date;

	@ApiProperty({
		description: 'Scheduled expiration timestamp (TTL)',
		example: '2026-12-13T10:00:00.000Z',
		nullable: true,
	})
	expiresAt!: Date | null;

	@ApiProperty({ description: 'Author details and reputation', type: () => EventReportedByResponseDto })
	reportedBy!: EventReportedByResponseDto;

	@ApiProperty({
		description: 'Public S3 bucket URL of attached photo evidence',
		example: 'https://project.supabase.co/storage/v1/object/public/dona/events/photo.jpg',
		nullable: true,
	})
	imageUrl!: string | null;
}
