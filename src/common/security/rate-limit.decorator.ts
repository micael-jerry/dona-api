import { SetMetadata } from '@nestjs/common';

export const RATE_LIMIT_METADATA_KEY = 'rate_limit_options';

export interface RateLimitOptions {
	limit: number;
	windowMs: number;
}

/**
 * Overrides the default global rate limit (`120 req/min`) for a specific controller or route handler.
 */
export const RateLimit = (options: RateLimitOptions) => SetMetadata(RATE_LIMIT_METADATA_KEY, options);
