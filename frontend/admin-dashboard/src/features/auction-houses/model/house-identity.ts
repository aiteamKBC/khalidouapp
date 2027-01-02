import type { HouseBadge } from "./types.ts";

// Match both saved team names and bilingual house titles. Never use order or
// a colour as the identity. Both can change when another house is added.
const identities = {
  design: ["creative design", "التصميم الإبداعي", "التصميم الابداعي"],
  ai: ["ai", "artificial intelligence", "الذكاء الاصطناعي"],
  curriculum: ["curriculum development", "currriculum development", "تطوير المناهج"],
  quality: ["quality", "quality assurance", "الجودة", "ضمان الجودة"],
  enrollment: ["enrollment", "enrolment", "التسجيل", "القبول والتسجيل"],
  accounting: ["accountant", "accounting", "المحاسبة", "الحسابات"],
  analysis: ["business analysis", "تحليل الأعمال", "تحليل الاعمال"],
  coaching: ["coaches", "coaching", "المدربين", "المدربون"],
  hr: ["hr", "human resources", "الموارد البشرية"],
  sales: ["sales", "المبيعات"],
  engagement: ["engagement", "التفاعل", "المشاركة"],
  marketing: ["marketing", "التسويق"],
};

export type Identity = "general" | keyof typeof identities;

const names = new Map<string, Identity>();
for (const key of Object.keys(identities) as (keyof typeof identities)[]) {
  for (const name of identities[key]) names.set(name, key);
}

function match(name: string) {
  if (!name) return undefined;
  return names.get(
    name
      .toLowerCase()
      .trim()
      .replace(/\s+/g, " ")
      .replace(/^فريق | team$/g, ""),
  );
}

export function houseIdentity(
  house: Pick<HouseBadge, "name" | "teams" | "everyone">,
): Identity | undefined {
  if (house.everyone) return "general";
  // Keep the existing quartered shield for partnerships and the assigned
  // heraldry for houses without a commissioned illustration.
  if (house.teams.length !== 1) return undefined;
  return match(house.teams[0].name) ?? match(house.name.en) ?? match(house.name.ar);
}
