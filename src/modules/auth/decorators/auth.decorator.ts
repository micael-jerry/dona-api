import { applyDecorators, SetMetadata } from '@nestjs/common';
import { UserRole } from '../../../../prisma/generated/client';
import { AUTH_TYPE_METADATA_KEY } from '../constants/auth-type-metadata-key.constant';
import { AuthType } from '../types/auth.type';
import { Roles } from './roles.decorator';

/**
 * Attaches route or controller access policy metadata (`PUBLIC`, `ANONYMOUS`, `AUTHENTICATED`, `ROLE_BASED`)
 * evaluated globally by `AppAuthGuard` and `RolesGuard`.
 */
export const Auth = (type: AuthType, userRole: UserRole[] = []) => {
	const decorators: Array<ClassDecorator | MethodDecorator | PropertyDecorator> = [
		SetMetadata(AUTH_TYPE_METADATA_KEY, type),
	];

	if (type === AuthType.ROLE_BASED) {
		decorators.push(Roles(userRole));
	}

	return applyDecorators(...decorators);
};
