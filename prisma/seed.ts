import { PrismaClient } from '@prisma/client';
import { randomUUID } from 'crypto';

const prisma = new PrismaClient();

async function main() {
  console.log('🌱 Starting database seeding...');

  // 1. Clean existing records (dependent order to avoid foreign key violations)
  console.log('   🧹 Cleaning database tables...');
  await prisma.metric.deleteMany();
  await prisma.alert.deleteMany();
  await prisma.diagnosticLog.deleteMany();
  await prisma.node.deleteMany();
  await prisma.user.deleteMany();

  // 2. Create default Admin User
  console.log('   👤 Creating mock admin user...');
  const user = await prisma.user.create({
    data: {
      email: 'admin@sentinel.local',
      username: 'admin',
      passwordHash: 'argon2_hashed_placeholder_for_auth', // Placeholder for auth skeleton
    },
  });

  // 3. Create mock servers (Nodes)
  console.log('   📡 Creating mock monitored nodes...');
  const webNode = await prisma.node.create({
    data: {
      hostname: 'prod-nginx-lb-01',
      ipAddress: '192.168.1.10',
      osType: 'Linux 6.1.0-alpine',
      status: 'online',
      lastHeartbeat: new Date(),
    },
  });

  const dbNode = await prisma.node.create({
    data: {
      hostname: 'prod-postgres-db-01',
      ipAddress: '192.168.1.20',
      osType: 'Linux 6.8.0-ubuntu',
      status: 'online',
      lastHeartbeat: new Date(),
    },
  });

  // 4. Generate historical metrics for the past 1 hour (every 10 seconds)
  console.log('   📊 Generating historical telemetry data (1 hour)...');
  const metricsData = [];
  const totalSteps = 360; // 360 steps * 10 seconds = 1 hour
  const now = new Date();

  for (let i = 0; i < totalSteps; i++) {
    const timestamp = new Date(now.getTime() - i * 10000); // 10s steps backward
    
    // Generate pseudo-random metrics matching server profiles
    metricsData.push({
      nodeId: webNode.id,
      cpuUtilization: 10 + Math.sin(i / 10) * 5 + Math.random() * 2, // 5% - 17% cpu
      memoryUtilization: 45 + Math.random() * 3, // ~45-48% ram
      networkInBytes: 150000 + Math.floor(Math.random() * 50000),
      networkOutBytes: 300000 + Math.floor(Math.random() * 100000),
      latencyMs: 12 + Math.random() * 4,
      packetLossPct: 0,
      traceId: `tr-seed-${randomUUID()}`,
      createdAt: timestamp,
    });

    metricsData.push({
      nodeId: dbNode.id,
      cpuUtilization: 25 + Math.cos(i / 5) * 15 + Math.random() * 5, // 10% - 45% cpu
      memoryUtilization: 78 + Math.random() * 2, // ~78-80% ram
      networkInBytes: 2500000 + Math.floor(Math.random() * 500000),
      networkOutBytes: 1200000 + Math.floor(Math.random() * 200000),
      latencyMs: 5 + Math.random() * 2,
      packetLossPct: 0,
      traceId: `tr-seed-${randomUUID()}`,
      createdAt: timestamp,
    });
  }

  // Batch insert metrics for performance
  console.log(`   💾 Bulk inserting ${metricsData.length} metric records...`);
  await prisma.metric.createMany({
    data: metricsData,
  });

  console.log('🌱 Seeding database complete!');
}

main()
  .catch((e) => {
    console.error('❌ Seeding failed:', e);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
