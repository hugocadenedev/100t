import { PrismaClient } from "@prisma/client";

const globalForPrisma = globalThis as unknown as {
  prisma?: ReturnType<typeof createPrismaClient>;
};

function createPrismaClient() {
  // Le hash du mot de passe n'est jamais renvoyé par défaut : il ne peut donc pas finir
  // sérialisé vers un composant client. La connexion le redemande explicitement (omit: false).
  return new PrismaClient({
    omit: {
      user: { passwordHash: true },
    },
  });
}

export const prisma = globalForPrisma.prisma ?? createPrismaClient();

if (process.env.NODE_ENV !== "production") {
  globalForPrisma.prisma = prisma;
}
