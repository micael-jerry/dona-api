import { INestApplication, ValidationPipe } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { NestFactory } from '@nestjs/core';
import { DocumentBuilder, OpenAPIObject, SwaggerModule } from '@nestjs/swagger';
import { AppModule } from './app.module';
import { HttpExceptionFilter } from './common/filters/http-exception.filter';
import { PrismaExceptionFilter } from './common/filters/prisma-exception.filter';
import { applySecurityHeaders, buildCorsOptions } from './common/security/http-security';
import { NodeEnv } from './config/app';
import { SwaggerConfig } from './config/swagger';

/**
 * Registers the OpenAPI / Swagger UI at `/swagger` and raw specification at `/swagger/json`.
 */
function docBuilder(app: INestApplication, conf: SwaggerConfig) {
	const documentObject = new DocumentBuilder()
		.setTitle(conf.title)
		.setDescription(conf.description)
		.setVersion(conf.version)
		.addBearerAuth()
		.build();

	const document: OpenAPIObject = SwaggerModule.createDocument(app, documentObject, {
		operationIdFactory: (controllerKey: string, methodKey: string): string => methodKey,
	});
	SwaggerModule.setup('swagger', app, document, {
		jsonDocumentUrl: 'swagger/json',
	});
}

/**
 * Bootstraps the NestJS HTTP server with security headers, strict CORS, validation, and exception filters.
 */
async function run() {
	const app = await NestFactory.create<INestApplication>(AppModule);
	const configService = app.get(ConfigService);
	const port: number = configService.getOrThrow<number>('app.port');
	const env: NodeEnv = configService.getOrThrow<NodeEnv>('app.env');
	const uiUrl: string = configService.getOrThrow<string>('app.uiUrl');
	const corsOrigins: string = configService.get<string>('app.corsOrigins') ?? '';
	const swaggerConfig: SwaggerConfig = configService.getOrThrow<SwaggerConfig>('swagger');
	const trustedProxies = configService.get<string>('app.trustedProxies');

	if (trustedProxies) {
		const expressInstance = app.getHttpAdapter().getInstance() as {
			set?: (setting: string, value: string) => void;
		};
		expressInstance.set?.('trust proxy', trustedProxies);
	}

	const validationPipe: ValidationPipe = new ValidationPipe({
		transform: true,
		whitelist: true,
		forbidNonWhitelisted: true,
	});
	const httpExceptionFilter = new HttpExceptionFilter();
	const prismaExceptionFilter = new PrismaExceptionFilter();

	applySecurityHeaders(app, env);
	app.enableCors(buildCorsOptions(env, uiUrl, corsOrigins));
	app.useGlobalPipes(validationPipe);
	app.useGlobalFilters(httpExceptionFilter, prismaExceptionFilter);

	docBuilder(app, swaggerConfig);
	await app.listen(port);

	console.info(`API is running on: ${await app.getUrl()}`);
}

void run();
