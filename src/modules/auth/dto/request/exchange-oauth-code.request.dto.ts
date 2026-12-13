import { ApiProperty } from '@nestjs/swagger';
import { IsNotEmpty, IsString } from 'class-validator';

export class ExchangeOAuthCodeRequest {
	@ApiProperty({
		description: 'Short-lived single-use OAuth authorization exchange code',
	})
	@IsString()
	@IsNotEmpty()
	code!: string;
}
