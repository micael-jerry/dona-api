import { Injectable } from '@nestjs/common';
import { User } from '../../../prisma/generated/client';
import { UserUpdateInput } from '../../../prisma/generated/models';
import { DbService } from '../../db/db.service';

/**
 * Persistence gateway for self-service account profile, password, and deletion queries.
 */
@Injectable()
export class AccountRepository {
	constructor(private readonly dbService: DbService) {}

	async findById(userId: string): Promise<User> {
		return this.dbService.user.findUniqueOrThrow({
			where: { id: userId },
		});
	}

	/**
	 * Checks whether another user already owns the target pseudonym.
	 */
	async findByPseudoExcludingUser(pseudo: string, excludeUserId: string): Promise<User | null> {
		return this.dbService.user.findFirst({
			where: {
				pseudo,
				NOT: { id: excludeUserId },
			},
		});
	}

	/**
	 * Checks whether another user already owns the target email address.
	 */
	async findByEmailExcludingUser(email: string, excludeUserId: string): Promise<User | null> {
		return this.dbService.user.findFirst({
			where: {
				email,
				NOT: { id: excludeUserId },
			},
		});
	}

	async updateProfile(userId: string, data: UserUpdateInput): Promise<User> {
		return this.dbService.user.update({
			where: { id: userId },
			data,
		});
	}

	async updatePassword(userId: string, hashedPassword: string): Promise<User> {
		return this.dbService.user.update({
			where: { id: userId },
			data: { password: hashedPassword },
		});
	}

	async deleteUser(userId: string): Promise<User> {
		return this.dbService.user.delete({
			where: { id: userId },
		});
	}
}
