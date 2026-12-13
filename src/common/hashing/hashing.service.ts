import { Injectable } from '@nestjs/common';
import * as bcrypt from 'bcrypt';

/**
 * Wraps bcrypt password hashing and verification behind an injectable service.
 */
@Injectable()
export class HashingService {
	/**
	 * Generates a salted bcrypt hash from a plain-text secret.
	 */
	async hash(plainText: string): Promise<string> {
		return bcrypt.hash(plainText, await bcrypt.genSalt());
	}

	/**
	 * Verifies whether a plain-text secret matches a stored bcrypt hash.
	 */
	async compare(plainText: string, hash: string): Promise<boolean> {
		return bcrypt.compare(plainText, hash);
	}
}
