import { BadRequestException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { BucketS3Service } from './bucketS3.service';

// Minimal valid magic-byte headers for image formats
const VALID_PNG_BUFFER = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d]);
const VALID_JPEG_BUFFER = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01]);
const SPOOFED_HTML_BUFFER = Buffer.from('<html><script>alert(1)</script></html>', 'utf-8');

describe('BucketS3Service', () => {
	let service: BucketS3Service;
	let mockSend: jest.Mock;

	beforeEach(() => {
		const configMap: Record<string, string> = {
			'app.bucketS3.region': 'eu-west-1',
			'app.bucketS3.endpoint': 'https://proj.supabase.co/storage/v1/s3',
			'app.bucketS3.accessKeyId': 'test-access-key',
			'app.bucketS3.secretAccessKey': 'test-secret-key',
			'app.bucketS3.bucketName': 'dona',
		};

		const configService = {
			getOrThrow: jest.fn((key: string) => configMap[key]),
			get: jest.fn((key: string) => configMap[key]),
		} as unknown as ConfigService;

		service = new BucketS3Service(configService);
		mockSend = jest.fn().mockResolvedValue({});
		(service as unknown as { s3Client: { send: jest.Mock } }).s3Client = { send: mockSend };
	});

	it('rejects spoofed non-image binary buffers even when mimetype claims image/png', async () => {
		await expect(
			service.uploadImage(
				{
					buffer: SPOOFED_HTML_BUFFER,
					mimetype: 'image/png',
					originalname: 'malicious.png',
				},
				'events',
			),
		).rejects.toThrow(BadRequestException);

		expect(mockSend).not.toHaveBeenCalled();
	});

	it('uploads a valid PNG buffer using canonical .png extension and returns public bucket URL', async () => {
		const publicUrl = await service.uploadImage(
			{
				buffer: VALID_PNG_BUFFER,
				mimetype: 'application/octet-stream',
				originalname: 'camera_capture.weirdext',
			},
			'events',
		);

		expect(mockSend).toHaveBeenCalledTimes(1);
		expect(publicUrl).toMatch(
			/^https:\/\/proj\.supabase\.co\/storage\/v1\/object\/public\/dona\/events\/[0-9a-f-]+\.png$/,
		);
	});

	it('identifies managed S3 URLs vs external URLs safely without throwing on malformed strings', () => {
		expect(service.isManagedUrl('https://proj.supabase.co/storage/v1/object/public/dona/avatars/abc-123.jpg')).toBe(
			true,
		);
		expect(service.isManagedUrl('https://api.dicebear.com/10.x/avataaars-neutral/png?seed=alice')).toBe(false);
		expect(service.isManagedUrl('not-a-valid-url')).toBe(false);
		expect(service.isManagedUrl(null)).toBe(false);
	});

	it('reports managed S3 deletion failures instead of silently succeeding', async () => {
		mockSend.mockRejectedValueOnce(new Error('S3 unavailable'));

		await expect(
			service.deleteFileIfManaged('https://proj.supabase.co/storage/v1/object/public/dona/avatars/old-avatar.jpg'),
		).rejects.toThrow('S3 unavailable');
	});

	it('uploads a replacement without deleting the previous managed object', async () => {
		const oldManagedUrl = 'https://proj.supabase.co/storage/v1/object/public/dona/events/old-photo.jpg';

		const newUrl = await service.replaceImage(
			{
				buffer: VALID_JPEG_BUFFER,
				mimetype: 'image/jpeg',
				originalname: 'incident.jpg',
			},
			'events',
			oldManagedUrl,
		);

		expect(newUrl).toMatch(/\/object\/public\/dona\/events\/[0-9a-f-]+\.jpg$/);
		expect(mockSend).toHaveBeenCalledTimes(1);
	});

	it('removeImage ignores external URLs and deletes managed URLs', async () => {
		await service.removeImage('https://lh3.googleusercontent.com/a/external-google-avatar');
		expect(mockSend).not.toHaveBeenCalled();

		await service.removeImage(
			'https://proj.supabase.co/storage/v1/object/public/dona/events/old-photo.jpg',
		);
		expect(mockSend).toHaveBeenCalledTimes(1);
	});
});
