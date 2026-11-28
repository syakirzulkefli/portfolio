export type BrowseView = "notes" | "pinned";
export type NoteRoute = { view: BrowseView; query: string; folderId: string; noteId: string | null };
export type NoteLocation = { index: number; route: NoteRoute; scroll: number };
export type HistoryPort = {
  url: () => string;
  state: () => Record<string, unknown> | null;
  replace: (state: Record<string, unknown>, url?: string) => void;
  push: (state: Record<string, unknown>, url: string) => void;
  go: (delta: number) => void;
};
export const HISTORY_KEY = "syakirNotes";
export function parseNoteRoute(url: string): NoteRoute {
  const params = new URL(url, "https://syakir.dev").searchParams;
  return { view: params.get("tab") === "pinned" ? "pinned" : "notes", query: params.get("q") || "", folderId: params.get("folder") || "", noteId: params.get("note") || null };
}
export function noteRouteUrl(route: NoteRoute) {
  const params = new URLSearchParams();
  if (route.view === "pinned") params.set("tab", "pinned");
  if (route.query) params.set("q", route.query);
  if (route.folderId) params.set("folder", route.folderId);
  if (route.noteId) params.set("note", route.noteId);
  return `/notes${params.size ? `?${params}` : ""}`;
}
function readLocation(state: Record<string, unknown> | null): NoteLocation | null {
  const value = state?.[HISTORY_KEY] as NoteLocation | undefined;
  if (!value || !Number.isInteger(value.index) || !value.route || !["notes", "pinned"].includes(value.route.view) || typeof value.route.query !== "string" || typeof value.route.folderId !== "string" || !(value.route.noteId === null || typeof value.route.noteId === "string")) return null;
  return value;
}

// Browser history, selection and scroll are committed together only after the save guard succeeds.
export class NoteNavigation {
  private current: NoteLocation;
  private queue: Promise<unknown> = Promise.resolve();
  private undoing = false;
  constructor(private port: HistoryPort, private apply: (route: NoteRoute) => Promise<boolean>, private changed: (location: NoteLocation) => void, private scroll: () => number) {
    this.current = readLocation(port.state()) ?? { index: 0, route: parseNoteRoute(port.url()), scroll: 0 };
  }
  private write(location: NoteLocation, replace: boolean) {
    // Pass only application state. Next's native-history integration owns its router state.
    const state = { [HISTORY_KEY]: location };
    if (replace) this.port.replace(state, noteRouteUrl(location.route)); else this.port.push(state, noteRouteUrl(location.route));
    this.current = location;
  }
  start() {
    if (!readLocation(this.port.state()) && this.current.route.noteId) {
      // A direct note link (including after login) also gets a real browse destination.
      const note = this.current.route;
      this.write({ index: 0, route: { ...note, noteId: null }, scroll: 0 }, true);
      this.write({ index: 1, route: note, scroll: 0 }, false);
    } else this.write(this.current, true);
    this.changed(this.current);
    return this.apply(this.current.route);
  }
  private enqueue(work: () => Promise<boolean>) {
    const operation = this.queue.then(work);
    this.queue = operation.catch(() => false);
    return operation;
  }
  rememberScroll() {
    if (readLocation(this.port.state())?.index !== this.current.index) return;
    this.current = { ...this.current, scroll: this.scroll() };
    // No URL change or router transition for a scroll-position update.
    this.port.replace({ ...this.port.state(), [HISTORY_KEY]: this.current });
  }
  visit(route: NoteRoute, replace = false) {
    return this.enqueue(async () => {
      this.rememberScroll();
      if (!await this.apply(route)) return false;
      this.commit(route, replace);
      return true;
    });
  }
  // Used after creating a draft, whose save guard has already completed.
  commit(route: NoteRoute, replace = false) {
    this.write({ index: this.current.index + (replace ? 0 : 1), route, scroll: 0 }, replace);
    this.changed(this.current);
  }
  pop(state: Record<string, unknown> | null) {
    if (this.undoing) { this.undoing = false; return Promise.resolve(false); }
    const target = readLocation(state);
    if (!target) return Promise.resolve(false);
    // Keep the departing entry's position in memory; its history state was saved on scroll.
    return this.enqueue(async () => {
      if (!await this.apply(target.route)) {
        this.undoing = true;
        this.port.go(this.current.index - target.index);
        return false;
      }
      this.current = target;
      this.changed(target);
      return true;
    });
  }
  back() {
    if (this.current.index > 0) this.port.go(-1);
    else void this.visit({ ...this.current.route, noteId: null });
  }
}
