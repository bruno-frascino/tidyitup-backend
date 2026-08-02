import { PrismaClient } from "@prisma/client";
import bcrypt from 'bcryptjs';

const prisma = new PrismaClient();

async function main() {
  console.log('Seeding TidyItUp...');

  const house = await prisma.house.upsert({
    where: { id: 'demo-house' },
    update: {},
    create: {
      id: 'demo-house',
      name: 'The Demo House',
      members: {
        create: [
          { id: 'demo-admin', name: 'Alex (Admin)', email: 'alex@demo.com', password: await bcrypt.hash('password', 10), role: 'ADMIN', color: '#6366f1' },
          { id: 'demo-member', name: 'Sam', email: 'sam@demo.com', password: await bcrypt.hash('password', 10), role: 'MEMBER', color: '#ec4899' },
        ],
      },
    },
    include: { members: true },
  });

  const admin = house.members[0];
  const member = house.members[1];

  // Chore templates
  const templates = [
    { title: 'Vacuum living room', description: 'Vacuum carpets and rugs in the living room.', duration: 20, priority: "MEDIUM" },
    { title: 'Take out trash', description: 'Empty all bins and take trash to the curb.', duration: 10, priority: "HIGH" },
    { title: 'Clean bathroom', description: 'Scrub sink, toilet, shower, and mop the floor.', duration: 45, priority: "HIGH" },
    { title: 'Grocery shopping', description: 'Weekly grocery run.', duration: 60, priority: "MEDIUM" },
    { title: 'Water plants', description: 'Water all indoor plants.', duration: 15, priority: "LOW" },
  ];
  for (const t of templates) {
    await prisma.choreTemplate.upsert({
      where: { id: `tpl-${t.title.toLowerCase().replace(/\s+/g, '-')}` },
      update: {},
      create: { id: `tpl-${t.title.toLowerCase().replace(/\s+/g, '-')}`, ...t, houseId: house.id },
    });
  }

  // Sample tasks (upsert with stable ids so re-running the seed is safe)
  const tasks = [
    { id: 'task-trash', title: 'Take out trash', description: '', duration: 10, day: 'MONDAY', priority: 'HIGH', sortOrder: 0, assigneeId: member.id },
    { id: 'task-vacuum', title: 'Vacuum living room', description: '', duration: 20, day: 'TUESDAY', priority: 'MEDIUM', sortOrder: 0, assigneeId: admin.id },
    { id: 'task-bathroom', title: 'Clean bathroom', description: 'Upstairs bathroom', duration: 45, day: 'WEDNESDAY', priority: 'HIGH', sortOrder: 0, assigneeId: member.id },
    { id: 'task-grocery', title: 'Grocery shopping', description: '', duration: 60, day: 'SATURDAY', priority: 'MEDIUM', sortOrder: 0, assigneeId: admin.id },
    { id: 'task-plants', title: 'Water plants', description: '', duration: 15, day: 'SUNDAY', priority: 'LOW', sortOrder: 0, assigneeId: member.id },
  ];
  for (const t of tasks) {
    const { id, ...data } = t;
    await prisma.task.upsert({
      where: { id },
      update: data,
      create: { id, ...data, createdById: admin.id, houseId: house.id },
    });
  }

  console.log('Seed complete. Login with alex@demo.com / password or sam@demo.com / password');
}

main()
  .catch((e) => {
    console.error(e);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
