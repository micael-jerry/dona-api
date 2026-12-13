import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import nodemailer, { SendMailOptions, SMTPSentMessageInfo, SMTPTransportOptions, type Mail } from 'nodemailer';
import { User } from '../../../prisma/generated/client';
import { NodeEnv } from '../../config/app';
import { MailObjectEntity } from './entity/mail-object.entity';
import { ResetPasswordEmail } from './template/reset-password.template';
import { VerifyEmail } from './template/verify-email.template';
import { WelcomeEmail } from './template/welcome.template';

/**
 * Dispatches transactional HTML emails (welcome, email verification, password reset) over SMTP.
 * Automatically no-ops when `NODE_ENV` is `test`.
 */
@Injectable()
export class MailerService {
	private readonly logger = new Logger(MailerService.name);
	private readonly uiUrl: string;
	private readonly nodeEnv: NodeEnv;
	private readonly transporter: SMTPTransportOptions;
	private readonly transport: Mail<SMTPSentMessageInfo>;

	constructor(private readonly configService: ConfigService) {
		this.uiUrl = this.configService.getOrThrow<string>('app.uiUrl');
		this.nodeEnv = this.configService.getOrThrow<NodeEnv>('app.env');
		this.transporter = {
			host: this.configService.getOrThrow<string>('app.smtp.host'),
			port: this.configService.getOrThrow<number>('app.smtp.port'),
			auth: {
				user: this.configService.getOrThrow<string>('app.smtp.auth.user'),
				pass: this.configService.getOrThrow<string>('app.smtp.auth.pass'),
			},
		};
		this.transport = nodemailer.createTransport(this.transporter);
	}

	private sendEmail({ to, subject, html }: MailObjectEntity): void {
		if (this.nodeEnv === NodeEnv.TEST) {
			return;
		}

		const sendMailOptions: SendMailOptions = {
			from: 'noreply@dona.app',
			to,
			subject,
			html,
		};

		this.transport.sendMail(sendMailOptions, (err, info) => {
			if (err) {
				this.logger.error(`Failed to send email "${subject}" to ${to.join(', ')}`, err);
				return;
			}
			this.logger.log(`Email "${subject}" sent to ${to.join(', ')}`, info);
		});
	}

	/**
	 * Sends a welcome email upon initial account creation.
	 */
	sendWelcomeEmail(createdUser: User): void {
		this.sendEmail({
			to: [createdUser.email],
			subject: 'Welcome to Dona app',
			html: WelcomeEmail.getTemplate(createdUser),
		});
	}

	/**
	 * Sends a single-use verification link to confirm ownership of the user's email address.
	 */
	sendVerificationEmail(createdUser: User, emailVerificationToken: string): void {
		this.sendEmail({
			to: [createdUser.email],
			subject: 'Verify your email',
			html: VerifyEmail.getTemplate(createdUser, emailVerificationToken, this.uiUrl),
		});
	}

	/**
	 * Sends a single-use password reset link valid for 24 hours.
	 */
	sendResetPasswordEmail(user: User, resetPasswordToken: string): void {
		this.sendEmail({
			to: [user.email],
			subject: 'Reset your password',
			html: ResetPasswordEmail.getTemplate(user, resetPasswordToken, this.uiUrl),
		});
	}
}
