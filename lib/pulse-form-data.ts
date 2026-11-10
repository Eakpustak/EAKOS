import { db } from "./db";
import { can } from "./permissions";
import { visibleProjectWhere } from "./projects";

type Viewer = Parameters<typeof visibleProjectWhere>[0] & Parameters<typeof can>[0];

/** What the form may offer: projects this person can open, clients only for people who may read them, all departments. */
export async function loadPulseFormOptions(user: Viewer) {
  const [projects, departments, clients] = await Promise.all([
    db.project.findMany({ where: visibleProjectWhere(user), orderBy: { name: "asc" }, take: 200, select: { id: true, name: true } }),
    db.department.findMany({ orderBy: { name: "asc" }, select: { id: true, name: true } }),
    can(user, "finance.records.read") ? db.client.findMany({ orderBy: { name: "asc" }, take: 300, select: { id: true, name: true } }) : Promise.resolve(null),
  ]);
  return { projects, departments, clients };
}
