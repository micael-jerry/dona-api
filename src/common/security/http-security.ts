import { INestApplication } from '@nestjs/common';
import { CorsOptions } from '@nestjs/common/interfaces/external/cors-options.interface';
import { NextFunction, Request, Response } from 'express';
import { NodeEnv } from '../../config/app';

/**
 * Attaches baseline OWASP HTTP security headers and disables server fingerprinting (`x-powered-by`).
 */
export function applySecurityHeaders(app: INestApplication, env: NodeEnv): void {
	const expressInstance = app.getHttpAdapter().getInstance() as { disable?: (setting: string) => void };
	if (typeof expressInstance.disable === 'function') {
		expressInstance.disable('x-powered-by');
	}

	app.use((req: Request, res: Response, next: NextFunction) => {
		void req;
		res.setHeader('X-Content-Type-Options', 'nosniff');
		res.setHeader('X-Frame-Options', 'DENY');
		res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
		res.setHeader('X-XSS-Protection', '0');
		res.setHeader('Permissions-Policy', 'camera=(self), geolocation=(self), microphone=()');

		if (env === NodeEnv.PROD) {
			res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
		}

		next();
	});
}

/**
 * Builds an origin-whitelisted CORS policy from `UI_URL` and optional comma-separated `CORS_ORIGINS`.
 * Non-browser clients (mobile apps, server-to-server) without an `Origin` header are permitted.
 */
export function buildCorsOptions(env: NodeEnv, uiUrl: string, extraOriginsRaw?: string): CorsOptions {
	const allowedOrigins = new Set<string>([uiUrl.replace(/\/+$/, '')]);

	if (extraOriginsRaw) {
		for (const origin of extraOriginsRaw.split(',')) {
			const trimmed = origin.trim().replace(/\/+$/, '');
			if (trimmed) {
				allowedOrigins.add(trimmed);
			}
		}
	}

	return {
		origin: (origin, callback) => {
			if (!origin) {
				callback(null, true);
				return;
			}

			const normalizedOrigin = origin.replace(/\/+$/, '');
			if (allowedOrigins.has(normalizedOrigin)) {
				callback(null, true);
				return;
			}

			if (env !== NodeEnv.PROD && /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(normalizedOrigin)) {
				callback(null, true);
				return;
			}

			callback(new Error('Origin not allowed by CORS policy'), false);
		},
		credentials: true,
		methods: ['GET', 'POST', 'PATCH', 'PUT', 'DELETE', 'OPTIONS'],
		allowedHeaders: ['Content-Type', 'Authorization', 'Accept-Language', 'Idempotency-Key'],
	};
}
