import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
	IsDateString,
	IsEnum,
	IsLatitude,
	IsLongitude,
	IsNotEmpty,
	IsOptional,
	IsString,
	MaxLength,
} from 'class-validator';
import { EventSeverity } from '../../../../../prisma/generated/enums';

export class CreateEventRequest {
	@ApiProperty({
		description: 'Event category ID',
		example: 'cat_accident_01',
	})
	@IsString()
	@IsNotEmpty()
	eventCategoryId!: string;

	@ApiProperty({
		description: 'Event title',
		maxLength: 150,
		example: 'Traffic Accident',
	})
	@IsString()
	@IsNotEmpty()
	@MaxLength(150)
	title!: string;

	@ApiProperty({
		description: 'Event description',
		example: 'Collision between two vehicles at the intersection.',
	})
	@IsString()
	@IsNotEmpty()
	description!: string;

	@ApiProperty({
		description: 'Physical address or approximate location',
		maxLength: 255,
		example: 'Rue Raseta, Antananarivo, Madagascar',
	})
	@IsString()
	@IsNotEmpty()
	@MaxLength(255)
	address!: string;

	@ApiProperty({
		description: 'GPS latitude',
		example: -18.8792,
	})
	@Type(() => Number)
	@IsLatitude()
	@IsNotEmpty()
	latitude!: number;

	@ApiProperty({
		description: 'GPS longitude',
		example: 47.5079,
	})
	@Type(() => Number)
	@IsLongitude()
	@IsNotEmpty()
	longitude!: number;

	@ApiPropertyOptional({
		description: 'Event severity level',
		enum: EventSeverity,
		default: EventSeverity.LOW,
	})
	@IsEnum(EventSeverity)
	@IsOptional()
	severity?: EventSeverity;

	@ApiPropertyOptional({
		description: 'Optional expiration timestamp in ISO-8601 format (defaults to category TTL)',
		example: '2026-12-13T22:00:00.000Z',
	})
	@IsDateString()
	@IsOptional()
	expiresAt?: string;
}
