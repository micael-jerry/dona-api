import { DeleteObjectCommand, PutObjectCommand, S3Client } from '@aws-sdk/client-s3';
import { Injectable, InternalServerErrorException, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { randomUUID } from 'node:crypto';
import { extname } from 'node:path';
import { FileUploadPayload } from './payload/file-upload.payload';
import { validateAndDetectImage } from './utils/image-validator.util';

/**
 * Manages binary object uploads, replacements, and orphan cleanup against an S3-compatible bucket (Supabase / R2).
 */
@Injectable()
export class BucketS3Service {
	private readonly logger = new Logger(BucketS3Service.name);
	private readonly bucketName: string;
	private readonly bucketRegion: string;
	private readonly s3Client: S3Client;
	readonly endpoint: string;

	constructor(private readonly configService: ConfigService) {
		this.bucketRegion = this.configService.getOrThrow<string>('app.bucketS3.region');
		this.endpoint = this.configService.getOrThrow<string>('app.bucketS3.endpoint');
		this.bucketName = this.configService.get<string>('app.bucketS3.bucketName') || 'dona';

		this.s3Client = new S3Client({
			forcePathStyle: true,
			region: this.bucketRegion,
			endpoint: this.endpoint,
			credentials: {
				accessKeyId: this.configService.getOrThrow<string>('app.bucketS3.accessKeyId'),
				secretAccessKey: this.configService.getOrThrow<string>('app.bucketS3.secretAccessKey'),
			},
		});
	}

	/**
	 * Validates binary image signatures, uploads to S3 under a UUID key, and returns the public object URL.
	 */
	async uploadImage(file: FileUploadPayload, folder: string): Promise<string> {
		const detected = validateAndDetectImage(file.buffer);

		return this.putObjectToBucket(file.buffer, detected.mimeType, detected.extension, folder);
	}

	/**
	 * Uploads a new validated image without deleting the previous object.
	 * Callers persist the new URL before removing the previous object.
	 */
	async replaceImage(file: FileUploadPayload, folder: string, previousUrl?: string | null): Promise<string> {
		void previousUrl;
		return this.uploadImage(file, folder);
	}

	/**
	 * Removes a managed S3 object after the database has discarded or replaced its URL.
	 */
	async removeImage(fileUrl: string | null | undefined): Promise<void> {
		await this.deleteFileIfManaged(fileUrl);
	}

	/**
	 * Uploads an arbitrary buffer payload (such as exported archives) and returns its public URL.
	 */
	async uploadFile(file: FileUploadPayload, folder = 'uploads'): Promise<string> {
		const fileExtension = file.originalname ? extname(file.originalname).toLowerCase() : '';

		return this.putObjectToBucket(file.buffer, file.mimetype, fileExtension, folder);
	}

	/**
	 * Returns true only if `fileUrl` is a valid URL hosted inside this service's configured S3 bucket.
	 */
	isManagedUrl(fileUrl: string | null | undefined): boolean {
		if (!fileUrl) {
			return false;
		}

		try {
			const parsedTarget = new URL(fileUrl);
			const parsedEndpoint = new URL(this.endpoint);
			const publicPrefix = `/object/public/${this.bucketName}/`;

			return parsedTarget.hostname === parsedEndpoint.hostname && parsedTarget.pathname.includes(publicPrefix);
		} catch {
			return false;
		}
	}

	/**
	 * Deletes `fileUrl` from S3 only when it belongs to this managed bucket, ignoring external URLs.
	 */
	async deleteFileIfManaged(fileUrl: string | null | undefined): Promise<void> {
		if (!fileUrl || !this.isManagedUrl(fileUrl)) {
			return;
		}

		await this.deleteFile(fileUrl);
	}

	/**
	 * Deletes an object from S3 given its full public URL or relative object key.
	 */
	async deleteFile(fileUrlOrKey: string): Promise<void> {
		const key: string = this.extractKeyFromUrlOrKey(fileUrlOrKey);
		if (!key) {
			return;
		}

		try {
			const command = new DeleteObjectCommand({
				Bucket: this.bucketName,
				Key: key,
			});

			await this.s3Client.send(command);
			this.logger.log(`File deleted successfully from S3: ${key}`);
		} catch (error) {
			this.logger.warn(`Failed to delete file from S3: ${fileUrlOrKey}`, error);
			throw error;
		}
	}

	/**
	 * Builds the public HTTP URL corresponding to an object key inside the bucket.
	 */
	getPublicUrl(key: string): string {
		const sanitizedKey = key.replace(/^\/+/g, '');
		const cleanEndpoint = this.endpoint.replace(/\/s3\/?$/, '').replace(/\/+$/, '');
		return `${cleanEndpoint}/object/public/${this.bucketName}/${sanitizedKey}`;
	}

	private async putObjectToBucket(
		buffer: Buffer,
		contentType: string,
		extension: string,
		folder: string,
	): Promise<string> {
		try {
			const uniqueFileName = `${randomUUID()}${extension}`;
			const sanitizedFolder = folder.replace(/^\/+|\/+$/g, '');
			const key = sanitizedFolder ? `${sanitizedFolder}/${uniqueFileName}` : uniqueFileName;

			const command = new PutObjectCommand({
				Bucket: this.bucketName,
				Key: key,
				Body: buffer,
				ContentType: contentType,
				CacheControl: 'public, max-age=31536000, immutable',
			});

			await this.s3Client.send(command);

			const publicUrl = this.getPublicUrl(key);
			this.logger.log(`File uploaded successfully to S3: ${key}`);
			return publicUrl;
		} catch (error) {
			this.logger.error('Failed to upload file to S3 storage', error);
			throw new InternalServerErrorException('Failed to upload file to storage');
		}
	}

	private extractKeyFromUrlOrKey(fileUrlOrKey: string): string {
		const publicPrefix = `/object/public/${this.bucketName}/`;
		const prefixIndex = fileUrlOrKey.indexOf(publicPrefix);

		if (prefixIndex !== -1) {
			return fileUrlOrKey.substring(prefixIndex + publicPrefix.length);
		}

		return fileUrlOrKey.replace(/^\/+/g, '');
	}
}
