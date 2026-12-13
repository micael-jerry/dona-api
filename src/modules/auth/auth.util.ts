import { Injectable, UnauthorizedException } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { User } from '../../../prisma/generated/client';
import { AuthRepository } from './auth.repository';
import { AuthTokenPurpose, SpecialPayload, SpecialTokenPurpose } from './payload/special.payload';
import { UserPayload } from './payload/user.payload';

type SpecialTokenSubject = Pick<User, 'id' | 'email' | 'role'>;

/**
 * Cryptographic token helper managing JWT access tokens, single-use JTI special tokens,
 * and SHA-256 hashed opaque refresh tokens.
 */
@Injectable()
export class AuthUtil {
	constructor(
		private readonly jwtService: JwtService,
		private readonly authRepository: AuthRepository,
	) {}

	/**
	 * Signs a Bearer access JWT scoped strictly to `AuthTokenPurpose.ACCESS` with a revocable JTI.
	 */
	genAuthToken(userPayload: UserPayload): Promise<string> {
		const { id, email, pseudo, name, role, isEmailVerified, isOAuthGoogleProvider } = userPayload;
		const payload: UserPayload = {
			id,
			email,
			pseudo,
			name,
			role,
			isEmailVerified,
			isOAuthGoogleProvider,
			jti: randomUUID(),
			purpose: AuthTokenPurpose.ACCESS,
		};

		return this.jwtService.signAsync(payload);
	}

	verifyToken<T extends object>(token: string): Promise<T> {
		return this.jwtService.verifyAsync<T>(token);
	}

	/**
	 * Verifies an API Bearer access token, rejecting special-purpose tokens or logged-out JTIs.
	 */
	async verifyAccessToken(token: string): Promise<UserPayload> {
		let payload: UserPayload;

		try {
			payload = await this.jwtService.verifyAsync<UserPayload>(token);
		} catch {
			throw new UnauthorizedException('Invalid or expired access token');
		}

		if (payload.purpose !== AuthTokenPurpose.ACCESS) {
			throw new UnauthorizedException('Invalid token purpose for API access');
		}

		if (payload.jti && (await this.authRepository.isJtiConsumed(payload.jti))) {
			throw new UnauthorizedException('Access token has been revoked');
		}

		return payload;
	}

	/**
	 * Records an access token's JTI in `UsedToken` so it cannot be reused after logout.
	 */
	async revokeAccessToken(payload: Pick<UserPayload, 'jti' | 'exp'>): Promise<void> {
		if (!payload.jti) {
			return;
		}

		if (await this.authRepository.isJtiConsumed(payload.jti)) {
			return;
		}

		const expiresAt = payload.exp ? new Date(payload.exp * 1000) : new Date(Date.now() + 24 * 60 * 60 * 1000);
		await this.safeConsumeJti(payload.jti, expiresAt);
	}

	/**
	 * Signs a single-use JWT bound to a dedicated `SpecialTokenPurpose` (`verify-email`, `reset-password`, `oauth-exchange`).
	 */
	genSpecialToken(
		{ id, email, role }: SpecialTokenSubject,
		purpose: SpecialTokenPurpose,
		expiresIn: '24h' | '60s' = '24h',
	): Promise<string> {
		const jti = randomUUID();
		const specialPayload: SpecialPayload = { jti, id, email, role, purpose };

		return this.jwtService.signAsync(specialPayload, { expiresIn });
	}

	/**
	 * Verifies a single-use special token and enforces `expectedPurpose` before consuming its JTI.
	 */
	async verifyAndConsumeSpecialToken<T extends SpecialPayload>(
		token: string,
		expectedPurpose: SpecialTokenPurpose,
	): Promise<T> {
		let payload: T;

		try {
			payload = await this.jwtService.verifyAsync<T>(token);
		} catch {
			throw new UnauthorizedException('Invalid or expired token');
		}

		if (payload.purpose !== expectedPurpose) {
			throw new UnauthorizedException('Invalid token purpose');
		}

		if (!payload.jti || (await this.authRepository.isJtiConsumed(payload.jti))) {
			throw new UnauthorizedException('Token has already been used');
		}

		const expiresAt = new Date((payload as T & { exp: number }).exp * 1000);
		await this.safeConsumeJti(payload.jti, expiresAt);

		return payload;
	}

	/**
	 * Generates a high-entropy opaque refresh token alongside its SHA-256 storage digest.
	 */
	generateOpaqueRefreshToken(): { rawToken: string; tokenHash: string } {
		const rawToken = randomBytes(48).toString('base64url');
		return {
			rawToken,
			tokenHash: this.hashRefreshToken(rawToken),
		};
	}

	/**
	 * Computes the deterministic SHA-256 hex digest of a raw opaque refresh token.
	 */
	hashRefreshToken(rawToken: string): string {
		return createHash('sha256').update(rawToken).digest('hex');
	}

	private async safeConsumeJti(jti: string, expiresAt: Date): Promise<void> {
		try {
			await this.authRepository.consumeJti(jti, expiresAt);
		} catch {
			throw new UnauthorizedException('Token has already been used');
		}
	}
}
