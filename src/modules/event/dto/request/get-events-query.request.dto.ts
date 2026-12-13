import { ApiPropertyOptional } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import {
	IsBoolean,
	IsEnum,
	IsInt,
	IsLatitude,
	IsLongitude,
	IsNumber,
	IsOptional,
	IsString,
	Max,
	Min,
} from 'class-validator';
import { EventSeverity, EventStatus } from '../../../../../prisma/generated/enums';

export class GetEventsQueryDto {
	@ApiPropertyOptional({ description: 'Minimum latitude of map viewport bounding box', example: -18.95 })
	@Type(() => Number)
	@IsLatitude()
	@IsOptional()
	minLat?: number;

	@ApiPropertyOptional({ description: 'Maximum latitude of map viewport bounding box', example: -18.8 })
	@Type(() => Number)
	@IsLatitude()
	@IsOptional()
	maxLat?: number;

	@ApiPropertyOptional({ description: 'Minimum longitude of map viewport bounding box', example: 47.45 })
	@Type(() => Number)
	@IsLongitude()
	@IsOptional()
	minLng?: number;

	@ApiPropertyOptional({ description: 'Maximum longitude of map viewport bounding box', example: 47.6 })
	@Type(() => Number)
	@IsLongitude()
	@IsOptional()
	maxLng?: number;

	@ApiPropertyOptional({ description: 'Center GPS latitude for proximity search', example: -18.8792 })
	@Type(() => Number)
	@IsLatitude()
	@IsOptional()
	lat?: number;

	@ApiPropertyOptional({ description: 'Center GPS longitude for proximity search', example: 47.5079 })
	@Type(() => Number)
	@IsLongitude()
	@IsOptional()
	lng?: number;

	@ApiPropertyOptional({ description: 'Search radius in kilometers around (lat, lng)', example: 10, default: 10 })
	@Type(() => Number)
	@IsNumber()
	@Min(0.1)
	@Max(500)
	@IsOptional()
	radiusKm?: number;

	@ApiPropertyOptional({ description: 'Filter by category ID or category slug (e.g. accident)', example: 'accident' })
	@IsString()
	@IsOptional()
	category?: string;

	@ApiPropertyOptional({ description: 'Filter by event severity', enum: EventSeverity })
	@IsEnum(EventSeverity)
	@IsOptional()
	severity?: EventSeverity;

	@ApiPropertyOptional({ description: 'Filter by explicit event status', enum: EventStatus })
	@IsEnum(EventStatus)
	@IsOptional()
	status?: EventStatus;

	@ApiPropertyOptional({ description: 'Include expired events in results', default: false })
	@Transform(({ value }) => value === true || value === 'true')
	@IsBoolean()
	@IsOptional()
	includeExpired?: boolean;

	@ApiPropertyOptional({ description: 'Maximum number of events to return', default: 100, maximum: 500 })
	@Type(() => Number)
	@IsInt()
	@Min(1)
	@Max(500)
	@IsOptional()
	limit?: number;

	@ApiPropertyOptional({ description: 'Pagination offset', default: 0 })
	@Type(() => Number)
	@IsInt()
	@Min(0)
	@IsOptional()
	offset?: number;
}
