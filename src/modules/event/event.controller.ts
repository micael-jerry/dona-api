import {
	Body,
	Controller,
	Delete,
	Get,
	HttpCode,
	HttpStatus,
	Param,
	Patch,
	Post,
	Query,
	UploadedFile,
	UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { ApiBearerAuth, ApiBody, ApiConsumes, ApiOperation, ApiParam, ApiResponse, ApiTags } from '@nestjs/swagger';
import 'multer';
import { ApiCommonHttpErrorDecorator } from '../../common/decorators/api-common-http-error.decorator';
import { Auth } from '../auth/decorators/auth.decorator';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { UserPayload } from '../auth/payload/user.payload';
import { AuthType } from '../auth/types/auth.type';
import { ImageFileValidationPipe } from '../bucketS3/pipes/image-file-validation.pipe';
import { MAX_IMAGE_SIZE_BYTES } from '../bucketS3/utils/image-validator.util';
import {
	CreateEventRequest,
	DeleteEventResponse,
	DonaEventResponseDto,
	EventCategoryResponseDto,
	GetEventsQueryDto,
	UpdateEventRequest,
} from './dto';
import { EventService } from './event.service';

@ApiTags('Events')
@Controller('events')
export class EventController {
	constructor(private readonly eventsService: EventService) {}

	@ApiOperation({
		summary: 'Create a new event',
		description:
			'Creates a new road event with location and category. Accepts JSON or multipart/form-data with an optional "image" file uploaded to the S3 bucket.',
	})
	@ApiBearerAuth()
	@ApiConsumes('application/json', 'multipart/form-data')
	@ApiBody({ type: CreateEventRequest })
	@ApiResponse({
		status: HttpStatus.CREATED,
		description: 'The event has been created successfully.',
		type: DonaEventResponseDto,
	})
	@ApiCommonHttpErrorDecorator()
	@Auth(AuthType.AUTHENTICATED)
	@UseInterceptors(FileInterceptor('image', { limits: { fileSize: MAX_IMAGE_SIZE_BYTES } }))
	@Post()
	create(
		@CurrentUser() { id }: UserPayload,
		@Body() createEventDto: CreateEventRequest,
		@UploadedFile(new ImageFileValidationPipe({ optional: true })) image?: Express.Multer.File,
	): Promise<DonaEventResponseDto> {
		return this.eventsService.create(id, createEventDto, image);
	}

	@ApiOperation({
		summary: 'Confirm that an event is still present (Still there)',
		description: 'Increments the confirmation count and extends the active TTL window of the event.',
	})
	@ApiBearerAuth()
	@ApiParam({ name: 'id', description: 'ID of the event to confirm' })
	@ApiResponse({
		status: HttpStatus.OK,
		description: 'The event confirmation has been recorded successfully.',
		type: DonaEventResponseDto,
	})
	@ApiResponse({
		status: HttpStatus.BAD_REQUEST,
		description: 'Event is expired or cannot be confirmed.',
	})
	@ApiResponse({
		status: HttpStatus.CONFLICT,
		description: 'User has already confirmed this event.',
	})
	@ApiResponse({
		status: HttpStatus.NOT_FOUND,
		description: 'Event not found.',
	})
	@ApiCommonHttpErrorDecorator()
	@Auth(AuthType.AUTHENTICATED)
	@HttpCode(HttpStatus.OK)
	@Post(':id/confirm')
	confirmEvent(
		@CurrentUser() { id: userId }: UserPayload,
		@Param('id') eventId: string,
	): Promise<DonaEventResponseDto> {
		return this.eventsService.confirmEvent(userId, eventId);
	}

	@ApiOperation({
		summary: 'Report that an event is resolved (No longer there)',
		description: 'Records a community resolution vote and transitions the event toward RESOLVING or EXPIRED.',
	})
	@ApiBearerAuth()
	@ApiParam({ name: 'id', description: 'ID of the event to mark as resolved' })
	@ApiResponse({
		status: HttpStatus.OK,
		description: 'The event resolution report has been recorded successfully.',
		type: DonaEventResponseDto,
	})
	@ApiResponse({
		status: HttpStatus.BAD_REQUEST,
		description: 'Event has already expired.',
	})
	@ApiResponse({
		status: HttpStatus.CONFLICT,
		description: 'User has already reported this event as resolved.',
	})
	@ApiResponse({
		status: HttpStatus.NOT_FOUND,
		description: 'Event not found.',
	})
	@ApiCommonHttpErrorDecorator()
	@Auth(AuthType.AUTHENTICATED)
	@HttpCode(HttpStatus.OK)
	@Post(':id/resolve')
	resolveEvent(
		@CurrentUser() { id: userId }: UserPayload,
		@Param('id') eventId: string,
	): Promise<DonaEventResponseDto> {
		return this.eventsService.resolveEvent(userId, eventId);
	}

	@ApiOperation({
		summary: 'List all available event categories',
		description: 'Returns predefined road incident categories and their default TTL durations.',
	})
	@ApiResponse({
		status: HttpStatus.OK,
		description: 'Event categories retrieved successfully.',
		type: [EventCategoryResponseDto],
	})
	@ApiCommonHttpErrorDecorator()
	@Auth(AuthType.PUBLIC)
	@Get('categories')
	findCategories(): Promise<EventCategoryResponseDto[]> {
		return this.eventsService.findCategories();
	}

	@ApiOperation({
		summary: 'Retrieve active events for the interactive map',
		description:
			'Fetches active events filtered optionally by bounding box, GPS radius, category, severity, and pagination. Personalized if a valid Bearer token is provided.',
	})
	@ApiResponse({
		status: HttpStatus.OK,
		description: 'List of events retrieved successfully.',
		type: [DonaEventResponseDto],
	})
	@ApiCommonHttpErrorDecorator()
	@Auth(AuthType.PUBLIC)
	@Get()
	findAll(@Query() query: GetEventsQueryDto, @CurrentUser() user?: UserPayload): Promise<DonaEventResponseDto[]> {
		return this.eventsService.findAllPersonalized(user?.id ?? null, query);
	}

	@ApiOperation({
		summary: 'Retrieve a single event by its ID',
		description: 'Retrieves complete event details, personalized if a valid Bearer token is provided.',
	})
	@ApiParam({ name: 'id', description: 'ID of the event' })
	@ApiResponse({
		status: HttpStatus.OK,
		description: 'Event retrieved successfully.',
		type: DonaEventResponseDto,
	})
	@ApiResponse({
		status: HttpStatus.NOT_FOUND,
		description: 'Event not found.',
	})
	@ApiCommonHttpErrorDecorator()
	@Auth(AuthType.PUBLIC)
	@Get(':id')
	findOne(@CurrentUser() user: UserPayload | undefined, @Param('id') id: string): Promise<DonaEventResponseDto> {
		return this.eventsService.findOnePersonalized(id, user?.id ?? null);
	}

	@ApiOperation({
		summary: 'Update an event (author or admin only)',
		description: 'Modifies fields of an existing event and optionally uploads/replaces its image in the S3 bucket.',
	})
	@ApiBearerAuth()
	@ApiConsumes('application/json', 'multipart/form-data')
	@ApiParam({ name: 'id', description: 'ID of the event' })
	@ApiBody({ type: UpdateEventRequest })
	@ApiResponse({
		status: HttpStatus.OK,
		description: 'The event has been updated successfully.',
		type: DonaEventResponseDto,
	})
	@ApiResponse({
		status: HttpStatus.FORBIDDEN,
		description: 'Insufficient permissions to update this event.',
	})
	@ApiResponse({
		status: HttpStatus.NOT_FOUND,
		description: 'Event not found.',
	})
	@ApiCommonHttpErrorDecorator()
	@Auth(AuthType.AUTHENTICATED)
	@UseInterceptors(FileInterceptor('image', { limits: { fileSize: MAX_IMAGE_SIZE_BYTES } }))
	@Patch(':id')
	update(
		@CurrentUser() user: UserPayload,
		@Param('id') id: string,
		@Body() updateEventDto: UpdateEventRequest,
		@UploadedFile(new ImageFileValidationPipe({ optional: true })) image?: Express.Multer.File,
	): Promise<DonaEventResponseDto> {
		return this.eventsService.update(user.id, id, updateEventDto, user.role, image);
	}

	@ApiOperation({
		summary: 'Upload or replace an event photo (author or admin only)',
		description:
			'Validates and uploads an incident photo to the S3 bucket, deletes any previous S3 image, and stores only the bucket URL.',
	})
	@ApiBearerAuth()
	@ApiConsumes('multipart/form-data')
	@ApiParam({ name: 'id', description: 'ID of the event' })
	@ApiBody({
		schema: {
			type: 'object',
			properties: {
				file: {
					type: 'string',
					format: 'binary',
					description: 'Incident image file (jpeg, png, webp, gif, max 5MB)',
				},
			},
			required: ['file'],
		},
	})
	@ApiResponse({
		status: HttpStatus.OK,
		description: 'Event photo uploaded and linked successfully.',
		type: DonaEventResponseDto,
	})
	@ApiCommonHttpErrorDecorator()
	@Auth(AuthType.AUTHENTICATED)
	@UseInterceptors(FileInterceptor('file', { limits: { fileSize: MAX_IMAGE_SIZE_BYTES } }))
	@Patch(':id/image')
	updateImage(
		@CurrentUser() user: UserPayload,
		@Param('id') id: string,
		@UploadedFile(new ImageFileValidationPipe()) file: Express.Multer.File,
	): Promise<DonaEventResponseDto> {
		return this.eventsService.updateImage(user.id, id, file, user.role);
	}

	@ApiOperation({
		summary: 'Remove an event photo (author or admin only)',
		description: 'Deletes the incident photo from the S3 bucket and clears the stored image URL.',
	})
	@ApiBearerAuth()
	@ApiParam({ name: 'id', description: 'ID of the event' })
	@ApiResponse({
		status: HttpStatus.OK,
		description: 'Event photo removed successfully.',
		type: DonaEventResponseDto,
	})
	@ApiCommonHttpErrorDecorator()
	@Auth(AuthType.AUTHENTICATED)
	@Delete(':id/image')
	removeImage(@CurrentUser() user: UserPayload, @Param('id') id: string): Promise<DonaEventResponseDto> {
		return this.eventsService.removeImage(user.id, id, user.role);
	}

	@ApiOperation({
		summary: 'Delete an event (author or admin only)',
		description: 'Removes an event from the map and deletes any attached S3 photo.',
	})
	@ApiBearerAuth()
	@ApiParam({ name: 'id', description: 'ID of the event' })
	@ApiResponse({
		status: HttpStatus.OK,
		description: 'The event has been deleted successfully.',
		type: DeleteEventResponse,
	})
	@ApiResponse({
		status: HttpStatus.FORBIDDEN,
		description: 'Insufficient permissions to delete this event.',
	})
	@ApiResponse({
		status: HttpStatus.NOT_FOUND,
		description: 'Event not found.',
	})
	@ApiCommonHttpErrorDecorator()
	@Auth(AuthType.AUTHENTICATED)
	@Delete(':id')
	remove(@CurrentUser() user: UserPayload, @Param('id') id: string): Promise<DeleteEventResponse> {
		return this.eventsService.remove(user.id, id, user.role);
	}
}
