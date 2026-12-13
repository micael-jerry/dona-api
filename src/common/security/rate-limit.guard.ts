import { CanActivate, ExecutionContext, HttpException, HttpStatus, Injectable, OnModuleDestroy } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Reflector } from '@nestjs/core';
import { Request, Response } from 'express';
import { NodeEnv } from '../../config/app';
import { RATE_LIMIT_METADATA_KEY, RateLimitOptions } from './rate-limit.decorator';

interface RateBucket {
	count: number;
	resetAt: number;
}

const DEFAULT_RATE_LIMIT: RateLimitOptions = {
	limit: 120,
	windowMs: 60_000,
};

/**
 * Global fixed-window rate limiter keyed by client IP and route pattern.
 * Emits standard `X-RateLimit-*` and `Retry-After` headers; bypassed automatically in `TEST` mode.
 */
@Injectable()
export class RateLimitGuard implements CanActivate, OnModuleDestroy {
	private readonly buckets = new Map<string, RateBucket>();
	private readonly cleanupTimer: NodeJS.Timeout;

	constructor(
		private readonly reflector: Reflector,
		private readonly configService: ConfigService,
	) {
		this.cleanupTimer = setInterval(() => this.evictExpiredBuckets(), 60_000);
		this.cleanupTimer.unref();
	}

	onModuleDestroy(): void {
		clearInterval(this.cleanupTimer);
	}

	canActivate(context: ExecutionContext): boolean {
		const env = this.configService.get<NodeEnv>('app.env');
		if (env === NodeEnv.TEST) {
			return true;
		}

		const options =
			this.reflector.getAllAndOverride<RateLimitOptions>(RATE_LIMIT_METADATA_KEY, [
				context.getHandler(),
				context.getClass(),
			]) ?? DEFAULT_RATE_LIMIT;

		const http = context.switchToHttp();
		const req = http.getRequest<Request>();
		const res = http.getResponse<Response>();

		const clientIp = this.extractClientIp(req);
		const matchedRoute = req.route as { path?: string } | undefined;
		const routeKey = `${req.method}:${matchedRoute?.path ?? req.path}`;
		const bucketKey = `${clientIp}:${routeKey}`;
		const now = Date.now();

		const current = this.buckets.get(bucketKey);
		const bucket: RateBucket =
			!current || current.resetAt <= now ? { count: 0, resetAt: now + options.windowMs } : current;

		bucket.count += 1;
		this.buckets.set(bucketKey, bucket);

		const remaining = Math.max(0, options.limit - bucket.count);
		res.setHeader('X-RateLimit-Limit', options.limit);
		res.setHeader('X-RateLimit-Remaining', remaining);

		if (bucket.count > options.limit) {
			const retryAfterSeconds = Math.max(1, Math.ceil((bucket.resetAt - now) / 1000));
			res.setHeader('Retry-After', retryAfterSeconds);
			throw new HttpException('Too many requests, please try again later.', HttpStatus.TOO_MANY_REQUESTS);
		}

		return true;
	}

	private extractClientIp(req: Request): string {
		const forwarded = req.headers['x-forwarded-for'];
		if (typeof forwarded === 'string' && forwarded.length > 0) {
			return forwarded.split(',')[0].trim();
		}
		return req.ip || 'unknown';
	}

	private evictExpiredBuckets(): void {
		const now = Date.now();
		for (const [key, bucket] of this.buckets.entries()) {
			if (bucket.resetAt <= now) {
				this.buckets.delete(key);
			}
		}
	}
}
