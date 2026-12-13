import { BadRequestException, Injectable, PipeTransform } from '@nestjs/common';
import 'multer';
import { MAX_IMAGE_SIZE_BYTES, validateAndDetectImage } from '../utils/image-validator.util';

export interface ImageValidationPipeOptions {
	optional?: boolean;
	maxSizeBytes?: number;
}

/**
 * NestJS parameter pipe that validates uploaded Multer files against binary image signatures and size limits.
 */
@Injectable()
export class ImageFileValidationPipe implements PipeTransform<
	Express.Multer.File | undefined,
	Express.Multer.File | undefined
> {
	private readonly isOptional: boolean;
	private readonly maxSizeBytes: number;

	constructor(options: ImageValidationPipeOptions = {}) {
		this.isOptional = options.optional ?? false;
		this.maxSizeBytes = options.maxSizeBytes ?? MAX_IMAGE_SIZE_BYTES;
	}

	transform(file: Express.Multer.File | undefined): Express.Multer.File | undefined {
		if (!file) {
			if (this.isOptional) {
				return undefined;
			}
			throw new BadRequestException('An image file is required.');
		}

		const detected = validateAndDetectImage(file.buffer, this.maxSizeBytes);
		file.mimetype = detected.mimeType;

		return file;
	}
}
