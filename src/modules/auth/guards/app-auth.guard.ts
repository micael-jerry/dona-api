import { CanActivate, ExecutionContext, ForbiddenException, Injectable, UnauthorizedException } from '@nestjs/common';
import { HttpArgumentsHost } from '@nestjs/common/interfaces';
import { Reflector } from '@nestjs/core';
import { Request } from 'express';
import { AuthUtil } from '../auth.util';
import { AUTH_TYPE_METADATA_KEY } from '../constants/auth-type-metadata-key.constant';
import { UserPayload } from '../payload/user.payload';
import { AuthType } from '../types/auth.type';

/**
 * Global authentication guard (`APP_GUARD`) enforcing a deny-by-default policy.
 * Requires an explicit `@Auth()` policy on every endpoint and optionally hydrates `req.user` on `PUBLIC` routes.
 */
@Injectable()
export class AppAuthGuard implements CanActivate {
	constructor(
		private readonly reflector: Reflector,
		private readonly authUtil: AuthUtil,
	) {}

	async canActivate(context: ExecutionContext): Promise<boolean> {
		const authType: AuthType | undefined = this.extractAuthType(context);

		if (!authType) {
			throw new ForbiddenException('Access Denied');
		}

		const httpArgumentsHost: HttpArgumentsHost = context.switchToHttp();
		const req: Request = httpArgumentsHost.getRequest<Request>();
		const authHeader: string | undefined = req.headers.authorization;

		if (authType === AuthType.ANONYMOUS) {
			if (authHeader) {
				throw new UnauthorizedException('Access Denied, Anonymous access is not allowed with authorization header');
			}
			return true;
		}

		if (!authHeader) {
			if (authType === AuthType.PUBLIC) {
				return true;
			}
			throw new UnauthorizedException('Access Denied, Authorization header is required');
		}

		const [type, token]: string[] = authHeader.split(' ');

		if (type.toLowerCase() !== 'bearer' || !token) {
			if (authType === AuthType.PUBLIC) {
				return true;
			}
			throw new UnauthorizedException('Access Denied, Invalid token format');
		}

		try {
			const user: UserPayload = await this.authUtil.verifyAccessToken(token);
			req.user = user;
			return true;
		} catch {
			if (authType === AuthType.PUBLIC) {
				return true;
			}
			throw new UnauthorizedException('Access Denied, Invalid token');
		}
	}

	private extractAuthType(context: ExecutionContext): AuthType | undefined {
		return this.reflector.getAllAndOverride<AuthType>(AUTH_TYPE_METADATA_KEY, [
			context.getHandler(),
			context.getClass(),
		]);
	}
}
