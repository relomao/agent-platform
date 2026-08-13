import { PrismaClient } from "@prisma/client";
import * as bcrypt from "bcryptjs";

const prisma = new PrismaClient();

async function main() {
  const email = "demo@agent.dev";
  const exists = await prisma.user.findUnique({ where: { email } });
  if (exists) {
    // eslint-disable-next-line no-console
    console.log("✓ demo 用户已存在，跳过 seed");
    return;
  }
  const passwordHash = await bcrypt.hash("agent123456", 10);
  const user = await prisma.user.create({ data: { email, name: "Demo", passwordHash } });
  const org = await prisma.organization.create({ data: { name: "Demo 组织" } });
  const ws = await prisma.workspace.create({ data: { name: "默认工作空间", organizationId: org.id } });
  await prisma.membership.create({
    data: { userId: user.id, workspaceId: ws.id, organizationId: org.id, role: "Owner" },
  });
  // eslint-disable-next-line no-console
  console.log(`✓ seeded demo@agent.dev / agent123456，workspaceId=${ws.id}`);
}

main()
  .catch((e) => {
    // eslint-disable-next-line no-console
    console.error(e);
    process.exit(1);
  })
  .finally(() => prisma.$disconnect());
