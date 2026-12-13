import { BadRequestException, ConflictException, Injectable } from '@nestjs/common';
import 'multer';
import { User } from '../../../prisma/generated/client';
import { UserUpdateInput } from '../../../prisma/generated/models';
import { HashingService } from '../../common/hashing/hashing.service';
import { AuthService } from '../auth/auth.service';
import { AuthUtil } from '../auth/auth.util';
import { SpecialTokenPurpose } from '../auth/payload/special.payload';
import { BucketS3Service } from '../bucketS3/bucketS3.service';
import { MailerService } from '../mailer/mailer.service';
import { AccountRepository } from './account.repository';
import { ChangePasswordRequest, DeleteAccountRequest, UpdateProfileRequest } from './dto/request';
import { DeleteAccountResponse, RequestEmailVerificationResponse } from './dto/response';

/**
 * Manages authenticated user account operations: profile updates, S3 avatar management,
 * email verification requests, password changes, and GDPR-safe account deletion.
 */
@Injectable()
export class AccountService {
	constructor(
		private readonly accountRepository: AccountRepository,
		private readonly hashingService: HashingService,
		private readonly authUtil: AuthUtil,
		private readonly authService: AuthService,
		private readonly mailerService: MailerService,
		private readonly bucketS3Service: BucketS3Service,
	) {}

	/**
	 * Fetches the complete user record for the currently authenticated account.
	 */
	async getProfile(userId: string): Promise<User> {
		return this.accountRepository.findById(userId);
	}

	/**
	 * Updates name, pseudo, or email after verifying uniqueness; changing email resets verification status
	 * and dispatches a fresh verification link.
	 */
	async updateProfile(userId: string, updateData: UpdateProfileRequest): Promise<User> {
		const currentUser = await this.accountRepository.findById(userId);

		if (updateData.pseudo) {
			const existingUserWithPseudo = await this.accountRepository.findByPseudoExcludingUser(updateData.pseudo, userId);
			if (existingUserWithPseudo) {
				throw new ConflictException('Pseudo is already in use by another user');
			}
		}

		let isEmailChanged = false;
		if (updateData.email && updateData.email !== currentUser.email) {
			const existingUserWithEmail = await this.accountRepository.findByEmailExcludingUser(updateData.email, userId);
			if (existingUserWithEmail) {
				throw new ConflictException('Email is already in use by another user');
			}
			isEmailChanged = true;
		}

		const dataToUpdate: UserUpdateInput = {
			...updateData,
			...(isEmailChanged && { isEmailVerified: false, isOAuthGoogleProvider: false }),
		};

		const updatedUser = await this.accountRepository.updateProfile(userId, dataToUpdate);

		if (isEmailChanged) {
			const token = await this.authUtil.genSpecialToken(updatedUser, SpecialTokenPurpose.VERIFY_EMAIL);
			this.mailerService.sendVerificationEmail(updatedUser, token);
		}

		return updatedUser;
	}

	/**
	 * Uploads a validated avatar image to the S3 bucket, removes any prior S3 avatar, and persists the public URL.
	 */
	async updateAvatar(userId: string, file: Express.Multer.File): Promise<User> {
		const currentUser = await this.accountRepository.findById(userId);
		const avatarUrl = await this.bucketS3Service.replaceImage(file, 'avatars', currentUser.avatar);
		let updatedUser: User;
		try {
			updatedUser = await this.accountRepository.updateProfile(userId, { avatar: avatarUrl });
		} catch (error) {
			await this.bucketS3Service.removeImage(avatarUrl);
			throw error;
		}
		await this.bucketS3Service.removeImage(currentUser.avatar);
		return updatedUser;
	}

	/**
	 * Removes the user's custom S3 avatar and restores their generated placeholder avatar URL.
	 */
	async deleteAvatar(userId: string): Promise<User> {
		const currentUser = await this.accountRepository.findById(userId);
		const defaultAvatar = `https://api.dicebear.com/10.x/avataaars-neutral/png?seed=${encodeURIComponent(currentUser.pseudo)}`;
		const updatedUser = await this.accountRepository.updateProfile(userId, { avatar: defaultAvatar });
		await this.bucketS3Service.removeImage(currentUser.avatar);
		return updatedUser;
	}

	/**
	 * Re-sends an email verification link if the account email has not yet been confirmed.
	 */
	async requestEmailVerification(userId: string): Promise<RequestEmailVerificationResponse> {
		const user: User = await this.accountRepository.findById(userId);

		if (user.isEmailVerified) {
			throw new BadRequestException('Email is already verified');
		}

		const token = await this.authUtil.genSpecialToken(user, SpecialTokenPurpose.VERIFY_EMAIL);
		this.mailerService.sendVerificationEmail(user, token);

		return {
			message: 'Verification email sent successfully',
			email: user.email,
		};
	}

	/**
	 * Verifies the current password, stores the new bcrypt hash, and revokes all active refresh sessions.
	 */
	async changePassword(userId: string, { currentPassword, newPassword }: ChangePasswordRequest): Promise<User> {
		const user: User = await this.accountRepository.findById(userId);

		if (!user.password) {
			throw new BadRequestException('Accounts registered via OAuth cannot change password using this endpoint');
		}

		const isCurrentPasswordValid = await this.hashingService.compare(currentPassword, user.password);
		if (!isCurrentPasswordValid) {
			throw new BadRequestException('Invalid current password');
		}

		const hashedPassword = await this.hashingService.hash(newPassword);
		const updatedUser = await this.accountRepository.updatePassword(userId, hashedPassword);

		await this.authService.revokeAllUserSessions(userId);

		return updatedUser;
	}

	/**
	 * Permanently removes the user account and S3 avatar while keeping reported road events anonymized (`userId = null`).
	 */
	async deleteAccount(userId: string, dto?: DeleteAccountRequest): Promise<DeleteAccountResponse> {
		const user: User = await this.accountRepository.findById(userId);

		if (user.password) {
			if (!dto?.password) {
				throw new BadRequestException('Password confirmation is required to delete this account');
			}
			const isPasswordValid = await this.hashingService.compare(dto.password, user.password);
			if (!isPasswordValid) {
				throw new BadRequestException('Invalid password for account deletion confirmation');
			}
		}

		await this.bucketS3Service.deleteFileIfManaged(user.avatar);
		await this.accountRepository.deleteUser(userId);

		return {
			message: 'Account successfully deleted',
		};
	}
}
