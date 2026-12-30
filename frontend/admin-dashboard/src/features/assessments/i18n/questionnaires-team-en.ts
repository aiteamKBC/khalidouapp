// Spec 024 phase 5: team analysis strings (English).
const people = (n: number) => `${n} ${n === 1 ? "person" : "people"}`;

export const teamEn = {
  lang: "en" as "en" | "ar",
  title: "Team analysis",
  description:
    "The mix of traits and interests in a team, and its check-ins by month. No name is shown.",
  loading: "Loading team analysis…",
  updating: "Updating…",
  people,
  team: "Team",
  other: "Compare with",
  noOther: "Company only",
  month: "Month",
  company: "Whole company",
  profiles: (n: number) => `${people(n)} with a profile`,
  tooSmallTitle: (name: string) => `${name} is too small to describe`,
  tooSmall: (n: number) =>
    `A mix needs at least 3 people with a profile. This team has ${n}. A smaller group would describe single people.`,
  empty: {
    title: "No teams to describe yet",
    body: "The mix appears when people submit the profile questionnaires.",
  },
  widest: (name: string, low: string, high: string) =>
    `People differ most in ${name}: from ${low} to ${high}.`,
  groups: {
    personality: "Personality traits",
    interests: "Work interests",
    aspiration: "Career aspiration",
    orientation: "Career orientation",
  },
  mix: {
    note: "The bar runs from the lowest to the highest person. The dot is the average.",
    trait: "Trait",
    group: "Group",
    range: "Lowest to highest",
    average: "Average",
    spread: "Low, middle, high",
    count: "People",
    scale: (min: string, max: string) => `Scale ${min} to ${max}`,
  },
  checkins: {
    title: "Check-ins by month",
    note: "Average of the people who answered each month.",
    hidden: "Well-being is not shown: your account does not have that permission.",
    empty: "No check-in answers for this team yet.",
    month: "Month",
    noValue: "No answers",
  },
  reading: {
    title: "AI team summary",
    note: "Written from the team's combined figures against the team criteria. The AI receives no name and no single result.",
    strengths: "Strengths of the mix",
    gaps: "Gaps",
    watch: "What to watch",
  },
};
export type TeamStrings = typeof teamEn;
