import { CanActivate, ExecutionContext, ForbiddenException, Injectable } from '@nestjs/common';
import { HttpArgumentsHost } from '@nestjs/common/interfaces';
import { Reflector } from '@nestjs/core';
import { Request } from 'express';
import { UserRole } from '../../../../prisma/generated/browser';
import { Roles } from '../decorators/roles.decorator';
import { UserPayload } from '../payload/user.payload';

/**
 * Global RBAC guard (`APP_GUARD`) running after `AppAuthGuard` to enforce `@Roles()` metadata
 * declared at either the method or controller level.
 */
@Injectable()
export class RolesGuard implements CanActivate {
	constructor(private readonly reflector: Reflector) {}

	canActivate(context: ExecutionContext): boolean {
		const requiredRoles = this.getRequiredRoles(context);
		if (!requiredRoles || requiredRoles.length === 0) {
			return true;
		}

		const httpArgumentsHost: HttpArgumentsHost = context.switchToHttp();
		const req: Request = httpArgumentsHost.getRequest<Request>();

		if (!req.user || !this.hasPermission(req.user, requiredRoles)) {
			throw new ForbiddenException('You do not have the required permissions to access this resource.');
		}

		return true;
	}

	private getRequiredRoles(context: ExecutionContext): UserRole[] | undefined {
		return this.reflector.getAllAndOverride<UserRole[]>(Roles, [context.getHandler(), context.getClass()]);
	}

	private hasPermission(payload: UserPayload, requiredRoles: UserRole[]): boolean {
		return requiredRoles.includes(payload.role);
	}
}
