// The whole local stack with the auction houses and their invented people, to look at the screens by hand:
//   node lib/houses-demo.ts      stop it with: node lib/down.ts
import globalSetup from "../global-setup.ts";
import { DESKTOP_API_URL, SEED_FILE, WEB_URL, readJson } from "./env.ts";
import { switchHouses } from "./houses.ts";

await globalSetup();
await switchHouses(true);
type Person = { email: string; name: string };
const seed = readJson<{ admins: Record<string, Person>; employees: Record<string, Person>; adminPassword: string; employeePassword: string }>(SEED_FILE);
const line = (role: string, person: Person) => `  ${person.email.padEnd(26)}${person.name.padEnd(14)}${role}`;
const { admins, employees } = seed;
console.log(`
Dashboard        ${WEB_URL}/auction-houses   password ${seed.adminPassword}
${line("company admin", admins.super!)}
${line("manages Studio house", admins.mona!)}
${line("manages AI house, and is an employee in it", admins.omar!)}

Employee portal  ${WEB_URL}/employee   password ${seed.employeePassword}
${line("shares the annual report, a routine winner", employees.nour!)}
${line("has a ticket, a blocked task, finished work", employees.yara!)}
${line("free to bid", employees.karim!)}
${line("two strikes", employees.salma!)}
${line("banned from bidding", employees.tarek!)}
${line("accepts work before the manager", employees.huda!)}
${line("the manager's own employee account", employees.omar!)}
${line("manages Studio house from here, without a dashboard account", employees.laila!)}

Tracker          the same employees; its server is ${DESKTOP_API_URL}
Stop everything  node lib/down.ts
`);
setTimeout(() => process.exit(0), 100);
