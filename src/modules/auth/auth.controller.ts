import { Body, Controller, Get, HttpCode, HttpStatus, Post, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiBody, ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import { User } from '../../../prisma/generated/client';
import { ApiCommonHttpErrorDecorator } from '../../common/decorators/api-common-http-error.decorator';
import { RateLimit } from '../../common/security/rate-limit.decorator';
import { UserResponse } from '../user/dto/user-response.dto';
import { UserMapper } from '../user/user.mapper';
import { UserService } from '../user/user.service';
import { AuthService } from './auth.service';
import { Auth } from './decorators/auth.decorator';
import { CurrentUser } from './decorators/current-user.decorator';
import {
	ExchangeOAuthCodeRequest,
	LoginRequest,
	LogoutRequest,
	RefreshTokenRequest,
	ResetPasswordRequest,
	ResetPasswordRequestRequest,
	SignupRequest,
	VerifyEmailRequest,
} from './dto/request';
import { LoginResponse, LogoutResponse, ResetPasswordRequestResponse } from './dto/response';
import { LoginLocalGuard } from './guards/login-local.guard';
import { UserPayload } from './payload/user.payload';
import { AuthType } from './types/auth.type';

const STRICT_AUTH_RATE_LIMIT = { limit: 15, windowMs: 60_000 };

@ApiTags('Auth')
@Controller('auth')
export class AuthController {
	constructor(
		private readonly authService: AuthService,
		private readonly userService: UserService,
	) {}

	@ApiOperation({
		summary: 'User registration endpoint',
		description: 'Allows a new user to register by providing their details.',
	})
	@ApiBody({ type: SignupRequest })
	@ApiResponse({ status: HttpStatus.CREATED, type: UserResponse, description: 'User successfully registered' })
	@ApiCommonHttpErrorDecorator()
	@RateLimit(STRICT_AUTH_RATE_LIMIT)
	@Auth(AuthType.PUBLIC)
	@Post('signup')
	async signUp(@Body() signupRequest: SignupRequest): Promise<UserResponse> {
		return UserMapper.toDto(await this.authService.signup(signupRequest));
	}

	@ApiOperation({
		summary: 'User login endpoint',
		description: 'Allows a registered user to log in by providing their credentials.',
	})
	@ApiBody({ type: LoginRequest })
	@ApiResponse({ status: HttpStatus.CREATED, type: LoginResponse, description: 'User successfully logged in' })
	@ApiCommonHttpErrorDecorator()
	@RateLimit(STRICT_AUTH_RATE_LIMIT)
	@Auth(AuthType.PUBLIC)
	@UseGuards(LoginLocalGuard)
	@Post('login')
	async login(@CurrentUser() currentUser: UserPayload): Promise<LoginResponse> {
		const { token, refreshToken, user } = await this.authService.login(currentUser);
		return { token, refreshToken, user: UserMapper.toDto(user) };
	}

	@ApiOperation({
		summary: 'Refresh authentication session',
		description: 'Rotates a valid refresh token and issues a new access and refresh token pair.',
	})
	@ApiBody({ type: RefreshTokenRequest })
	@ApiResponse({ status: HttpStatus.OK, type: LoginResponse, description: 'Session successfully refreshed' })
	@ApiCommonHttpErrorDecorator()
	@RateLimit({ limit: 30, windowMs: 60_000 })
	@Auth(AuthType.PUBLIC)
	@HttpCode(HttpStatus.OK)
	@Post('refresh')
	async refresh(@Body() { refreshToken }: RefreshTokenRequest): Promise<LoginResponse> {
		const session = await this.authService.refreshSession(refreshToken);
		return {
			token: session.token,
			refreshToken: session.refreshToken,
			user: UserMapper.toDto(session.user),
		};
	}

	@ApiOperation({
		summary: 'Log out current session',
		description: 'Immediately revokes the current Bearer access token and optional refresh token.',
	})
	@ApiBearerAuth()
	@ApiBody({ type: LogoutRequest, required: false })
	@ApiResponse({ status: HttpStatus.OK, type: LogoutResponse, description: 'Session logged out' })
	@ApiCommonHttpErrorDecorator()
	@Auth(AuthType.AUTHENTICATED)
	@HttpCode(HttpStatus.OK)
	@Post('logout')
	async logout(@CurrentUser() currentUser: UserPayload, @Body() body?: LogoutRequest): Promise<LogoutResponse> {
		return this.authService.logout(currentUser, body?.refreshToken);
	}

	@ApiOperation({
		summary: 'Log out all active devices',
		description: 'Revokes the current access token and invalidates all active refresh tokens for the user.',
	})
	@ApiBearerAuth()
	@ApiResponse({ status: HttpStatus.OK, type: LogoutResponse, description: 'All sessions revoked' })
	@ApiCommonHttpErrorDecorator()
	@Auth(AuthType.AUTHENTICATED)
	@HttpCode(HttpStatus.OK)
	@Post('logout-all')
	async logoutAll(@CurrentUser() currentUser: UserPayload): Promise<LogoutResponse> {
		return this.authService.logoutAll(currentUser);
	}

	@ApiOperation({
		summary: 'Get current user information',
		description: 'Returns the information of the currently authenticated user.',
	})
	@ApiBearerAuth()
	@ApiResponse({ status: HttpStatus.OK, type: UserResponse, description: 'Current user information' })
	@ApiCommonHttpErrorDecorator()
	@Auth(AuthType.AUTHENTICATED)
	@Get('whoami')
	async whoami(@CurrentUser() { id }: UserPayload): Promise<UserResponse> {
		const user: User = await this.userService.getById(id);

		return UserMapper.toDto(user);
	}

	@ApiOperation({
		summary: 'Verify email endpoint',
		description: 'Allows a registered user to verify their email by providing their verification token.',
	})
	@ApiBody({ type: VerifyEmailRequest })
	@ApiResponse({ status: HttpStatus.OK, type: UserResponse, description: 'User email successfully verified' })
	@ApiCommonHttpErrorDecorator()
	@RateLimit(STRICT_AUTH_RATE_LIMIT)
	@Auth(AuthType.PUBLIC)
	@Post('verify-email')
	async verifyEmail(@Body() verifyEmailRequest: VerifyEmailRequest): Promise<UserResponse> {
		const user: User = await this.authService.verifyEmail(verifyEmailRequest.emailVerificationToken);

		return UserMapper.toDto(user);
	}

	@ApiOperation({
		summary: 'Request to reset password endpoint',
		description: 'Allows a registered user to request to reset their password.',
	})
	@ApiBody({ type: ResetPasswordRequestRequest })
	@ApiResponse({
		status: HttpStatus.OK,
		type: ResetPasswordRequestResponse,
		description: 'Password reset email sent — returns the email address',
	})
	@ApiCommonHttpErrorDecorator()
	@RateLimit(STRICT_AUTH_RATE_LIMIT)
	@Auth(AuthType.PUBLIC)
	@Post('reset-password-request')
	async resetPasswordRequest(
		@Body() resetPasswordRequest: ResetPasswordRequestRequest,
	): Promise<ResetPasswordRequestResponse> {
		return await this.authService.resetPasswordRequest(resetPasswordRequest);
	}

	@ApiOperation({
		summary: 'Reset password endpoint',
		description:
			'Allows a user to set a new password by providing the reset token received by email and their new password.',
	})
	@ApiBody({ type: ResetPasswordRequest })
	@ApiResponse({
		status: HttpStatus.OK,
		type: UserResponse,
		description: 'Password successfully reset — returns the updated user',
	})
	@ApiCommonHttpErrorDecorator()
	@RateLimit(STRICT_AUTH_RATE_LIMIT)
	@Auth(AuthType.PUBLIC)
	@Post('reset-password')
	async resetPassword(@Body() resetPasswordRequest: ResetPasswordRequest): Promise<UserResponse> {
		const user = await this.authService.resetPassword(resetPasswordRequest);
		return UserMapper.toDto(user);
	}

	@ApiOperation({
		summary: 'Exchange OAuth authorization code',
		description: 'Exchanges a short-lived single-use OAuth redirect code for access and refresh tokens.',
	})
	@ApiBody({ type: ExchangeOAuthCodeRequest })
	@ApiResponse({ status: HttpStatus.OK, type: LoginResponse, description: 'OAuth session established' })
	@ApiCommonHttpErrorDecorator()
	@RateLimit(STRICT_AUTH_RATE_LIMIT)
	@Auth(AuthType.PUBLIC)
	@HttpCode(HttpStatus.OK)
	@Post('google/exchange')
	async exchangeGoogleCode(@Body() { code }: ExchangeOAuthCodeRequest): Promise<LoginResponse> {
		const session = await this.authService.exchangeOAuthCode(code);
		return {
			token: session.token,
			refreshToken: session.refreshToken,
			user: UserMapper.toDto(session.user),
		};
	}
}
