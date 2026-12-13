import 'dotenv/config';
import { disconnectSeedDatabase, seedEventCategories } from './seed-categories';

async function main() {
	console.log('🌱 Starting database seeding...');
	await seedEventCategories();
	console.log('🎉 Seeding completed successfully!');
}

main()
	.then(async () => {
		await disconnectSeedDatabase();
	})
	.catch(async (e) => {
		console.error('❌ Seeding failed:', e);
		await disconnectSeedDatabase();
		process.exit(1);
	});
