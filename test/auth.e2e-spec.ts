import { HttpStatus, INestApplication, ValidationPipe } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import request from 'supertest';
import { App } from 'supertest/types';
import { AppModule } from './../src/app.module';
import { MailerService } from './../src/modules/mailer/mailer.service';

describe('AuthController (e2e)', () => {
	jest.setTimeout(30000);

	let app: INestApplication<App>;
	let authToken: string;
	let refreshToken: string;
	let capturedVerifyToken = '';

	const mockMailerService = {
		sendWelcomeEmail: jest.fn(),
		sendVerificationEmail: jest.fn((user: unknown, token: string) => {
			void user;
			capturedVerifyToken = token;
		}),
		sendResetPasswordEmail: jest.fn(),
	};

	beforeAll(async () => {
		const moduleFixture: TestingModule = await Test.createTestingModule({
			imports: [AppModule],
		})
			.overrideProvider(MailerService)
			.useValue(mockMailerService)
			.compile();

		app = moduleFixture.createNestApplication();
		app.useGlobalPipes(new ValidationPipe({ transform: true, whitelist: true, forbidNonWhitelisted: true }));
		await app.init();
	});

	afterAll(async () => {
		await app.close();
	});

	it('/auth/login (POST) - valid credentials return access and refresh tokens', async () => {
		const response = await request(app.getHttpServer())
			.post('/auth/login')
			.send({
				email: 'alice@dona.app',
				password: 'Alice@1234!',
			})
			.expect(HttpStatus.CREATED);

		const body = response.body as {
			token: string;
			refreshToken: string;
			user: { email: string; password?: string };
		};
		expect(body).toHaveProperty('token');
		expect(body).toHaveProperty('refreshToken');
		expect(body.user.email).toBe('alice@dona.app');
		expect(body.user.password).toBeUndefined();

		authToken = body.token;
		refreshToken = body.refreshToken;
	});

	it('/auth/login (POST) - invalid credentials', async () => {
		await request(app.getHttpServer())
			.post('/auth/login')
			.send({
				email: 'alice@dona.app',
				password: 'wrongpassword',
			})
			.expect(HttpStatus.UNAUTHORIZED);
	});

	it('/auth/whoami (GET) - connected user', async () => {
		const response = await request(app.getHttpServer())
			.get('/auth/whoami')
			.set('Authorization', `Bearer ${authToken}`)
			.expect(HttpStatus.OK);

		const body = response.body as { id: string; email: string };
		expect(body).toHaveProperty('id');
		expect(body.email).toBe('alice@dona.app');
	});

	it('/auth/whoami (GET) - without token', async () => {
		await request(app.getHttpServer()).get('/auth/whoami').expect(HttpStatus.UNAUTHORIZED);
	});

	it('/auth/refresh (POST) - rotates refresh token and blocks replay of old refresh token', async () => {
		const oldRefresh = refreshToken;

		const response = await request(app.getHttpServer())
			.post('/auth/refresh')
			.send({ refreshToken: oldRefresh })
			.expect(HttpStatus.OK);

		const body = response.body as { token: string; refreshToken: string };
		expect(body.token).toBeDefined();
		expect(body.refreshToken).toBeDefined();
		expect(body.refreshToken).not.toBe(oldRefresh);

		// Replaying oldRefresh triggers reuse detection (401)
		await request(app.getHttpServer())
			.post('/auth/refresh')
			.send({ refreshToken: oldRefresh })
			.expect(HttpStatus.UNAUTHORIZED);

		// Re-login to get a fresh session for subsequent logout test
		const relogin = await request(app.getHttpServer())
			.post('/auth/login')
			.send({ email: 'alice@dona.app', password: 'Alice@1234!' })
			.expect(HttpStatus.CREATED);
		authToken = (relogin.body as { token: string }).token;
		refreshToken = (relogin.body as { refreshToken: string }).refreshToken;
	});

	it('/auth/logout (POST) - revokes current Bearer access token immediately', async () => {
		await request(app.getHttpServer())
			.post('/auth/logout')
			.set('Authorization', `Bearer ${authToken}`)
			.send({ refreshToken })
			.expect(HttpStatus.OK);

		await request(app.getHttpServer())
			.get('/auth/whoami')
			.set('Authorization', `Bearer ${authToken}`)
			.expect(HttpStatus.UNAUTHORIZED);
	});

	it('/auth/signup & token purpose isolation - prevents verify-email token misuse', async () => {
		const uniqueKey = Date.now();
		const response = await request(app.getHttpServer())
			.post('/auth/signup')
			.send({
				email: `newuser_${uniqueKey}@dona.app`,
				pseudo: `user_${uniqueKey}`,
				name: 'New User',
				password: 'NewUser@1234!',
			})
			.expect(HttpStatus.CREATED);

		const body = response.body as { id: string; email: string; pseudo: string; password?: string };
		expect(body).toHaveProperty('id');
		expect(body.email).toBe(`newuser_${uniqueKey}@dona.app`);
		expect(body.pseudo).toBe(`user_${uniqueKey}`);
		expect(body.password).toBeUndefined();
		expect(capturedVerifyToken).not.toBe('');

		// Cannot use VERIFY_EMAIL token as Bearer access token
		await request(app.getHttpServer())
			.get('/auth/whoami')
			.set('Authorization', `Bearer ${capturedVerifyToken}`)
			.expect(HttpStatus.UNAUTHORIZED);

		// Cannot use VERIFY_EMAIL token to reset password
		await request(app.getHttpServer())
			.post('/auth/reset-password')
			.send({
				resetPasswordToken: capturedVerifyToken,
				newPassword: 'HackedPassword@1234!',
			})
			.expect(HttpStatus.UNAUTHORIZED);

		// Verify email still succeeds and does NOT leak password hash
		const verifyRes = await request(app.getHttpServer())
			.post('/auth/verify-email')
			.send({ emailVerificationToken: capturedVerifyToken })
			.expect(HttpStatus.CREATED);

		const verifiedBody = verifyRes.body as { isEmailVerified: boolean; password?: string };
		expect(verifiedBody.isEmailVerified).toBe(true);
		expect(verifiedBody.password).toBeUndefined();
	});
});
