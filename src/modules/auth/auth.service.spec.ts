import { Logger, UnauthorizedException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import { RefreshToken, User, UserRole } from '../../../prisma/generated/client';
import { HashingService } from '../../common/hashing/hashing.service';
import { NodeEnv } from '../../config/app';
import { MailerService } from '../mailer/mailer.service';
import { UserMapper } from '../user/user.mapper';
import { AuthRepository } from './auth.repository';
import { AuthService } from './auth.service';
import { AuthUtil } from './auth.util';
import { SpecialTokenPurpose } from './payload/special.payload';

describe('AuthService (sessions, purpose enforcement & OAuth code exchange)', () => {
	let jwtService: JwtService;
	let authUtil: AuthUtil;
	let authService: AuthService;
	let configService: jest.Mocked<ConfigService>;
	let consumedJtis: Set<string>;
	let refreshStore: Map<string, RefreshToken>;
	let mockUser: User;
	let authRepository: jest.Mocked<
		Pick<
			AuthRepository,
			| 'createUser'
			| 'findUserByEmail'
			| 'findUserById'
			| 'setEmailVerified'
			| 'updatePassword'
			| 'isJtiConsumed'
			| 'consumeJti'
			| 'createRefreshToken'
			| 'findRefreshTokenByHash'
			| 'revokeRefreshTokenByHash'
			| 'revokeAllUserRefreshTokens'
			| 'rotateRefreshToken'
			| 'purgeExpiredTokens'
		>
	>;

	beforeEach(() => {
		jwtService = new JwtService({ secret: 'test-jwt-secret', signOptions: { expiresIn: '15m' } });
		consumedJtis = new Set<string>();
		refreshStore = new Map<string, RefreshToken>();

		mockUser = {
			id: 'user_alice',
			email: 'alice@dona.app',
			pseudo: 'alice42',
			name: 'Alice Martin',
			password: 'hashed_password',
			role: UserRole.USER,
			avatar: null,
			isEmailVerified: false,
			isOAuthGoogleProvider: false,
			createdAt: new Date(),
			updatedAt: new Date(),
		};

		authRepository = {
			createUser: jest.fn(),
			findUserByEmail: jest.fn().mockResolvedValue(mockUser),
			findUserById: jest.fn().mockResolvedValue(mockUser),
			setEmailVerified: jest.fn().mockImplementation(() => {
				mockUser.isEmailVerified = true;
				return Promise.resolve(mockUser);
			}),
			updatePassword: jest.fn().mockImplementation((userId: string, pw: string) => {
				void userId;
				mockUser.password = pw;
				return Promise.resolve(mockUser);
			}),
			isJtiConsumed: jest.fn((jti: string) => Promise.resolve(consumedJtis.has(jti))),
			consumeJti: jest.fn((jti: string) => {
				consumedJtis.add(jti);
				return Promise.resolve();
			}),
			createRefreshToken: jest.fn((userId: string, tokenHash: string, expiresAt: Date) => {
				const record: RefreshToken = {
					id: `rt_${refreshStore.size + 1}`,
					userId,
					tokenHash,
					revokedAt: null,
					expiresAt,
					createdAt: new Date(),
				};
				refreshStore.set(tokenHash, record);
				return Promise.resolve(record);
			}),
			findRefreshTokenByHash: jest.fn((tokenHash: string) => {
				return Promise.resolve(refreshStore.get(tokenHash) ?? null);
			}),
			revokeRefreshTokenByHash: jest.fn((tokenHash: string) => {
				const existing = refreshStore.get(tokenHash);
				if (existing && !existing.revokedAt) {
					existing.revokedAt = new Date();
				}
				return Promise.resolve();
			}),
			revokeAllUserRefreshTokens: jest.fn((userId: string) => {
				for (const record of refreshStore.values()) {
					if (record.userId === userId && !record.revokedAt) {
						record.revokedAt = new Date();
					}
				}
				return Promise.resolve();
			}),
			rotateRefreshToken: jest.fn((oldId: string, userId: string, newHash: string, expiresAt: Date) => {
				for (const record of refreshStore.values()) {
					if (record.id === oldId) {
						if (record.revokedAt === null && record.expiresAt > new Date()) {
							record.revokedAt = new Date();
							const created: RefreshToken = {
								id: `rt_${refreshStore.size + 1}`,
								userId,
								tokenHash: newHash,
								revokedAt: null,
								expiresAt,
								createdAt: new Date(),
							};
							refreshStore.set(newHash, created);
							return Promise.resolve(created);
						}
						return Promise.resolve(null);
					}
				}
				return Promise.resolve(null);
			}),
			purgeExpiredTokens: jest.fn().mockResolvedValue(undefined),
		};

		authUtil = new AuthUtil(jwtService, authRepository as unknown as AuthRepository);

		const hashingService = {
			hash: jest.fn((pw: string) => Promise.resolve(`hashed_${pw}`)),
			compare: jest.fn().mockResolvedValue(true),
		} as unknown as HashingService;

		const mailerService = {
			sendWelcomeEmail: jest.fn(),
			sendVerificationEmail: jest.fn(),
			sendResetPasswordEmail: jest.fn(),
		} as unknown as MailerService;

		configService = {
			get: jest.fn((key: string) => (key === 'app.env' ? NodeEnv.TEST : undefined)),
		} as unknown as jest.Mocked<ConfigService>;

		authService = new AuthService(
			authRepository as unknown as AuthRepository,
			hashingService,
			authUtil,
			mailerService,
			configService,
		);
	});

	it('prevents an email verification token from resetting a user password', async () => {
		const verifyToken = await authUtil.genSpecialToken(mockUser, SpecialTokenPurpose.VERIFY_EMAIL);

		await expect(
			authService.resetPassword({
				resetPasswordToken: verifyToken,
				newPassword: 'HackedPassword@123!',
			}),
		).rejects.toThrow(UnauthorizedException);

		expect(authRepository.updatePassword.mock.calls).toHaveLength(0);
	});

	it('issues both access token and refreshToken on login and rotates refreshToken on refreshSession', async () => {
		const loginResult = await authService.login(UserMapper.toPayload(mockUser));

		expect(loginResult.token).toBeDefined();
		expect(loginResult.refreshToken).toBeDefined();

		const refreshed = await authService.refreshSession(loginResult.refreshToken);
		expect(refreshed.token).toBeDefined();
		expect(refreshed.refreshToken).toBeDefined();
		expect(refreshed.refreshToken).not.toBe(loginResult.refreshToken);
	});

	it('detects refresh token reuse and revokes all user sessions immediately', async () => {
		const loginResult = await authService.login(UserMapper.toPayload(mockUser));
		const rotated = await authService.refreshSession(loginResult.refreshToken);

		// Replaying the already-rotated refresh token must trigger reuse detection
		await expect(authService.refreshSession(loginResult.refreshToken)).rejects.toThrow(UnauthorizedException);

		// And the newly rotated token must also now be revoked because all sessions were invalidated
		await expect(authService.refreshSession(rotated.refreshToken)).rejects.toThrow(UnauthorizedException);
	});

	it('allows only one synchronized request to redeem a refresh token', async () => {
		const loginResult = await authService.login(UserMapper.toPayload(mockUser));

		const outcomes = await Promise.allSettled([
			authService.refreshSession(loginResult.refreshToken),
			authService.refreshSession(loginResult.refreshToken),
		]);

		const fulfilled = outcomes.filter((outcome) => outcome.status === 'fulfilled');
		const rejected = outcomes.filter((outcome) => outcome.status === 'rejected');

		expect(fulfilled).toHaveLength(1);
		expect(rejected).toHaveLength(1);
		expect(rejected[0].status === 'rejected' && rejected[0].reason).toBeInstanceOf(UnauthorizedException);
	});

	it('logs token-purge failures and keeps subsequent cleanup attempts enabled', async () => {
		jest.useFakeTimers();
		const loggerError = jest.spyOn(Logger.prototype, 'error').mockImplementation();
		try {
			configService.get.mockImplementation((key: string) =>
				key === 'app.env' ? NodeEnv.PROD : undefined,
			);
			authRepository.purgeExpiredTokens
				.mockRejectedValueOnce(new Error('temporary database failure'))
				.mockResolvedValueOnce(undefined);

			authService.onModuleInit();
			await jest.advanceTimersByTimeAsync(15 * 60 * 1000);
			await jest.advanceTimersByTimeAsync(15 * 60 * 1000);

			expect(authRepository.purgeExpiredTokens).toHaveBeenCalledTimes(2);
			expect(loggerError).toHaveBeenCalled();
		} finally {
			authService.onModuleDestroy();
			loggerError.mockRestore();
			jest.useRealTimers();
		}
	});

	it('revokes current access token and refresh token on logout', async () => {
		const loginResult = await authService.login(UserMapper.toPayload(mockUser));
		const verifiedPayload = await authUtil.verifyAccessToken(loginResult.token);

		await authService.logout(verifiedPayload, loginResult.refreshToken);

		await expect(authUtil.verifyAccessToken(loginResult.token)).rejects.toThrow(UnauthorizedException);
		await expect(authService.refreshSession(loginResult.refreshToken)).rejects.toThrow(UnauthorizedException);
	});

	it('exchanges a single-use Google OAuth code for tokens once and rejects replay', async () => {
		const code = await authService.generateOAuthExchangeCode(UserMapper.toPayload(mockUser));

		const exchanged = await authService.exchangeOAuthCode(code);
		expect(exchanged.token).toBeDefined();
		expect(exchanged.refreshToken).toBeDefined();
		expect(exchanged.user.email).toBe(mockUser.email);

		await expect(authService.exchangeOAuthCode(code)).rejects.toThrow(UnauthorizedException);
	});
});
