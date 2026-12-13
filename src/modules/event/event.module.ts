import { Module } from '@nestjs/common';
import { DbModule } from '../../db/db.module';
import { BucketS3Module } from '../bucketS3/bucketS3.module';
import { EventController } from './event.controller';
import { EventRepository } from './event.repository';
import { EventService } from './event.service';

@Module({
	imports: [DbModule, BucketS3Module],
	controllers: [EventController],
	providers: [EventRepository, EventService],
	exports: [EventRepository, EventService],
})
export class EventModule {}
