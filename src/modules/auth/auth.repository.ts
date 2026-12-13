import { Injectable } from '@nestjs/common';
import { RefreshToken, User } from '../../../prisma/generated/client';
import { UserCreateInput } from '../../../prisma/generated/models';
import { DbService } from '../../db/db.service';

/**
 * Persistence gateway for authentication credentials, single-use JTI blacklists, and refresh token sessions.
 */
@Injectable()
export class AuthRepository {
	constructor(private readonly dbService: DbService) {}

	async createUser(data: UserCreateInput): Promise<User> {
		return this.dbService.user.create({ data });
	}

	async findUserByEmail(email: string): Promise<User> {
		return this.dbService.user.findUniqueOrThrow({ where: { email } });
	}

	async findUserById(id: string): Promise<User> {
		return this.dbService.user.findUniqueOrThrow({ where: { id } });
	}

	async setEmailVerified(email: string): Promise<User> {
		return this.dbService.user.update({
			where: { email },
			data: {
				isEmailVerified: true,
			},
		});
	}

	async updatePassword(userId: string, hashedPassword: string): Promise<User> {
		return this.dbService.user.update({
			where: { id: userId },
			data: {
				password: hashedPassword,
			},
		});
	}

	/**
	 * Checks whether a single-use or logged-out JTI has already been consumed.
	 */
	async isJtiConsumed(jti: string): Promise<boolean> {
		const record = await this.dbService.usedToken.findUnique({ where: { jti } });
		return record !== null;
	}

	/**
	 * Persists a consumed JTI until its natural JWT expiration timestamp.
	 */
	async consumeJti(jti: string, expiresAt: Date): Promise<void> {
		await this.dbService.usedToken.create({ data: { jti, expiresAt } });
	}

	async createRefreshToken(userId: string, tokenHash: string, expiresAt: Date): Promise<RefreshToken> {
		return this.dbService.refreshToken.create({
			data: {
				userId,
				tokenHash,
				expiresAt,
			},
		});
	}

	async findRefreshTokenByHash(tokenHash: string): Promise<RefreshToken | null> {
		return this.dbService.refreshToken.findUnique({
			where: { tokenHash },
		});
	}

	async revokeRefreshTokenByHash(tokenHash: string): Promise<void> {
		await this.dbService.refreshToken.updateMany({
			where: {
				tokenHash,
				revokedAt: null,
			},
			data: {
				revokedAt: new Date(),
			},
		});
	}

	async revokeAllUserRefreshTokens(userId: string): Promise<void> {
		await this.dbService.refreshToken.updateMany({
			where: {
				userId,
				revokedAt: null,
			},
			data: {
				revokedAt: new Date(),
			},
		});
	}

	/**
	 * Atomically revokes the consumed refresh token and inserts its rotated replacement.
	 */
	async rotateRefreshToken(
		oldTokenId: string,
		userId: string,
		newTokenHash: string,
		expiresAt: Date,
	): Promise<RefreshToken | null> {
		return this.dbService.$transaction(async (tx) => {
			const consumed = await tx.refreshToken.updateMany({
				where: {
					id: oldTokenId,
					revokedAt: null,
					expiresAt: { gt: new Date() },
				},
				data: { revokedAt: new Date() },
			});

			if (consumed.count !== 1) {
				return null;
			}

			return tx.refreshToken.create({
				data: {
					userId,
					tokenHash: newTokenHash,
					expiresAt,
				},
			});
		});
	}

	/**
	 * Purges expired `UsedToken` and `RefreshToken` rows to keep token tables bounded.
	 */
	async purgeExpiredTokens(now = new Date()): Promise<void> {
		await Promise.all([
			this.dbService.usedToken.deleteMany({
				where: { expiresAt: { lte: now } },
			}),
			this.dbService.refreshToken.deleteMany({
				where: { expiresAt: { lte: now } },
			}),
		]);
	}
}
