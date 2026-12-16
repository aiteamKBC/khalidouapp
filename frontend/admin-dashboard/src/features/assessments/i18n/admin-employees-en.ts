// Spec 020 part 4: Employees list strings, in English. admin-employees-ar.ts
// has the same keys (typed by EmployeesStrings). Numbers stay Western digits.

export const employeesEn = {
  lang: "en" as "en" | "ar",
  title: "Employees",
  descriptionHr:
    "Every current employee with the exams they took and what is still waiting, including people never assessed.",
  descriptionLeader:
    "The members of your teams, with the exams they took and what is still waiting.",
  subject: "employees",
  count: (total: number) => (total === 1 ? "1 employee" : `${total} employees`),
  caption: "Employees and their exams",

  filters: {
    status: "Exams",
    anyStatus: "Everyone",
    waiting: "Something waiting",
    allDone: "All done",
    never: "Never assessed",
    from: "Exams from",
    to: "Exams to",
    // Spec 022: people whose exam device HR still has to choose.
    examDevice: "Exam device",
    anyExamDevice: "Anyone",
    unchosen: "Several devices, none chosen",
  },

  filterWords: {
    status: (status: string) => status.toLowerCase(),
    from: (day: string) => `exams from ${day}`,
    to: (day: string) => `exams to ${day}`,
    exam: "several devices, none chosen",
  },

  columns: {
    name: "Name",
    team: "Team",
    jobTitle: "Job title",
    device: "Assigned device",
    done: "Exams done",
    passed: "Passed",
    average: "Average / 10",
    lastExam: "Last exam",
    waiting: "Waiting",
  },

  row: {
    noDevice: "No assigned device",
    unchosen: (count: number) => `Several devices, none chosen (${count})`,
    chooseDevice: (name: string) => `Choose ${name}'s exam device on the Devices page`,
    open: (name: string) => `Open ${name}'s results`,
    doneOf: (done: number, total: number) => `${done} of ${total}`,
    doneSr: (done: number, total: number) => `${done} of ${total} exams done`,
    nothing: "No exams",
    noAverage: "No average",
    waitingSr: (count: number) => (count === 1 ? "1 exam waiting" : `${count} exams waiting`),
    never: "Never assessed",
  },

  empty: {
    title: "No employees here",
    body: "Current employees appear here, with or without exams.",
    filteredTitle: "No employees match these filters",
  },

  actions: {
    assign: "Assign exams",
    assignSelected: (count: number) => `Assign exams to ${count}`,
    assignTooMany: (limit: number) => `Tick at most ${limit} people.`,
    who: (count: number) => (count === 1 ? "1 person" : `${count} people`),
    export: "Export",
    exportSelected: (count: number) => `Export ${count} selected`,
    openProfile: "Open profile",
    // Spec 022: the employee's Profile (work details, about me, job description).
    employeeProfile: "Employee profile",
  },

  overviewLine: (assessed: number, total: number) => `Employees assessed: ${assessed} of ${total}`,
  overviewLink: (missing: number) =>
    missing === 1 ? "See the 1 not assessed" : `See the ${missing} not assessed`,
};

export type EmployeesStrings = typeof employeesEn;
