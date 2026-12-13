import { BadRequestException } from '@nestjs/common';

export const MAX_IMAGE_SIZE_BYTES = 5 * 1024 * 1024; // 5 MB

export interface DetectedImageFormat {
	mimeType: 'image/jpeg' | 'image/png' | 'image/gif' | 'image/webp';
	extension: '.jpg' | 'png_placeholder' | '.png' | '.gif' | '.webp';
}

// Inspects binary magic-byte headers rather than trusting client-supplied MIME types or extensions
export function validateAndDetectImage(
	buffer: Buffer | undefined,
	maxSizeBytes = MAX_IMAGE_SIZE_BYTES,
): { mimeType: string; extension: string } {
	if (!buffer || buffer.length === 0) {
		throw new BadRequestException('Image file is empty or missing.');
	}

	if (buffer.length > maxSizeBytes) {
		throw new BadRequestException(
			`Image file exceeds the maximum allowed size of ${Math.round(maxSizeBytes / (1024 * 1024))}MB.`,
		);
	}

	// PNG: 89 50 4E 47 0D 0A 1A 0A
	if (
		buffer.length >= 8 &&
		buffer[0] === 0x89 &&
		buffer[1] === 0x50 &&
		buffer[2] === 0x4e &&
		buffer[3] === 0x47 &&
		buffer[4] === 0x0d &&
		buffer[5] === 0x0a &&
		buffer[6] === 0x1a &&
		buffer[7] === 0x0a
	) {
		return { mimeType: 'image/png', extension: '.png' };
	}

	// JPEG: FF D8 FF
	if (buffer.length >= 3 && buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) {
		return { mimeType: 'image/jpeg', extension: '.jpg' };
	}

	// GIF87a or GIF89a
	if (
		buffer.length >= 6 &&
		buffer[0] === 0x47 &&
		buffer[1] === 0x49 &&
		buffer[2] === 0x46 &&
		buffer[3] === 0x38 &&
		(buffer[4] === 0x37 || buffer[4] === 0x39) &&
		buffer[5] === 0x61
	) {
		return { mimeType: 'image/gif', extension: '.gif' };
	}

	// WebP: RIFF....WEBP
	if (
		buffer.length >= 12 &&
		buffer[0] === 0x52 &&
		buffer[1] === 0x49 &&
		buffer[2] === 0x46 &&
		buffer[3] === 0x46 &&
		buffer[8] === 0x57 &&
		buffer[9] === 0x45 &&
		buffer[10] === 0x42 &&
		buffer[11] === 0x50
	) {
		return { mimeType: 'image/webp', extension: '.webp' };
	}

	throw new BadRequestException('Invalid or unsupported image file. Allowed formats: JPEG, PNG, WEBP, GIF (max 5MB).');
}
