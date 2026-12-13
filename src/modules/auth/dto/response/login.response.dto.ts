import { ApiProperty } from '@nestjs/swagger';
import { UserResponse } from '../../../user/dto/user-response.dto';

export class LoginResponse {
	@ApiProperty({ description: 'JWT Bearer access token for API authentication' })
	token!: string;

	@ApiProperty({ description: 'Rotatable opaque refresh token for renewing the session' })
	refreshToken!: string;

	@ApiProperty({ type: UserResponse, description: 'User profile' })
	user!: UserResponse;
}
