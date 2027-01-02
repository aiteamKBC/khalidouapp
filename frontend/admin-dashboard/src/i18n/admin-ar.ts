import { commonAr } from "./common-ar.ts";
import { attendanceAr } from "./attendance-ar.ts";
import { peopleAr } from "./people-ar.ts";
import { assessmentsAr } from "./assessments-ar.ts";

import { labelsAr } from "./labels-ar.ts";

export const adminArabic = {
  ...commonAr,
  ...attendanceAr,
  ...peopleAr,
  ...assessmentsAr,
  ...labelsAr,
};
