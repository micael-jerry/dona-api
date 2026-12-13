import { ExecutionContext, ForbiddenException, UnauthorizedException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { UserRole } from '../../../../prisma/generated/client';
import { AuthUtil } from '../auth.util';
import { Roles } from '../decorators/roles.decorator';
import { AuthTokenPurpose } from '../payload/special.payload';
import { AuthType } from '../types/auth.type';
import { AppAuthGuard } from './app-auth.guard';
import { RolesGuard } from './role.guard';

function createMockExecutionContext(options: { authHeader?: string; user?: Record<string, unknown> }): {
	context: ExecutionContext;
	req: Record<string, unknown>;
} {
	const req: Record<string, unknown> = {
		headers: options.authHeader ? { authorization: options.authHeader } : {},
		user: options.user,
	};

	const handler = () => undefined;
	class DummyController {}

	const context = {
		getHandler: () => handler,
		getClass: () => DummyController,
		switchToHttp: () => ({
			getRequest: () => req,
		}),
	} as unknown as ExecutionContext;

	return { context, req };
}

describe('AppAuthGuard & RolesGuard', () => {
	describe('AppAuthGuard', () => {
		let reflector: Reflector;
		let authUtil: Pick<AuthUtil, 'verifyAccessToken'>;
		let guard: AppAuthGuard;

		beforeEach(() => {
			reflector = new Reflector();
			authUtil = {
				verifyAccessToken: jest.fn(),
			};
			guard = new AppAuthGuard(reflector, authUtil as AuthUtil);
		});

		it('denies access by default (403) when no @Auth() metadata is set', async () => {
			jest.spyOn(reflector, 'getAllAndOverride').mockReturnValue(undefined);
			const { context } = createMockExecutionContext({});

			await expect(guard.canActivate(context)).rejects.toThrow(ForbiddenException);
		});

		it('allows unauthenticated access on PUBLIC routes without setting req.user', async () => {
			jest.spyOn(reflector, 'getAllAndOverride').mockReturnValue(AuthType.PUBLIC);
			const { context, req } = createMockExecutionContext({});

			await expect(guard.canActivate(context)).resolves.toBe(true);
			expect(req.user).toBeUndefined();
		});

		it('hydrates req.user on PUBLIC routes when a valid Bearer access token is provided', async () => {
			jest.spyOn(reflector, 'getAllAndOverride').mockReturnValue(AuthType.PUBLIC);
			const mockUser = { id: 'u1', email: 'a@b.com', role: UserRole.USER, purpose: AuthTokenPurpose.ACCESS };
			(authUtil.verifyAccessToken as jest.Mock).mockResolvedValue(mockUser);

			const { context, req } = createMockExecutionContext({ authHeader: 'Bearer valid-jwt' });

			await expect(guard.canActivate(context)).resolves.toBe(true);
			expect(req.user).toEqual(mockUser);
		});

		it('rejects AUTHENTICATED routes when special or invalid token fails verifyAccessToken', async () => {
			jest.spyOn(reflector, 'getAllAndOverride').mockReturnValue(AuthType.AUTHENTICATED);
			(authUtil.verifyAccessToken as jest.Mock).mockRejectedValue(new UnauthorizedException('Invalid purpose'));

			const { context } = createMockExecutionContext({ authHeader: 'Bearer special-token' });

			await expect(guard.canActivate(context)).rejects.toThrow(UnauthorizedException);
		});
	});

	describe('RolesGuard (global APP_GUARD compatibility)', () => {
		let reflector: Reflector;
		let rolesGuard: RolesGuard;

		beforeEach(() => {
			reflector = new Reflector();
			rolesGuard = new RolesGuard(reflector);
		});

		it('allows routes that have no @Roles metadata (e.g. PUBLIC or standard AUTHENTICATED routes)', () => {
			const spy = jest.spyOn(reflector, 'getAllAndOverride').mockReturnValue(undefined);
			const { context } = createMockExecutionContext({});

			expect(rolesGuard.canActivate(context)).toBe(true);
			expect(spy).toHaveBeenCalledWith(Roles, expect.any(Array));
		});

		it('enforces class-level or method-level @Roles and forbids non-matching role', () => {
			jest.spyOn(reflector, 'getAllAndOverride').mockReturnValue([UserRole.ADMIN]);
			const { context } = createMockExecutionContext({
				user: { id: 'u1', role: UserRole.USER },
			});

			expect(() => rolesGuard.canActivate(context)).toThrow(ForbiddenException);
		});

		it('allows access when authenticated user possesses required role', () => {
			jest.spyOn(reflector, 'getAllAndOverride').mockReturnValue([UserRole.ADMIN]);
			const { context } = createMockExecutionContext({
				user: { id: 'admin1', role: UserRole.ADMIN },
			});

			expect(rolesGuard.canActivate(context)).toBe(true);
		});
	});
});
