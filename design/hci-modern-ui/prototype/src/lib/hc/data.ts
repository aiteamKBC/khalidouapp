// Deterministic fictional sample data for the design preview.
// Nothing here describes a real person, a reviewed questionnaire or a real device.
import p1 from "@/assets/avatars/person-01.jpg.asset.json";
import p2 from "@/assets/avatars/person-02.jpg.asset.json";
import p3 from "@/assets/avatars/person-03.jpg.asset.json";
import p4 from "@/assets/avatars/person-04.jpg.asset.json";
import p5 from "@/assets/avatars/person-05.jpg.asset.json";
import p6 from "@/assets/avatars/person-06.jpg.asset.json";
import p7 from "@/assets/avatars/person-07.jpg.asset.json";
import p8 from "@/assets/avatars/person-08.jpg.asset.json";
import p9 from "@/assets/avatars/person-09.jpg.asset.json";
import type {
  Assessment,
  Assignment,
  AssignmentState,
  Department,
  DepartmentId,
  DimensionResult,
  Employee,
  HcState,
  ModuleId,
  Section,
} from "./types";

/** Fixed demo date so every derived number is reproducible. */
export const DEMO_TODAY = "2026-12-09";

export const MODULES: { id: ModuleId; name: string }[] = [
  { id: "M1", name: "Employee profiling" },
  { id: "M2", name: "Psychological development" },
  { id: "M3", name: "Career development" },
  { id: "M4", name: "Organisational health" },
  { id: "M5", name: "HR effectiveness" },
];

export const DEPARTMENTS: Department[] = [
  { id: "ai", name: "AI Team", technical: true },
  { id: "people", name: "People Operations", technical: false },
  { id: "finance", name: "Finance", technical: false },
  { id: "marketing", name: "Marketing", technical: false },
  { id: "support", name: "Customer Support", technical: false },
];

const ALL_DEPARTMENTS: DepartmentId[] = ["ai", "people", "finance", "marketing", "support"];

function emp(
  id: string,
  name: string,
  jobTitle: string,
  departmentId: DepartmentId,
  joinedOn: string,
  extra: Partial<Employee> = {},
): Employee {
  return {
    id,
    name,
    jobTitle,
    departmentId,
    employmentStatus: "active",
    joinedOn,
    endedOn: null,
    team: "",
    manager: null,
    schedule: "Mon to Fri, 09:00 to 18:00",
    photoUrl: null,
    specialization: null,
    stack: null,
    level: null,
    tracker: null,
    pilot: false,
    previewCreated: false,
    ...extra,
  };
}

const EMPLOYEES: Employee[] = [
  emp("e01", "Amara Lindqvist", "Senior Backend Engineer", "ai", "2023-03-13", {
    photoUrl: p1.url,
    team: "Platform",
    manager: "Leila Hartmann",
    specialization: "Backend",
    stack: "Python",
    level: "Senior",
    tracker: { scheduledWeekMinutes: 2400, trackedWeekMinutes: 1105, lastObservedAt: "14:42" },
  }),
  emp("e02", "Tobias Renner", "Machine Learning Engineer", "ai", "2024-01-08", {
    photoUrl: p2.url,
    team: "Models",
    manager: "Amara Lindqvist",
    specialization: "Machine learning",
    stack: "Python",
    level: "Mid",
    tracker: { scheduledWeekMinutes: 2400, trackedWeekMinutes: 1162, lastObservedAt: "14:39" },
  }),
  emp("e03", "Priya Okafor-Lang", "Frontend Engineer", "ai", "2024-09-02", {
    photoUrl: p3.url,
    team: "Product",
    manager: "Amara Lindqvist",
    specialization: "Frontend",
    stack: "TypeScript",
    level: "Mid",
    tracker: { scheduledWeekMinutes: 2400, trackedWeekMinutes: 1048, lastObservedAt: "14:44" },
  }),
  emp("e04", "Jonas Vellacourt", "Junior Developer", "ai", "2026-08-17", {
    photoUrl: p4.url,
    team: "Product",
    manager: "Amara Lindqvist",
    level: "Junior",
  }),
  emp("e05", "Leila Hartmann", "People Operations Lead", "people", "2022-05-09", {
    photoUrl: p5.url,
    team: "People",
    tracker: { scheduledWeekMinutes: 2400, trackedWeekMinutes: 1130, lastObservedAt: "14:40" },
  }),
  emp("e06", "Marcus Oyelaran", "HR Coordinator", "people", "2025-02-03", {
    photoUrl: p6.url,
    team: "People",
    manager: "Leila Hartmann",
    tracker: { scheduledWeekMinutes: 2400, trackedWeekMinutes: 1094, lastObservedAt: "14:37" },
  }),
  emp("e07", "Sofia Brandt", "Finance Manager", "finance", "2021-11-01", {
    photoUrl: p7.url,
    team: "Finance",
    tracker: { scheduledWeekMinutes: 2400, trackedWeekMinutes: 1176, lastObservedAt: "14:43" },
  }),
  emp("e08", "Daniel Kovacs", "Accounts Analyst", "finance", "2025-06-16", {
    photoUrl: p8.url,
    employmentStatus: "on_leave",
    team: "Finance",
    manager: "Sofia Brandt",
  }),
  emp("e09", "Hana Whitlock", "Marketing Specialist", "marketing", "2024-04-22", {
    photoUrl: p9.url,
    team: "Brand",
    schedule: "Mon to Thu, 09:00 to 18:00",
    tracker: { scheduledWeekMinutes: 1920, trackedWeekMinutes: 1010, lastObservedAt: "14:41" },
  }),
  emp("e10", "Ravi Castellanos", "Content Designer", "marketing", "2026-02-09", {
    team: "Brand",
    manager: "Hana Whitlock",
    tracker: { scheduledWeekMinutes: 2400, trackedWeekMinutes: 1088, lastObservedAt: "14:36" },
  }),
  emp("e11", "Elena Marchetti", "Support Team Lead", "support", "2023-07-24", {
    team: "Support",
    schedule: "Tue to Sat, 10:00 to 19:00",
    tracker: { scheduledWeekMinutes: 2400, trackedWeekMinutes: 842, lastObservedAt: "14:45" },
  }),
  emp("e12", "Noah Fenwick", "Support Agent", "support", "2025-10-06", {
    team: "Support",
    manager: "Elena Marchetti",
    schedule: "Tue to Sat, 10:00 to 19:00",
  }),
  emp("e13", "Irene Solberg", "QA Engineer", "ai", "2022-02-14", {
    employmentStatus: "former",
    endedOn: "2026-09-30",
    team: "Product",
    manager: "Amara Lindqvist",
    specialization: "Quality assurance",
    level: "Mid",
  }),
];

const AGREEMENT = ["Strongly disagree", "Disagree", "Neither", "Agree", "Strongly agree"];

function q(id: string, text: string, options: string[] = AGREEMENT) {
  return { id, text, options: [...options] };
}

function v1(sections: Section[], state: "in_use" | "draft" = "in_use") {
  return [{ version: 1, state, sections }];
}

const ASSESSMENTS: Assessment[] = [
  {
    id: "a1",
    name: "Technical skills profile",
    moduleId: "M1",
    type: "exam",
    status: "active",
    purpose:
      "A short objective check of everyday software practice for the AI Team. The questions shown are layout examples only.",
    durationMinutes: 20,
    audience: {
      kind: "technical",
      departmentIds: ["ai"],
      specialization: null,
      stack: null,
      level: null,
    },
    illustrativeThresholdPercent: 70,
    dimensions: [],
    versions: v1([
      {
        id: "s1",
        title: "Working practice",
        questions: [
          q("q1", "Example question: what is version control mainly used for?", [
            "Tracking changes to files over time",
            "Making a screen brighter",
            "Sending calendar invites",
          ]),
          q("q2", "Example question: what is the purpose of a code review?", [
            "A colleague checks a change before it is merged",
            "A printer checks its ink level",
            "A meeting room is booked",
          ]),
        ],
      },
      {
        id: "s2",
        title: "Testing",
        questions: [
          q("q3", "Example question: what does an automated test do?", [
            "Runs code and checks the result",
            "Renames a folder",
            "Changes the office temperature",
          ]),
        ],
      },
    ]),
  },
  {
    id: "a2",
    name: "Workplace profile questionnaire",
    moduleId: "M1",
    type: "survey",
    status: "active",
    purpose:
      "Collects a general working-style profile for every department. Statements shown are neutral layout examples.",
    durationMinutes: 10,
    audience: {
      kind: "general",
      departmentIds: ALL_DEPARTMENTS,
      specialization: null,
      stack: null,
      level: null,
    },
    illustrativeThresholdPercent: null,
    dimensions: ["Structure", "Collaboration", "Autonomy"],
    versions: v1([
      {
        id: "s1",
        title: "Ways of working",
        questions: [
          q("q1", "Example statement: I prefer to plan my week in advance."),
          q("q2", "Example statement: I like working on tasks together with others."),
        ],
      },
    ]),
  },
  {
    id: "a3",
    name: "Development reflection",
    moduleId: "M2",
    type: "survey",
    status: "active",
    purpose:
      "A reflective survey with separate dimensions and no pass or fail. Statements shown are neutral layout examples.",
    durationMinutes: 12,
    audience: {
      kind: "general",
      departmentIds: ALL_DEPARTMENTS,
      specialization: null,
      stack: null,
      level: null,
    },
    illustrativeThresholdPercent: null,
    dimensions: ["Focus", "Support", "Growth"],
    versions: v1([
      {
        id: "s1",
        title: "Day to day",
        questions: [
          q("q1", "Example statement: I can concentrate on my work most days."),
          q("q2", "Example statement: I know who to ask when I need help."),
        ],
      },
      {
        id: "s2",
        title: "Looking ahead",
        questions: [q("q3", "Example statement: I am learning new things in my role.")],
      },
    ]),
  },
  {
    id: "a4",
    name: "Career interests survey",
    moduleId: "M3",
    type: "survey",
    status: "active",
    purpose:
      "Captures the directions an employee would like to explore. Statements shown are neutral layout examples.",
    durationMinutes: 8,
    audience: {
      kind: "general",
      departmentIds: ALL_DEPARTMENTS,
      specialization: null,
      stack: null,
      level: null,
    },
    illustrativeThresholdPercent: null,
    dimensions: ["Specialist path", "Leadership path"],
    versions: v1([
      {
        id: "s1",
        title: "Interests",
        questions: [
          q("q1", "Example statement: I would like to deepen my current specialism."),
          q("q2", "Example statement: I would like to lead a team in future."),
        ],
      },
    ]),
  },
  {
    id: "a5",
    name: "Organisational health pulse",
    moduleId: "M4",
    type: "survey",
    status: "active",
    purpose:
      "A short pulse on how the organisation is working. Statements shown are neutral layout examples.",
    durationMinutes: 6,
    audience: {
      kind: "general",
      departmentIds: ALL_DEPARTMENTS,
      specialization: null,
      stack: null,
      level: null,
    },
    illustrativeThresholdPercent: null,
    dimensions: ["Clarity", "Collaboration", "Workload"],
    versions: v1([
      {
        id: "s1",
        title: "Pulse",
        questions: [
          q("q1", "Example statement: I understand this quarter's priorities."),
          q("q2", "Example statement: Teams share information when I need it."),
          q("q3", "Example statement: My workload is manageable."),
        ],
      },
    ]),
  },
  {
    id: "a6",
    name: "HR policy knowledge check",
    moduleId: "M5",
    type: "exam",
    status: "active",
    purpose:
      "A general objective check on where to find HR policies. The questions shown are layout examples only.",
    durationMinutes: 10,
    audience: {
      kind: "general",
      departmentIds: ALL_DEPARTMENTS,
      specialization: null,
      stack: null,
      level: null,
    },
    illustrativeThresholdPercent: 60,
    dimensions: [],
    versions: v1([
      {
        id: "s1",
        title: "Finding information",
        questions: [
          q("q1", "Example question: where would you look for the leave policy?", [
            "The HR handbook",
            "The lunch menu",
            "The printer manual",
          ]),
          q("q2", "Example question: who approves a holiday request?", [
            "Your line manager",
            "The newest colleague",
            "Nobody",
          ]),
        ],
      },
    ]),
  },
  {
    id: "a7",
    name: "Backend readiness check",
    moduleId: "M3",
    type: "exam",
    status: "draft",
    purpose:
      "A draft technical exam for AI Team members whose recorded specialization is Backend. Not yet in use.",
    durationMinutes: 25,
    audience: {
      kind: "technical",
      departmentIds: ["ai"],
      specialization: "Backend",
      stack: "Python",
      level: "Senior",
    },
    illustrativeThresholdPercent: 70,
    dimensions: [],
    versions: v1(
      [
        {
          id: "s1",
          title: "Services",
          questions: [
            q("q1", "Example question: what does an API endpoint return?", [
              "A response to a request",
              "A paper receipt",
              "A desk booking",
            ]),
          ],
        },
      ],
      "draft",
    ),
  },
];

function dims(assessmentId: string, values: number[]): DimensionResult[] {
  const names = ASSESSMENTS.find((a) => a.id === assessmentId)?.dimensions ?? [];
  return names.map((name, i) => ({ name, value: values[i] ?? 3 }));
}

let seq = 0;
function asg(
  employeeId: string,
  assessmentId: string,
  assignedOn: string,
  dueOn: string,
  state: AssignmentState,
  completedOn: string | null = null,
  result: { score?: number; dims?: number[] } = {},
): Assignment {
  seq += 1;
  return {
    id: `g${String(seq).padStart(2, "0")}`,
    employeeId,
    assessmentId,
    version: 1,
    assignedOn,
    startOn: assignedOn,
    dueOn,
    state,
    completedOn,
    scorePercent: result.score ?? null,
    dimensionResults: result.dims ? dims(assessmentId, result.dims) : null,
    previewCreated: false,
    mode: null,
    instructions: null,
  };
}

/** Optional demonstration records. Loaded only by the explicit action in Settings. */
export function buildExampleAssignments(): Assignment[] {
  seq = 0;
  return [
    // a1 Technical skills profile (exam, AI Team)
    asg("e01", "a1", "2026-11-09", "2026-11-23", "completed", "2026-11-18", { score: 86 }),
    asg("e02", "a1", "2026-11-09", "2026-11-23", "completed", "2026-11-20", { score: 64 }),
    asg("e03", "a1", "2026-11-28", "2026-12-12", "in_progress"),
    asg("e04", "a1", "2026-11-21", "2026-12-05", "not_started"),
    asg("e13", "a1", "2026-09-01", "2026-09-15", "completed", "2026-09-10", { score: 78 }),
    // a2 Workplace profile questionnaire (survey)
    asg("e01", "a2", "2026-11-02", "2026-11-16", "completed", "2026-11-10", { dims: [4, 3, 5] }),
    asg("e05", "a2", "2026-11-02", "2026-11-16", "completed", "2026-11-11", { dims: [5, 4, 3] }),
    asg("e07", "a2", "2026-11-02", "2026-11-16", "completed", "2026-11-12", { dims: [4, 2, 4] }),
    asg("e09", "a2", "2026-12-01", "2026-12-15", "in_progress"),
    asg("e11", "a2", "2026-12-01", "2026-12-15", "not_started"),
    asg("e06", "a2", "2026-11-02", "2026-11-16", "completed", "2026-11-14"),
    // a3 Development reflection (survey)
    asg("e01", "a3", "2026-11-16", "2026-11-30", "completed", "2026-11-25", { dims: [4, 4, 3] }),
    asg("e02", "a3", "2026-11-27", "2026-12-11", "in_progress"),
    asg("e05", "a3", "2026-11-16", "2026-11-30", "completed", "2026-11-26", { dims: [3, 5, 4] }),
    asg("e08", "a3", "2026-11-18", "2026-12-02", "not_started"),
    asg("e10", "a3", "2026-11-16", "2026-11-30", "completed", "2026-11-28"),
    // a4 Career interests survey
    asg("e03", "a4", "2026-11-20", "2026-12-04", "completed", "2026-12-01", { dims: [5, 2] }),
    asg("e06", "a4", "2026-12-04", "2026-12-18", "not_started"),
    asg("e09", "a4", "2026-11-20", "2026-12-04", "completed", "2026-12-02", { dims: [3, 4] }),
    asg("e01", "a4", "2026-12-02", "2026-12-16", "in_progress"),
    // a5 Organisational health pulse (survey)
    asg("e01", "a5", "2026-12-05", "2026-12-19", "not_started"),
    asg("e05", "a5", "2026-11-24", "2026-12-08", "completed", "2026-12-03", { dims: [4, 4, 3] }),
    asg("e07", "a5", "2026-11-24", "2026-12-08", "in_progress"),
    asg("e11", "a5", "2026-11-24", "2026-12-08", "completed", "2026-12-04", { dims: [3, 4, 2] }),
    asg("e02", "a5", "2026-11-24", "2026-12-08", "completed", "2026-12-04", { dims: [5, 3, 4] }),
    asg("e10", "a5", "2026-12-05", "2026-12-19", "not_started"),
    // a6 HR policy knowledge check (exam, general)
    asg("e05", "a6", "2026-11-13", "2026-11-27", "completed", "2026-11-21", { score: 92 }),
    asg("e06", "a6", "2026-11-13", "2026-11-27", "completed", "2026-11-22"),
    asg("e07", "a6", "2026-11-13", "2026-11-27", "completed", "2026-11-24", { score: 55 }),
    asg("e09", "a6", "2026-12-06", "2026-12-20", "not_started"),
    asg("e11", "a6", "2026-11-23", "2026-12-07", "in_progress"),
    asg("e03", "a6", "2026-11-13", "2026-11-27", "completed", "2026-11-27", { score: 75 }),
  ];
}

export function createInitialState(): HcState {
  return {
    today: DEMO_TODAY,
    departments: DEPARTMENTS,
    employees: EMPLOYEES,
    assessments: structuredClone(ASSESSMENTS),
    // The preview starts with the roster and the library, and nothing assigned.
    assignments: [],
    examplesLoaded: false,
  };
}
