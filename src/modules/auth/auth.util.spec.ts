import { UnauthorizedException } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { UserRole } from '../../../prisma/generated/client';
import { AuthRepository } from './auth.repository';
import { AuthUtil } from './auth.util';
import { AuthTokenPurpose, SpecialPayload, SpecialTokenPurpose } from './payload/special.payload';
import { UserPayload } from './payload/user.payload';

describe('AuthUtil', () => {
	let jwtService: JwtService;
	let consumedJtis: Set<string>;
	let authRepository: Pick<AuthRepository, 'isJtiConsumed' | 'consumeJti'>;
	let authUtil: AuthUtil;

	const sampleUser: UserPayload = {
		id: 'user_1',
		email: 'alice@dona.app',
		pseudo: 'alice42',
		name: 'Alice Martin',
		role: UserRole.USER,
		isEmailVerified: true,
		isOAuthGoogleProvider: false,
	};

	beforeEach(() => {
		jwtService = new JwtService({
			secret: 'unit-test-secret-key',
			signOptions: { expiresIn: '15m' },
		});
		consumedJtis = new Set<string>();
		authRepository = {
			isJtiConsumed: jest.fn((jti: string) => Promise.resolve(consumedJtis.has(jti))),
			consumeJti: jest.fn((jti: string) => {
				consumedJtis.add(jti);
				return Promise.resolve();
			}),
		};
		authUtil = new AuthUtil(jwtService, authRepository as AuthRepository);
	});

	describe('verifyAndConsumeSpecialToken', () => {
		it('consumes a special token when its purpose matches expectedPurpose', async () => {
			const token = await authUtil.genSpecialToken(
				{ id: sampleUser.id, email: sampleUser.email, role: sampleUser.role },
				SpecialTokenPurpose.VERIFY_EMAIL,
			);

			const payload = await authUtil.verifyAndConsumeSpecialToken<SpecialPayload>(
				token,
				SpecialTokenPurpose.VERIFY_EMAIL,
			);

			expect(payload.email).toBe(sampleUser.email);
			expect(payload.purpose).toBe(SpecialTokenPurpose.VERIFY_EMAIL);
			expect(consumedJtis.has(payload.jti)).toBe(true);
		});

		it('rejects a VERIFY_EMAIL token when presented for RESET_PASSWORD without consuming its JTI', async () => {
			const token = await authUtil.genSpecialToken(
				{ id: sampleUser.id, email: sampleUser.email, role: sampleUser.role },
				SpecialTokenPurpose.VERIFY_EMAIL,
			);

			await expect(
				authUtil.verifyAndConsumeSpecialToken<SpecialPayload>(token, SpecialTokenPurpose.RESET_PASSWORD),
			).rejects.toThrow(UnauthorizedException);

			expect(consumedJtis.size).toBe(0);

			// Original token must remain valid for its intended VERIFY_EMAIL purpose
			const validPayload = await authUtil.verifyAndConsumeSpecialToken<SpecialPayload>(
				token,
				SpecialTokenPurpose.VERIFY_EMAIL,
			);
			expect(validPayload.purpose).toBe(SpecialTokenPurpose.VERIFY_EMAIL);
		});

		it('rejects a special token on second use after JTI consumption', async () => {
			const token = await authUtil.genSpecialToken(
				{ id: sampleUser.id, email: sampleUser.email, role: sampleUser.role },
				SpecialTokenPurpose.RESET_PASSWORD,
			);

			await authUtil.verifyAndConsumeSpecialToken<SpecialPayload>(token, SpecialTokenPurpose.RESET_PASSWORD);

			await expect(
				authUtil.verifyAndConsumeSpecialToken<SpecialPayload>(token, SpecialTokenPurpose.RESET_PASSWORD),
			).rejects.toThrow(UnauthorizedException);
		});
	});

	describe('verifyAccessToken & revokeAccessToken', () => {
		it('issues an access token with ACCESS purpose and validates it', async () => {
			const accessToken = await authUtil.genAuthToken(sampleUser);
			const verified = await authUtil.verifyAccessToken(accessToken);

			expect(verified.id).toBe(sampleUser.id);
			expect(verified.purpose).toBe(AuthTokenPurpose.ACCESS);
			expect(verified.jti).toBeDefined();
		});

		it('rejects a special token (e.g. VERIFY_EMAIL) when used as an access token', async () => {
			const specialToken = await authUtil.genSpecialToken(
				{ id: sampleUser.id, email: sampleUser.email, role: sampleUser.role },
				SpecialTokenPurpose.VERIFY_EMAIL,
			);

			await expect(authUtil.verifyAccessToken(specialToken)).rejects.toThrow(UnauthorizedException);
		});

		it('rejects an access token after its JTI is revoked on logout', async () => {
			const accessToken = await authUtil.genAuthToken(sampleUser);
			const verified = await authUtil.verifyAccessToken(accessToken);

			await authUtil.revokeAccessToken(verified);

			await expect(authUtil.verifyAccessToken(accessToken)).rejects.toThrow(UnauthorizedException);
		});
	});

	describe('opaque refresh tokens', () => {
		it('generates distinct random refresh tokens and deterministic SHA-256 hashes', () => {
			const first = authUtil.generateOpaqueRefreshToken();
			const second = authUtil.generateOpaqueRefreshToken();

			expect(first.rawToken).not.toBe(second.rawToken);
			expect(first.tokenHash).toBe(authUtil.hashRefreshToken(first.rawToken));
			expect(first.tokenHash).not.toBe(first.rawToken);
		});
	});
});
