/** A client that behaves like a browser towards one program: it keeps cookies. */
export interface Browser {
  get: (path: string) => Promise<Response>;
  submit: (path: string, form: Record<string, string>) => Promise<Response>;
}

export function browser(baseUrl: () => string): Browser {
  const cookies = new Map<string, string>();
  async function open(path: string, init: RequestInit): Promise<Response> {
    let url = new URL(path, baseUrl());
    let request = init;
    for (let hops = 0; hops < 10; hops++) {
      const headers = new Headers(request.headers);
      headers.set(
        "cookie",
        [...cookies].map(([name, value]) => `${name}=${value}`).join("; ")
      );
      headers.set("origin", url.origin);
      const response = await fetch(url, {
        ...request,
        headers,
        redirect: "manual",
      });
      for (const cookie of response.headers.getSetCookie()) {
        const [name, ...value] = cookie.split(";")[0]!.split("=");
        cookies.set(name!, value.join("="));
      }
      const next = response.headers.get("location");
      if (response.status < 300 || response.status >= 400 || !next) {
        return response;
      }
      url = new URL(next, url);
      if (response.status !== 307 && response.status !== 308) request = {};
    }
    throw new Error(`Too many redirects from ${path}`);
  }
  return {
    get: (path) => open(path, {}),
    submit: (path, form) =>
      open(path, { method: "POST", body: new URLSearchParams(form) }),
  };
}
