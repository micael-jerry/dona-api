import { ApiProperty } from '@nestjs/swagger';

export class EventCategoryResponseDto {
	@ApiProperty({ description: 'Unique category ID', example: 'cat_accident_01' })
	id!: string;

	@ApiProperty({ description: 'Category slug identifier', example: 'accident' })
	value!: string;

	@ApiProperty({ description: 'Default time-to-live in minutes for this category', example: 120 })
	defaultTtlMinutes!: number;
}
