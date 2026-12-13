import { Controller, Get, HttpStatus, Res, UseGuards } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import type { Response } from 'express';
import { ApiCommonHttpErrorDecorator } from '../../common/decorators/api-common-http-error.decorator';
import { AuthService } from './auth.service';
import { Auth } from './decorators/auth.decorator';
import { CurrentUser } from './decorators/current-user.decorator';
import { LoginGoogleGuard } from './guards/login-google.guard';
import { UserPayload } from './payload/user.payload';
import { AuthType } from './types/auth.type';

@ApiTags('Auth Google')
@Controller('auth/google')
export class AuthGoogleController {
	private readonly uiUrl: string;

	constructor(
		private readonly authService: AuthService,
		private readonly configService: ConfigService,
	) {
		this.uiUrl = this.configService.getOrThrow<string>('app.uiUrl');
	}

	@ApiOperation({
		summary: 'Initiate Google OAuth login',
		description: 'Redirects the user to the Google OAuth consent screen to begin the authentication flow.',
	})
	@ApiResponse({ status: HttpStatus.FOUND, description: 'Redirects to Google OAuth consent screen' })
	@ApiCommonHttpErrorDecorator()
	@Auth(AuthType.PUBLIC)
	@UseGuards(LoginGoogleGuard)
	@Get('login')
	login() {
		return;
	}

	@ApiOperation({
		summary: 'Google OAuth callback',
		description:
			'Handles the redirect from Google after authentication. Generates a short-lived single-use exchange code and redirects the user to the UI (?code=...).',
	})
	@ApiResponse({
		status: HttpStatus.FOUND,
		description: 'Redirects to the UI with a 60s single-use authorization exchange code (?code=...)',
	})
	@ApiCommonHttpErrorDecorator()
	@Auth(AuthType.PUBLIC)
	@UseGuards(LoginGoogleGuard)
	@Get('redirect')
	async redirect(@CurrentUser() currentUser: UserPayload, @Res() response: Response): Promise<void> {
		const exchangeCode: string = await this.authService.generateOAuthExchangeCode(currentUser);
		const url = new URL(`${this.uiUrl}/api/auth/google/callback`);
		url.searchParams.set('code', exchangeCode);
		response.redirect(url.toString());
	}
}
