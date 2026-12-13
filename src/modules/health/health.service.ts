import { Injectable } from '@nestjs/common';
import { PingRequest } from './dto/ping-request.dto';
import { PingResponse } from './dto/ping-response.dto';

/**
 * Provides lightweight liveness probe responses for health monitoring.
 */
@Injectable()
export class HealthService {
	handlePingRequest({ message }: PingRequest): PingResponse {
		return { message: message! };
	}
}
