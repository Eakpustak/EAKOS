import { Field } from "@/lib/ui";
import { APP_ICONS, DEFAULT_CATEGORY, DEFAULT_ICON, MAX_CATEGORY, MAX_DESCRIPTION, MAX_NAME, MAX_URL, MIN_NAME } from "@/lib/launcher";

const iconLabel = (k: string) => k.replace(/-/g, " ").replace(/^./, (c) => c.toUpperCase());

export type AppValues = { name?: string; url?: string; description?: string; icon?: string; category?: string; audience?: string; monitorId?: string };

/** The fields shared by "Add" and "Edit". Values come from the saved row, or from the address after a refused save. */
export function AppFields({ v, categories, monitors }: { v: AppValues; categories: string[]; monitors: { id: string; name: string }[] }) {
  return (
    <div className="form-grid">
      <Field id="name" label="Name" required><input id="name" name="name" defaultValue={v.name ?? ""} minLength={MIN_NAME} maxLength={MAX_NAME} required placeholder="e.g. Vaultwarden" /></Field>
      <Field id="category" label="Category" hint="Employees can filter by it. Pick an existing one or type a new one.">
        <input id="category" name="category" list="app-categories" defaultValue={v.category ?? DEFAULT_CATEGORY} maxLength={MAX_CATEGORY} />
        <datalist id="app-categories">{categories.map((c) => <option key={c} value={c} />)}</datalist>
      </Field>
      <div className="full">
        <Field id="url" label="Address" required hint="The page where people sign in to it. Use https:// where the application supports it. Do not put a password, token or ?query in it.">
          <input id="url" name="url" type="url" defaultValue={v.url ?? ""} maxLength={MAX_URL} required placeholder="https://vault.example.com" />
        </Field>
      </div>
      <div className="full">
        <Field id="description" label="Description" hint="One line shown on the card.">
          <input id="description" name="description" defaultValue={v.description ?? ""} maxLength={MAX_DESCRIPTION} />
        </Field>
      </div>
      <Field id="icon" label="Icon">
        <select id="icon" name="icon" defaultValue={APP_ICONS.includes((v.icon ?? "") as never) ? v.icon : DEFAULT_ICON}>
          {APP_ICONS.map((k) => <option key={k} value={k}>{iconLabel(k)}</option>)}
        </select>
      </Field>
      <Field id="audience" label="Who can open it" required>
        <select id="audience" name="audience" defaultValue={v.audience === "everyone" ? "everyone" : "listed"}>
          <option value="listed">Only the people and departments I list</option>
          <option value="everyone">Every signed-in employee</option>
        </select>
      </Field>
      <div className="full">
        <Field id="monitorId" label="Availability monitor" hint="Optional. Shows this Uptime Kuma monitor's latest state on the card. EAKOS itself never contacts the application.">
          <select id="monitorId" name="monitorId" defaultValue={v.monitorId ?? ""}>
            <option value="">Not monitored</option>
            {monitors.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}
          </select>
        </Field>
      </div>
    </div>
  );
}
