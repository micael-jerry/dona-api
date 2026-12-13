import { ExecutionContext, HttpException, HttpStatus } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Reflector } from '@nestjs/core';
import { NodeEnv } from '../../config/app';
import { RateLimitGuard } from './rate-limit.guard';

function createHttpContext(ip: string, path: string, requestHeaders: Record<string, string> = {}) {
	const headers: Record<string, string> = {};
	const req = {
		ip,
		path,
		method: 'POST',
		headers: requestHeaders,
	};
	const res = {
		setHeader: (name: string, value: string | number) => {
			headers[name] = String(value);
		},
	};
	const handler = () => undefined;
	class TestController {}

	const context = {
		getHandler: () => handler,
		getClass: () => TestController,
		switchToHttp: () => ({
			getRequest: () => req,
			getResponse: () => res,
		}),
	} as unknown as ExecutionContext;

	return { context, headers };
}

describe('RateLimitGuard', () => {
	it('uses req.ip instead of trusting a raw X-Forwarded-For header', () => {
		const reflector = new Reflector();
		jest.spyOn(reflector, 'getAllAndOverride').mockReturnValue({ limit: 1, windowMs: 60_000 });

		const configService = {
			get: jest.fn().mockReturnValue(NodeEnv.PROD),
		} as unknown as ConfigService;

		const guard = new RateLimitGuard(reflector, configService);
		const first = createHttpContext('203.0.113.10', '/auth/login', {
			'x-forwarded-for': '198.51.100.1',
		});
		const spoofed = createHttpContext('203.0.113.10', '/auth/login', {
			'x-forwarded-for': '198.51.100.2',
		});

		expect(guard.canActivate(first.context)).toBe(true);
		expect(() => guard.canActivate(spoofed.context)).toThrow(HttpException);
	});

	it('allows requests within the configured limit and blocks excess requests with HTTP 429', () => {
		const reflector = new Reflector();
		jest.spyOn(reflector, 'getAllAndOverride').mockReturnValue({ limit: 2, windowMs: 60_000 });

		const configService = {
			get: jest.fn().mockReturnValue(NodeEnv.PROD),
		} as unknown as ConfigService;

		const guard = new RateLimitGuard(reflector, configService);

		const req1 = createHttpContext('203.0.113.10', '/auth/login');
		expect(guard.canActivate(req1.context)).toBe(true);
		expect(req1.headers['X-RateLimit-Remaining']).toBe('1');

		const req2 = createHttpContext('203.0.113.10', '/auth/login');
		expect(guard.canActivate(req2.context)).toBe(true);
		expect(req2.headers['X-RateLimit-Remaining']).toBe('0');

		const req3 = createHttpContext('203.0.113.10', '/auth/login');
		try {
			guard.canActivate(req3.context);
			fail('Expected RateLimitGuard to throw 429 Too Many Requests');
		} catch (error) {
			expect(error).toBeInstanceOf(HttpException);
			expect((error as HttpException).getStatus()).toBe(HttpStatus.TOO_MANY_REQUESTS);
			expect(req3.headers['Retry-After']).toBeDefined();
		}
	});
});
