/**
 * Unsaved form edits kept in sessionStorage, so leaving a form (another tab
 * of the app, a reload, the phone dropping the page) doesn't throw them away.
 * Only the fields the person changed are kept, so a draft applies on top of
 * fresh server values (and the form's `version`, a hidden field, stays the
 * one just loaded). Browser storage can be missing or throw (private mode,
 * blocked site data): then forms simply don't keep drafts.
 */

export type DraftValue = string | boolean | string[];
export type Snapshot = Record<string, DraftValue>;

/** A value a component keeps in React state rather than in a named field (e.g. the position ranking). */
export interface DraftField {
  get(): DraftValue;
  set(v: DraftValue): void;
}

type Control = HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement;

/** Hidden fields aren't edits, and secrets and files never go to storage. */
const SKIP = new Set(["hidden", "password", "file", "submit", "button", "reset", "image"]);

const storeKey = (key: string) => `ocaptain:draft:${key}`;

/** The form's editable fields, keyed by name and position among fields of that name. */
export function controls(form: HTMLFormElement): Map<string, Control> {
  const seen = new Map<string, number>();
  const out = new Map<string, Control>();
  for (const el of Array.from(form.elements)) {
    if (!(el instanceof HTMLInputElement || el instanceof HTMLSelectElement || el instanceof HTMLTextAreaElement))
      continue;
    if (!el.name || (el instanceof HTMLInputElement && SKIP.has(el.type))) continue;
    const i = seen.get(el.name) ?? 0;
    seen.set(el.name, i + 1);
    out.set(`${el.name}#${i}`, el);
  }
  return out;
}

function valueOf(el: Control): DraftValue {
  if (el instanceof HTMLInputElement && (el.type === "checkbox" || el.type === "radio")) return el.checked;
  if (el instanceof HTMLSelectElement && el.multiple) return Array.from(el.selectedOptions, (o) => o.value);
  return el.value;
}

/** What the server rendered: typing before hydration doesn't count as how the form loaded. */
function defaultOf(el: Control): DraftValue {
  if (el instanceof HTMLInputElement && (el.type === "checkbox" || el.type === "radio")) return el.defaultChecked;
  if (el instanceof HTMLSelectElement) {
    const opts = Array.from(el.options);
    if (el.multiple) return opts.filter((o) => o.defaultSelected).map((o) => o.value);
    return (opts.find((o) => o.defaultSelected) ?? opts[0])?.value ?? "";
  }
  return el.defaultValue;
}

/** The form's values as it loaded (the server-rendered defaults). */
export function defaults(form: HTMLFormElement, custom: ReadonlyMap<string, DraftField>): Snapshot {
  const snap: Snapshot = {};
  for (const [k, el] of controls(form)) snap[k] = defaultOf(el);
  for (const [k, f] of custom) snap[k] = f.get();
  return snap;
}

export function snapshot(form: HTMLFormElement, custom: ReadonlyMap<string, DraftField>): Snapshot {
  const snap: Snapshot = {};
  for (const [k, el] of controls(form)) snap[k] = valueOf(el);
  for (const [k, f] of custom) snap[k] = f.get();
  return snap;
}

const same = (a: DraftValue | undefined, b: DraftValue) => JSON.stringify(a) === JSON.stringify(b);

/** The entries of `now` that differ from `base`. */
export function changes(base: Snapshot, now: Snapshot): Snapshot {
  const diff: Snapshot = {};
  for (const [k, v] of Object.entries(now)) if (!same(base[k], v)) diff[k] = v;
  return diff;
}

/**
 * Sets a field the way typing would, so controlled React inputs see it too:
 * the prototype's value setter skips React's value tracking, then the events.
 * Returns false when the value can't be applied (e.g. a select option that's gone).
 */
export function setValue(el: Control, v: DraftValue): boolean {
  if (el instanceof HTMLInputElement && (el.type === "checkbox" || el.type === "radio")) {
    if (typeof v !== "boolean") return false;
    if (el.checked !== v) el.click();
    return true;
  }
  if (el instanceof HTMLSelectElement && el.multiple) {
    if (!Array.isArray(v)) return false;
    for (const o of Array.from(el.options)) o.selected = v.includes(o.value);
    el.dispatchEvent(new Event("change", { bubbles: true }));
    return true;
  }
  if (typeof v !== "string") return false;
  if (el instanceof HTMLSelectElement && !Array.from(el.options).some((o) => o.value === v)) return false;
  if (el.value === v) return true;
  Object.getOwnPropertyDescriptor(Object.getPrototypeOf(el), "value")?.set?.call(el, v);
  el.dispatchEvent(new Event("input", { bubbles: true }));
  el.dispatchEvent(new Event("change", { bubbles: true }));
  return true;
}

const isValue = (v: unknown): v is DraftValue =>
  typeof v === "string" || typeof v === "boolean" || (Array.isArray(v) && v.every((x) => typeof x === "string"));

/** A stored draft: the changed values, and what each of those fields held when editing started. */
export interface StoredDraft {
  values: Snapshot;
  base: Snapshot;
}

/** The draft between the values a form loaded with and its values now (empty values: nothing changed). */
export function draftOf(initial: Snapshot, now: Snapshot): StoredDraft {
  const values = changes(initial, now);
  const base: Snapshot = {};
  for (const k of Object.keys(values)) {
    const v = initial[k];
    if (v !== undefined) base[k] = v;
  }
  return { values, base };
}

/**
 * Which stored values to bring back into a form that just loaded `current`.
 * A field someone else has saved since the draft started (its value now
 * isn't the draft's base) keeps their value: bringing ours back would
 * overwrite it unseen, because the form's `version` is the fresh one.
 */
export function reconcile(d: StoredDraft, current: Snapshot): { apply: Snapshot; clashed: string[] } {
  const apply: Snapshot = {};
  const clashed: string[] = [];
  for (const [k, v] of Object.entries(d.values)) {
    const was = d.base[k];
    const now = current[k];
    // A field that wasn't there then, or isn't yet now (it shows after another field changes), can't clash.
    if (was === undefined || now === undefined || same(was, now)) apply[k] = v;
    else clashed.push(k);
  }
  return { apply, clashed };
}

function parseSnapshot(x: unknown): Snapshot {
  const snap: Snapshot = {};
  if (x && typeof x === "object" && !Array.isArray(x))
    for (const [k, v] of Object.entries(x)) if (isValue(v)) snap[k] = v;
  return snap;
}

export function loadDraft(key: string): StoredDraft | null {
  try {
    const raw = sessionStorage.getItem(storeKey(key));
    if (!raw) return null;
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object") return null;
    return {
      values: parseSnapshot("values" in parsed && parsed.values),
      base: parseSnapshot("base" in parsed && parsed.base),
    };
  } catch {
    return null;
  }
}

/** Stores the draft, or removes it when nothing has changed. */
export function saveDraft(key: string, d: StoredDraft | null): void {
  try {
    if (d && Object.keys(d.values).length) sessionStorage.setItem(storeKey(key), JSON.stringify(d));
    else sessionStorage.removeItem(storeKey(key));
  } catch {
    // No storage: the draft lives only as long as the page.
  }
}

/**
 * Puts values into the form, then calls `done`. Fields that appear only after
 * a re-render (e.g. a format's house rule) get another try on the next tick.
 */
export function applyValues(
  form: HTMLFormElement,
  custom: ReadonlyMap<string, DraftField>,
  values: Snapshot,
  done: () => void,
  tries = 3,
): void {
  const els = controls(form);
  const left: Snapshot = {};
  for (const [k, v] of Object.entries(values)) {
    const field = custom.get(k);
    const el = els.get(k);
    if (field) field.set(v);
    else if (!el || !setValue(el, v)) left[k] = v;
  }
  if (tries > 1 && Object.keys(left).length) setTimeout(() => applyValues(form, custom, left, done, tries - 1), 0);
  else setTimeout(done, 0);
}
