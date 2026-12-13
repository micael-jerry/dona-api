import { ApiProperty } from '@nestjs/swagger';

export class LogoutResponse {
	@ApiProperty({
		description: 'Confirmation message',
		example: 'Logged out successfully',
	})
	message!: string;
}
