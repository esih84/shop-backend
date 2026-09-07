import { NestFactory } from "@nestjs/core";
import { AppModule } from "../app.module";
import { getDataSourceToken } from "@nestjs/typeorm";
import { DataSource } from "typeorm";
import { User } from "../modules/users/entities/user.entity";
import { Role } from "../common/decorators/roles.decorator";
import { hashPassword } from "../common/utils/password";

/**
 * Development convenience seed: creates the admin account used to sign in to the
 * dashboard. Idempotent.
 *
 * Reference data the app needs in order to function (loyalty tiers, the built-in
 * cancellation reasons) is deliberately NOT here — it lives in
 * src/database/migrations so production gets it deterministically. Run the
 * migrations first, then this.
 */
const ADMIN_PHONE = "09330581953";

/** Starting password for the seeded admin — the dashboard signs in with a
 *  password, so an admin without one cannot get in. Same source as the
 *  AddUserPassword migration uses for admins that predate the column. */
const ADMIN_PASSWORD = process.env.ADMIN_DEFAULT_PASSWORD || "Admin@1234";

async function seed() {
  const app = await NestFactory.createApplicationContext(AppModule);
  const dataSource = app.get<DataSource>(getDataSourceToken());

  const userRepo = dataSource.getRepository(User);
  const existing = await userRepo.findOne({
    where: { phone: ADMIN_PHONE },
    select: { id: true, role: true, password: true },
  });
  if (!existing) {
    await userRepo.save({
      phone: ADMIN_PHONE,
      firstName: "Admin",
      lastName: "User",
      role: Role.ADMIN,
      isActive: true,
      referralCode: "ADMIN0000",
      password: await hashPassword(ADMIN_PASSWORD),
    });
    console.log(`✔ Admin user seeded (phone: ${ADMIN_PHONE})`);
  } else {
    if (existing.role !== Role.ADMIN) {
      existing.role = Role.ADMIN;
      console.log(`✔ Existing user ${ADMIN_PHONE} promoted to admin`);
    }
    // Never overwrite a password the admin has already chosen.
    if (!existing.password) {
      existing.password = await hashPassword(ADMIN_PASSWORD);
      console.log(`✔ Starting password set for ${ADMIN_PHONE}`);
    }
    await userRepo.save(existing);
    console.log(`• Admin ${ADMIN_PHONE} already exists`);
  }

  await app.close();
  console.log("Seeding complete.");
}

seed().catch((err) => {
  console.error(err);
  process.exit(1);
});
