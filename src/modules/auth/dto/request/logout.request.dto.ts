import { ApiPropertyOptional } from '@nestjs/swagger';
import { IsOptional, IsString } from 'class-validator';

export class LogoutRequest {
	@ApiPropertyOptional({
		description: 'Optional opaque refresh token to revoke alongside the current access token',
	})
	@IsString()
	@IsOptional()
	refreshToken?: string;
}
