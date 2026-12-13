import { ArgumentsHost, HttpStatus } from '@nestjs/common';
import { Prisma } from '../../../prisma/generated/client';
import { PrismaExceptionFilter } from './prisma-exception.filter';

interface MockResponse {
	status: (code: number) => MockResponse;
	json: (body: Record<string, unknown>) => MockResponse;
}

function createMockHost(url = '/events/123') {
	let capturedStatus: number | undefined;
	let capturedBody: Record<string, unknown> | undefined;

	const response: MockResponse = {
		status: (code: number): MockResponse => {
			capturedStatus = code;
			return response;
		},
		json: (body: Record<string, unknown>): MockResponse => {
			capturedBody = body;
			return response;
		},
	};

	const request = { url };

	const host = {
		switchToHttp: () => ({
			getResponse: (): MockResponse => response,
			getRequest: () => request,
		}),
	} as unknown as ArgumentsHost;

	return {
		host,
		getStatus: () => capturedStatus,
		getBody: () => capturedBody,
	};
}

function makePrismaError(code: string, message = 'Database error'): Prisma.PrismaClientKnownRequestError {
	return new Prisma.PrismaClientKnownRequestError(message, {
		code,
		clientVersion: '7.8.0',
	});
}

describe('PrismaExceptionFilter', () => {
	let filter: PrismaExceptionFilter;

	beforeEach(() => {
		filter = new PrismaExceptionFilter();
	});

	it('formats P2025 as standardized 404 HttpExceptionResponse without throwing', () => {
		const mock = createMockHost('/events/missing');

		expect(() => filter.catch(makePrismaError('P2025'), mock.host)).not.toThrow();
		expect(mock.getStatus()).toBe(HttpStatus.NOT_FOUND);
		expect(mock.getBody()).toMatchObject({
			status: HttpStatus.NOT_FOUND,
			type: 'NotFoundException',
			message: ['Resource not found.'],
			path: '/events/missing',
		});
		expect(mock.getBody()?.timestamp).toBeInstanceOf(Date);
	});

	it('formats P2002 as standardized 409 ConflictException response', () => {
		const mock = createMockHost('/auth/signup');

		filter.catch(makePrismaError('P2002'), mock.host);

		expect(mock.getStatus()).toBe(HttpStatus.CONFLICT);
		expect(mock.getBody()).toMatchObject({
			status: HttpStatus.CONFLICT,
			type: 'ConflictException',
			message: ['Unique constraint failed on the field(s).'],
			path: '/auth/signup',
		});
	});

	it('formats P2003 as standardized 400 BadRequestException response', () => {
		const mock = createMockHost('/events');

		filter.catch(makePrismaError('P2003'), mock.host);

		expect(mock.getStatus()).toBe(HttpStatus.BAD_REQUEST);
		expect(mock.getBody()).toMatchObject({
			status: HttpStatus.BAD_REQUEST,
			type: 'BadRequestException',
			message: ['Foreign key constraint failed on the field.'],
			path: '/events',
		});
	});

	it('formats unknown Prisma codes as safe 500 InternalServerErrorException without leaking raw SQL', () => {
		const mock = createMockHost('/events');

		filter.catch(makePrismaError('P9999', 'SELECT * FROM secret_internal_table'), mock.host);

		expect(mock.getStatus()).toBe(HttpStatus.INTERNAL_SERVER_ERROR);
		expect(mock.getBody()).toMatchObject({
			status: HttpStatus.INTERNAL_SERVER_ERROR,
			type: 'InternalServerErrorException',
			message: ['An unexpected database error occurred.'],
			path: '/events',
		});
	});
});
