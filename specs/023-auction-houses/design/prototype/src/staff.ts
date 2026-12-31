import { OTHERS, PEOPLE, TEAM_IDS, type HouseId, type Person, type TeamId } from "./data";
import type { Text } from "./i18n";

// Invented people. The employee list is longer than the people who appear in the sample tasks.
const T = (en: string, ar: string): Text => ({ en, ar });
export type Employee = Person & { job: Text; email: string };
const JOBS: Record<string, Text> = {
  nour: T("Web designer", "تصميم الويب"), tarek: T("Machine learning engineer", "هندسة تعلّم الآلة"), salma: T("Lead product designer", "قيادة تصميم المنتجات"), ziad: T("Head of AI", "رئاسة الذكاء الاصطناعي"),
  dalia: T("Operations manager", "إدارة العمليات"), yusuf: T("Illustrator", "الرسم الرقمي"), hana: T("Programme coordinator", "تنسيق البرامج"), rami: T("Data annotator", "وسم البيانات"),
  lina: T("Icon designer", "تصميم الأيقونات"), fares: T("Senior coach", "تدريب أول"), mira: T("Content editor", "تحرير المحتوى"), adam: T("Data analyst", "تحليل البيانات"),
};
const mail = (en: string) => `${en.toLowerCase().replace(" ", ".")}@example.com`;
const more: [string, string, string, TeamId, Text][] = [
  ["layan", "Layan Darwish", "ليان درويش", "ai", T("Delivery lead", "قيادة التسليم")],
  ["rana", "Rana Kassab", "رنا كساب", "design", T("Brand designer", "تصميم الهوية")],
  ["samir", "Samir Haddad", "سمير حداد", "coaching", T("Career coach", "التدريب المهني")],
  ["omar", "Omar Daher", "عمر ضاهر", "ai", T("Scrum master", "سكرم ماستر")],
  ["basel", "Basel Nimr", "باسل نمر", "data", T("Scrum master", "سكرم ماستر")],
  ["jana", "Jana Obeid", "جنى عبيد", "content", T("Task coordinator", "تنسيق المهام")],
];
OTHERS.push(...more.map(([id, en, ar, team]) => ({ id, name: T(en, ar), team })));
export const EMPLOYEES: Employee[] = [
  ...PEOPLE.map((one) => ({ ...one, job: JOBS[one.id]!, email: mail(one.name.en) })),
  ...more.map(([id, en, ar, team, job]) => ({ id, name: T(en, ar), team, job, email: mail(en) })),
];
export const employee = (id: string) => EMPLOYEES.find((one) => one.id === id)!;

/** Team leaders as Khaliduo already knows them. A team can have several, one person can lead several teams, and a team can have none. */
export const LEADERS: Record<TeamId, string[]> = { ai: ["ziad", "layan"], design: ["salma", "rana"], coaching: ["fares", "samir"], content: ["mira", "layan"], data: [] };
export const leadersOf = (teams: TeamId[]) => {
  const found = new Map<string, TeamId[]>();
  for (const team of TEAM_IDS) if (teams.includes(team)) for (const id of LEADERS[team]) found.set(id, [...(found.get(id) ?? []), team]);
  return [...found].map(([id, leads]) => ({ id, leads }));
};

/** A dashboard sign-in. `employee` is empty until the account is linked. */
export type Account = { id: string; name: Text; email: string; role: "admin" | "manager"; houses: HouseId[]; employee?: string };
export const ACCOUNTS: Account[] = [
  { id: "a1", name: T("Omar Daher", "عمر ضاهر"), email: "omar.daher@example.com", role: "manager", houses: ["general", "coaching"] },
  { id: "a2", name: T("Reem Shami", "ريم شامي"), email: "office@example.org", role: "admin", houses: [] },
  { id: "a3", name: T("Dalia Nassar", "داليا نصار"), email: "dalia.nassar@example.com", role: "admin", houses: [], employee: "dalia" },
  { id: "a4", name: T("Ziad Khoury", "زياد خوري"), email: "ziad.khoury@example.com", role: "manager", houses: ["ai"], employee: "ziad" },
  { id: "a5", name: T("Hana Qasim", "هنا قاسم"), email: "hana@example.org", role: "manager", houses: ["general"], employee: "hana" },
  { id: "a6", name: T("Mira Toma", "ميرا توما"), email: "mira.toma@example.com", role: "manager", houses: [], employee: "mira" },
];
