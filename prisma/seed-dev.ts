import 'dotenv/config';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient, UserRole } from './generated/client';
import * as bcrypt from 'bcrypt';
import { disconnectSeedDatabase, seedEventCategories } from './seed-categories';

const adapter = new PrismaPg({ connectionString: process.env.DATABASE_URL });
const prisma = new PrismaClient({ adapter });

async function hashPassword(password: string): Promise<string> {
	return bcrypt.hash(password, await bcrypt.genSalt());
}

async function main() {
	if (process.env.NODE_ENV === 'prod') {
		throw new Error('Development seed is disabled when NODE_ENV=prod');
	}

	console.log('🌱 Starting development database seeding...');

	await seedEventCategories();

	const adminUser = await prisma.user.upsert({
		where: { email: 'admin@dona.app' },
		update: {
			isEmailVerified: true,
			password: await hashPassword('Admin@1234!'),
		},
		create: {
			id: 'clr72abcd000008l1abcd1234',
			email: 'admin@dona.app',
			pseudo: 'admin',
			name: 'Administrator',
			password: await hashPassword('Admin@1234!'),
			role: UserRole.ADMIN,
			avatar: 'https://api.dicebear.com/10.x/avataaars-neutral/png?seed=admin',
			isEmailVerified: true,
		},
	});
	console.log(`✅ Admin user created: ${adminUser.email} (role: ${adminUser.role})`);

	const regularUsers = [
		{
			id: 'clr72abcd000008l1abcd1235',
			email: 'alice@dona.app',
			pseudo: 'alice42',
			name: 'Alice Martin',
			password: await hashPassword('Alice@1234!'),
			role: UserRole.USER,
			avatar: 'https://api.dicebear.com/10.x/avataaars-neutral/png?seed=alice',
			isEmailVerified: true,
		},
		{
			id: 'clr72abcd000008l1abcd1236',
			email: 'bob@dona.app',
			pseudo: 'bob42',
			name: 'Bob Dupont',
			password: await hashPassword('Bob@1234!'),
			role: UserRole.USER,
			avatar: 'https://api.dicebear.com/10.x/avataaars-neutral/png?seed=bob',
			isEmailVerified: true,
		},
		{
			id: 'clr72abcd000008l1abcd1237',
			email: 'unverified@dona.app',
			pseudo: 'unverified_user',
			name: 'Unverified User',
			password: await hashPassword('Unverified@1234!'),
			role: UserRole.USER,
			avatar: 'https://api.dicebear.com/10.x/avataaars-neutral/png?seed=unverified',
			isEmailVerified: false,
		},
		{
			id: 'clr72abcd000008l1abcd1238',
			email: 'oauth@dona.app',
			pseudo: 'oauth_user',
			name: 'OAuth User',
			password: null,
			role: UserRole.USER,
			avatar: 'https://api.dicebear.com/10.x/avataaars-neutral/png?seed=oauth',
			isEmailVerified: true,
			isOAuthGoogleProvider: true,
		},
	];

	for (const userData of regularUsers) {
		const user = await prisma.user.upsert({
			where: { email: userData.email },
			update: {
				isEmailVerified: userData.isEmailVerified,
				password: userData.password,
				isOAuthGoogleProvider: userData.isOAuthGoogleProvider ?? false,
			},
			create: userData,
		});
		console.log(`✅ User created: ${user.email} (role: ${user.role})`);
	}

	console.log('🎉 Development seeding completed successfully!');
}

main()
	.then(async () => {
		await prisma.$disconnect();
		await disconnectSeedDatabase();
	})
	.catch(async (e) => {
		console.error('❌ Development seeding failed:', e);
		await prisma.$disconnect();
		await disconnectSeedDatabase();
		process.exit(1);
	});
