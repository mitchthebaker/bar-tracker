import { ApiClient } from "../../src/client/api";

export type Handler = (body: any) => { status?: number; body?: unknown } | Promise<{ status?: number; body?: unknown }>;

/** Scriptable stand-in for the Worker API. Routes are keyed "METHOD /path". */
export class FakeServer {
  routes = new Map<string, Handler>();
  calls: { method: string; path: string; body: any }[] = [];

  on(route: string, handler: Handler | unknown): this {
    this.routes.set(route, typeof handler === "function" ? (handler as Handler) : () => ({ body: handler }));
    return this;
  }

  fail(route: string, status: number, error: string): this {
    return this.on(route, () => ({ status, body: { error } }));
  }

  client(): ApiClient {
    return new ApiClient(async (input, init) => {
      const method = init?.method ?? "GET";
      const path = input.replace(/^\/api/, "");
      const body = init?.body ? JSON.parse(init.body as string) : undefined;
      this.calls.push({ method, path, body });
      const handler = this.routes.get(`${method} ${path}`);
      if (!handler) return new Response(JSON.stringify({ error: "Not found" }), { status: 404 });
      const { status = 200, body: out = {} } = await handler(body);
      return new Response(JSON.stringify(out), { status, headers: { "Content-Type": "application/json" } });
    });
  }

  callsTo(method: string, path: string) {
    return this.calls.filter((c) => c.method === method && c.path === path);
  }
}

export const flush = () => new Promise<void>((r) => setTimeout(r, 0));

export function byText(root: ParentNode, selector: string, text: string): HTMLElement {
  const match = [...root.querySelectorAll<HTMLElement>(selector)].find((el) => el.textContent?.includes(text));
  if (!match) throw new Error(`No ${selector} containing "${text}"`);
  return match;
}

export function click(el: Element): Promise<void> {
  (el as HTMLElement).click();
  return flush();
}

export function setValue(root: ParentNode, selector: string, value: string): void {
  const input = root.querySelector<HTMLInputElement | HTMLSelectElement>(selector);
  if (!input) throw new Error(`No input ${selector}`);
  input.value = value;
}

export async function submit(form: HTMLFormElement): Promise<void> {
  form.dispatchEvent(new Event("submit", { cancelable: true, bubbles: true }));
  await flush();
  await flush();
}
