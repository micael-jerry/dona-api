import {
	BadRequestException,
	Injectable,
	Logger,
	OnModuleDestroy,
	OnModuleInit,
	UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { User } from '../../../prisma/generated/client';
import { HashingService } from '../../common/hashing/hashing.service';
import { NodeEnv } from '../../config/app';
import { MailerService } from '../mailer/mailer.service';
import { UserMapper } from '../user/user.mapper';
import { AuthRepository } from './auth.repository';
import { AuthUtil } from './auth.util';
import { ResetPasswordRequest, ResetPasswordRequestRequest, SignupRequest } from './dto/request';
import { LogoutResponse, ResetPasswordRequestResponse } from './dto/response';
import { SpecialPayload, SpecialTokenPurpose } from './payload/special.payload';
import { UserPayload } from './payload/user.payload';

const TOKEN_CLEANUP_INTERVAL_MS = 15 * 60 * 1000;

/**
 * Orchestrates user registration, local/OAuth authentication, rotatable refresh sessions,
 * email verification, and password recovery flows.
 */
@Injectable()
export class AuthService implements OnModuleInit, OnModuleDestroy {
	private cleanupTimer?: NodeJS.Timeout;
	private readonly logger = new Logger(AuthService.name);

	constructor(
		private readonly authRepository: AuthRepository,
		private readonly hashingService: HashingService,
		private readonly authUtil: AuthUtil,
		private readonly mailerService: MailerService,
		private readonly configService: ConfigService,
	) {}

	onModuleInit(): void {
		if (this.configService.get<NodeEnv>('app.env') === NodeEnv.TEST) {
			return;
		}

		this.cleanupTimer = setInterval(() => {
			void this.authRepository.purgeExpiredTokens().catch((error: unknown) => {
				this.logger.error(
					'Failed to purge expired authentication tokens.',
					error instanceof Error ? error.stack : String(error),
				);
			});
		}, TOKEN_CLEANUP_INTERVAL_MS);
		this.cleanupTimer.unref();
	}

	onModuleDestroy(): void {
		if (this.cleanupTimer) {
			clearInterval(this.cleanupTimer);
		}
	}

	/**
	 * Registers a user with a bcrypt-hashed password and dispatches welcome + email verification messages.
	 */
	async signup({ password, ...rest }: SignupRequest): Promise<User> {
		const hashedPassword = await this.hashingService.hash(password);

		const createdUser: User = await this.authRepository.createUser({
			...rest,
			password: hashedPassword,
		});

		this.mailerService.sendWelcomeEmail(createdUser);
		this.mailerService.sendVerificationEmail(
			createdUser,
			await this.authUtil.genSpecialToken(createdUser, SpecialTokenPurpose.VERIFY_EMAIL),
		);

		return createdUser;
	}

	/**
	 * Verifies local email/password credentials; rejects passwordless OAuth accounts with a clear message.
	 */
	async validateUser(email: string, pass: string): Promise<User | null> {
		let user: User;

		try {
			user = await this.authRepository.findUserByEmail(email);
		} catch {
			return null;
		}

		if (!user.password) {
			throw new BadRequestException('Please use the Google OAuth provider to log in');
		}

		return (await this.hashingService.compare(pass, user.password)) ? user : null;
	}

	/**
	 * Establishes a new authenticated session by issuing a short-lived JWT access token and a hashed refresh token.
	 */
	async login(userPayload: UserPayload): Promise<{ token: string; refreshToken: string; user: User }> {
		const user = await this.authRepository.findUserByEmail(userPayload.email);
		const freshPayload = UserMapper.toPayload(user);

		const token = await this.authUtil.genAuthToken(freshPayload);
		const { rawToken, tokenHash } = this.authUtil.generateOpaqueRefreshToken();
		const expiresAt = this.computeRefreshExpiry();

		await this.authRepository.createRefreshToken(user.id, tokenHash, expiresAt);

		return {
			token,
			refreshToken: rawToken,
			user,
		};
	}

	/**
	 * Rotates a valid refresh token and revokes all user sessions immediately if replay of a consumed token is detected.
	 */
	async refreshSession(rawRefreshToken: string): Promise<{ token: string; refreshToken: string; user: User }> {
		const tokenHash = this.authUtil.hashRefreshToken(rawRefreshToken);
		const storedToken = await this.authRepository.findRefreshTokenByHash(tokenHash);

		if (!storedToken) {
			throw new UnauthorizedException('Invalid or expired refresh token');
		}

		if (storedToken.revokedAt !== null) {
			await this.authRepository.revokeAllUserRefreshTokens(storedToken.userId);
			throw new UnauthorizedException('Refresh token reuse detected. All sessions have been revoked.');
		}

		if (storedToken.expiresAt <= new Date()) {
			await this.authRepository.revokeRefreshTokenByHash(tokenHash);
			throw new UnauthorizedException('Refresh token has expired');
		}

		let user: User;
		try {
			user = await this.authRepository.findUserById(storedToken.userId);
		} catch {
			throw new UnauthorizedException('User session is no longer valid');
		}

		const { rawToken: nextRawToken, tokenHash: nextTokenHash } = this.authUtil.generateOpaqueRefreshToken();
		const rotatedToken = await this.authRepository.rotateRefreshToken(
			storedToken.id,
			user.id,
			nextTokenHash,
			this.computeRefreshExpiry(),
		);
		if (!rotatedToken) {
			const latestToken = await this.authRepository.findRefreshTokenByHash(tokenHash);
			if (latestToken?.revokedAt) {
				await this.authRepository.revokeAllUserRefreshTokens(storedToken.userId);
				throw new UnauthorizedException('Refresh token reuse detected. All sessions have been revoked.');
			}
			throw new UnauthorizedException('Invalid or expired refresh token');
		}

		const token = await this.authUtil.genAuthToken(UserMapper.toPayload(user));

		return {
			token,
			refreshToken: nextRawToken,
			user,
		};
	}

	/**
	 * Immediately revokes the caller's current access token JTI and optional refresh token.
	 */
	async logout(currentUser: UserPayload, rawRefreshToken?: string): Promise<LogoutResponse> {
		await this.authUtil.revokeAccessToken(currentUser);

		if (rawRefreshToken) {
			const tokenHash = this.authUtil.hashRefreshToken(rawRefreshToken);
			await this.authRepository.revokeRefreshTokenByHash(tokenHash);
		}

		return { message: 'Logged out successfully' };
	}

	/**
	 * Revokes the current access token JTI and invalidates all active refresh tokens across the user's devices.
	 */
	async logoutAll(currentUser: UserPayload): Promise<LogoutResponse> {
		await this.authUtil.revokeAccessToken(currentUser);
		await this.authRepository.revokeAllUserRefreshTokens(currentUser.id);

		return { message: 'All active sessions have been revoked' };
	}

	/**
	 * Invalidates all active refresh tokens for a user (used after password changes or resets).
	 */
	async revokeAllUserSessions(userId: string): Promise<void> {
		await this.authRepository.revokeAllUserRefreshTokens(userId);
	}

	/**
	 * Issues a 60-second single-use OAuth exchange code so access tokens are never exposed in redirect query strings.
	 */
	generateOAuthExchangeCode(currentUser: UserPayload): Promise<string> {
		return this.authUtil.genSpecialToken(
			{ id: currentUser.id, email: currentUser.email, role: currentUser.role },
			SpecialTokenPurpose.OAUTH_EXCHANGE,
			'60s',
		);
	}

	/**
	 * Consumes a single-use OAuth exchange code and returns a full access + refresh token session.
	 */
	async exchangeOAuthCode(code: string): Promise<{ token: string; refreshToken: string; user: User }> {
		const payload = await this.authUtil.verifyAndConsumeSpecialToken<SpecialPayload>(
			code,
			SpecialTokenPurpose.OAUTH_EXCHANGE,
		);
		const user = await this.authRepository.findUserByEmail(payload.email);

		return this.login(UserMapper.toPayload(user));
	}

	/**
	 * Consumes an email-verification token and marks the user's email address as verified.
	 */
	async verifyEmail(verifyEmailToken: string): Promise<User> {
		const payload: SpecialPayload = await this.authUtil.verifyAndConsumeSpecialToken<SpecialPayload>(
			verifyEmailToken,
			SpecialTokenPurpose.VERIFY_EMAIL,
		);

		const user: User = await this.authRepository.findUserByEmail(payload.email);

		if (user.isEmailVerified) {
			throw new BadRequestException('Email already verified');
		}

		return this.authRepository.setEmailVerified(user.email);
	}

	/**
	 * Sends a single-use password reset email if the user owns a verified email address.
	 */
	async resetPasswordRequest({ email }: ResetPasswordRequestRequest): Promise<ResetPasswordRequestResponse> {
		const user: User = await this.authRepository.findUserByEmail(email);

		if (!user.isEmailVerified) {
			throw new BadRequestException(
				'Your email address has not been verified yet. Please verify your email before requesting a password reset.',
			);
		}

		const resetPasswordToken = await this.authUtil.genSpecialToken(user, SpecialTokenPurpose.RESET_PASSWORD);
		this.mailerService.sendResetPasswordEmail(user, resetPasswordToken);

		return { email: user.email };
	}

	/**
	 * Consumes a password-reset token, updates the user's password hash, and revokes all existing sessions.
	 */
	async resetPassword({ resetPasswordToken, newPassword }: ResetPasswordRequest): Promise<User> {
		const payload: SpecialPayload = await this.authUtil.verifyAndConsumeSpecialToken<SpecialPayload>(
			resetPasswordToken,
			SpecialTokenPurpose.RESET_PASSWORD,
		);

		const user: User = await this.authRepository.findUserByEmail(payload.email);
		const hashedPassword = await this.hashingService.hash(newPassword);
		const updatedUser = await this.authRepository.updatePassword(user.id, hashedPassword);

		await this.authRepository.revokeAllUserRefreshTokens(user.id);

		return updatedUser;
	}

	private computeRefreshExpiry(): Date {
		const days = this.configService.get<number>('app.jwt.refreshExpiresDays') ?? 30;
		return new Date(Date.now() + days * 24 * 60 * 60 * 1000);
	}
}
