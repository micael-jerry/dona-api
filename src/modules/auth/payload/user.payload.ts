import { OmitType } from '@nestjs/swagger';
import { UserResponse } from '../../user/dto/user-response.dto';
import { AuthTokenPurpose } from './special.payload';

export class UserPayload extends OmitType(UserResponse, ['avatar', 'createdAt', 'updatedAt']) {
	jti?: string;
	purpose?: AuthTokenPurpose;
	exp?: number;
}
