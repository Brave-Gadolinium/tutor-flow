import { createDexieStudentDirectorySource } from "../../modules/students/adapters/dexieStudentDirectory";
import { createLegacyStudentBillingGateway } from "../../modules/students/adapters/dexieStudentBilling";
import type { StudentBillingGateway } from "../../modules/students/application/studentBilling";
import {
  createStudentDirectoryQueries,
  type StudentDirectoryQueries,
} from "../../modules/students/application/studentDirectory";

export const appStudentDirectoryQueries: StudentDirectoryQueries =
  createStudentDirectoryQueries(createDexieStudentDirectorySource());

export const appStudentBillingGateway: StudentBillingGateway =
  createLegacyStudentBillingGateway();
