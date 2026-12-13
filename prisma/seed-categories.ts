import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from './generated/client';

const adapter = new PrismaPg({ connectionString: process.env.DATABASE_URL });
const prisma = new PrismaClient({ adapter });

export async function seedEventCategories(): Promise<void> {
	const defaultCategories = [
		{ id: 'cat_accident_01', value: 'accident' },
		{ id: 'cat_traffic_02', value: 'traffic_jam' },
		{ id: 'cat_police_03', value: 'police' },
		{ id: 'cat_hazard_04', value: 'hazard' },
		{ id: 'cat_closure_05', value: 'closure' },
		{ id: 'cat_other_06', value: 'other' },
	];

	for (const categoryData of defaultCategories) {
		const category = await prisma.eventCategory.upsert({
			where: { value: categoryData.value },
			update: {},
			create: {
				id: categoryData.id,
				value: categoryData.value,
			},
		});
		console.log(`✅ EventCategory ready: ${category.value} (${category.id})`);
	}
}

export async function disconnectSeedDatabase(): Promise<void> {
	await prisma.$disconnect();
}
