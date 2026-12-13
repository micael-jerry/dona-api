import { ApiProperty } from '@nestjs/swagger';
import { IsNotEmpty, IsString } from 'class-validator';

export class RefreshTokenRequest {
	@ApiProperty({
		description: 'Opaque refresh token issued during login or previous refresh',
		example: 'dGhpcyBpcyBhIHNhbXBsZSByZWZyZXNoIHRva2Vu',
	})
	@IsString()
	@IsNotEmpty()
	refreshToken!: string;
}
