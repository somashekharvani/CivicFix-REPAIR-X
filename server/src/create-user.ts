/** Creates a staff account: npm run create-user -- ADMIN you@example.org "Your Name" "a-long-password" */
import bcrypt from "bcryptjs";
import { connect, disconnect, db } from "./db.ts";

const [role, email, name, password] = process.argv.slice(2);
if (!["CITIZEN", "CONTRACTOR", "INSPECTOR", "ADMIN"].includes(role) || !email?.includes("@") || !name || (password?.length ?? 0) < 10) {
  console.log('Usage: npm run create-user -- ADMIN|INSPECTOR|CONTRACTOR email "Name" "password of 10+ characters"');
  process.exit(1);
}
await connect();
await db.user.create({ data: { role, email: email.toLowerCase(), name, passwordHash: await bcrypt.hash(password, 11) } });
console.log(`Created ${role} ${email}`);
await disconnect();
