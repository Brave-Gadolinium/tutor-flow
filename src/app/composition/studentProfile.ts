import { createDexieStudentProfileSource } from "../../modules/students/adapters/dexieStudentProfile";
import { createStudentProfileQueries } from "../../modules/students/application/studentProfile";

export const appStudentProfileQueries = createStudentProfileQueries(
  createDexieStudentProfileSource(),
);
