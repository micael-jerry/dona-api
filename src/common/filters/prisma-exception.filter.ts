import { ArgumentsHost, Catch, ExceptionFilter, HttpStatus, Logger } from '@nestjs/common';
import { Request, Response } from 'express';
import { Prisma } from '../../../prisma/generated/client';
import { HttpExceptionResponse } from '../dto/http-exception-response.dto';

interface MappedPrismaError {
	status: HttpStatus;
	type: string;
	message: string;
}

/**
 * Translates known Prisma ORM errors (not found, unique violation, foreign key) into standardized HTTP responses
 * without leaking internal SQL details to API consumers.
 */
@Catch(Prisma.PrismaClientKnownRequestError)
export class PrismaExceptionFilter implements ExceptionFilter {
	private readonly logger = new Logger(PrismaExceptionFilter.name);

	catch(exception: Prisma.PrismaClientKnownRequestError, host: ArgumentsHost): void {
		const ctx = host.switchToHttp();
		const response = ctx.getResponse<Response>();
		const request = ctx.getRequest<Request>();

		const mapped = this.mapErrorCode(exception);
		const body: HttpExceptionResponse = {
			status: mapped.status,
			type: mapped.type,
			message: [mapped.message],
			timestamp: new Date(),
			path: request.url,
		};

		response.status(mapped.status).json(body);
	}

	private mapErrorCode(exception: Prisma.PrismaClientKnownRequestError): MappedPrismaError {
		switch (exception.code) {
			case 'P2025':
				return {
					status: HttpStatus.NOT_FOUND,
					type: 'NotFoundException',
					message: 'Resource not found.',
				};
			case 'P2002':
				return {
					status: HttpStatus.CONFLICT,
					type: 'ConflictException',
					message: 'Unique constraint failed on the field(s).',
				};
			case 'P2016':
				return {
					status: HttpStatus.BAD_REQUEST,
					type: 'BadRequestException',
					message: 'Query interpretation error.',
				};
			case 'P2003':
				return {
					status: HttpStatus.BAD_REQUEST,
					type: 'BadRequestException',
					message: 'Foreign key constraint failed on the field.',
				};
			default:
				this.logger.error(`Unhandled Prisma error [${exception.code}]: ${exception.message}`);
				return {
					status: HttpStatus.INTERNAL_SERVER_ERROR,
					type: 'InternalServerErrorException',
					message: 'An unexpected database error occurred.',
				};
		}
	}
}
