import {
  SsrfBlockedError,
  assertPublicHttpTarget,
  isBlockedAddress,
  safeFetch,
} from "./ssrf-guard";

/**
 * OD-54 — `vendor-page-extractor.service.ts` fetched a user-supplied URL with
 * nothing but a robots.txt check in front of it (CodeQL `js/request-forgery`,
 * critical). These tests are written against the attacks, not the code: each one
 * is a way in that existed before the guard.
 */

describe("isBlockedAddress", () => {
  it.each([
    ["169.254.169.254", "AWS/GCP metadata — the reason this bug matters"],
    ["127.0.0.1", "loopback"],
    ["10.1.2.3", "RFC1918"],
    ["172.16.0.1", "RFC1918 middle range, the one blocklists miss"],
    ["172.31.255.255", "RFC1918 upper bound"],
    ["192.168.1.1", "RFC1918"],
    ["100.64.0.1", "carrier-grade NAT"],
    ["0.0.0.0", "this network"],
    ["255.255.255.255", "broadcast"],
    ["::1", "IPv6 loopback"],
    ["fd00::1", "IPv6 unique-local"],
    ["fe80::1", "IPv6 link-local"],
    ["::ffff:127.0.0.1", "a private v4 wearing a v6 costume"],
    ["::ffff:169.254.169.254", "metadata via v4-mapped v6"],
    ["not-an-ip", "refuse what cannot be parsed"],
  ])("blocks %s (%s)", (ip) => {
    expect(isBlockedAddress(ip)).toBe(true);
  });

  it.each([
    ["8.8.8.8"],
    ["1.1.1.1"],
    ["93.184.216.34"],
    ["172.15.255.255"], // just below RFC1918 — an off-by-one here blocks real vendors
    ["172.32.0.0"], // just above
    ["2606:4700:4700::1111"],
  ])("allows the public address %s", (ip) => {
    expect(isBlockedAddress(ip)).toBe(false);
  });
});

describe("isBlockedAddress: IPv6 forms that carry an IPv4 address (P-01)", () => {
  // WHATWG URL rewrites `[::ffff:127.0.0.1]` to hex `[::ffff:7f00:1]`, so the
  // dotted-only match let every one of these through. Each row below was
  // ALLOWED before the guard parsed addresses to bytes.
  it.each([
    ["::ffff:7f00:1", "mapped loopback, hex form (what URL emits)"],
    ["::ffff:a9fe:a9fe", "mapped metadata endpoint, hex form"],
    ["0:0:0:0:0:ffff:127.0.0.1", "mapped, long form with dotted tail"],
    ["0:0:0:0:0:ffff:7f00:1", "mapped, long form hex"],
    ["::127.0.0.1", "IPv4-compatible dotted"],
    ["::7f00:1", "IPv4-compatible hex"],
    ["::a9fe:a9fe", "IPv4-compatible metadata"],
    ["64:ff9b::a9fe:a9fe", "NAT64 to the metadata endpoint"],
    ["64:ff9b::7f00:1", "NAT64 to loopback"],
    ["64:ff9b::10.0.0.1", "NAT64 dotted tail to RFC1918"],
    ["64:ff9b:1::1", "NAT64 local-use prefix"],
    ["2002:a9fe:a9fe::", "6to4 wrapping the metadata endpoint"],
    ["2002:7f00:1::1", "6to4 wrapping loopback"],
    ["2001:0:4136:e378:8000:63bf:3fff:fdd2", "Teredo (embeds an obfuscated v4)"],
    ["fec0::1", "deprecated site-local"],
    ["2001:db8::1", "documentation range"],
    ["ff02::1", "multicast"],
    ["FE80::1%eth0", "link-local with zone index, upper case"],
    ["0000:0000:0000:0000:0000:0000:0000:0001", "loopback, fully expanded"],
  ])("blocks %s (%s)", (ip) => {
    expect(isBlockedAddress(ip)).toBe(true);
  });

  it.each([
    ["::ffff:8.8.8.8", "mapped PUBLIC v4 is still public"],
    ["::ffff:808:808", "mapped public v4, hex form"],
    ["64:ff9b::808:808", "NAT64 to a public v4"],
    ["2002:808:808::", "6to4 wrapping a public v4"],
    ["2606:4700:4700::1111", "ordinary global unicast"],
  ])("still allows %s (%s)", (ip) => {
    expect(isBlockedAddress(ip)).toBe(false);
  });

  // End to end through the URL parser, the way vendor-intel reaches the guard.
  it.each([
    "http://[::ffff:169.254.169.254]/latest/meta-data/",
    "http://[::ffff:127.0.0.1]:8080/",
    "http://[0:0:0:0:0:ffff:127.0.0.1]/",
    "http://[::127.0.0.1]/",
    "http://[64:ff9b::a9fe:a9fe]/",
    "http://[2002:a9fe:a9fe::]/",
  ])("assertPublicHttpTarget refuses %s", async (u) => {
    await expect(assertPublicHttpTarget(new URL(u))).rejects.toBeInstanceOf(
      SsrfBlockedError,
    );
  });
});

describe("assertPublicHttpTarget", () => {
  it("refuses a literal metadata IP", async () => {
    await expect(
      assertPublicHttpTarget(
        new URL("http://169.254.169.254/latest/meta-data/"),
      ),
    ).rejects.toBeInstanceOf(SsrfBlockedError);
  });

  it("refuses a bracketed IPv6 loopback", async () => {
    await expect(
      assertPublicHttpTarget(new URL("http://[::1]:8080/")),
    ).rejects.toThrow(/non-public/);
  });

  it.each(["file:///etc/passwd", "gopher://x/", "ftp://x/"])(
    "refuses the non-HTTP scheme %s",
    async (u) => {
      await expect(assertPublicHttpTarget(new URL(u))).rejects.toThrow(
        /Unsupported protocol/,
      );
    },
  );

  it("allows an ordinary public literal", async () => {
    await expect(
      assertPublicHttpTarget(new URL("https://8.8.8.8/")),
    ).resolves.toBeUndefined();
  });
});

describe("safeFetch — the redirect hole", () => {
  const realFetch = globalThis.fetch;
  afterEach(() => {
    globalThis.fetch = realFetch;
  });

  function stubFetch(
    pages: Record<string, { status: number; location?: string }>,
  ) {
    globalThis.fetch = (async (input: any) => {
      const key = input.toString();
      const page = pages[key];
      if (!page) throw new Error(`unexpected fetch: ${key}`);
      return {
        status: page.status,
        ok: page.status < 400,
        headers: {
          get: (h: string) =>
            h === "location" ? (page.location ?? null) : null,
        },
        text: async () => "<html></html>",
      } as any;
    }) as any;
  }

  it("blocks a PUBLIC url that redirects to the metadata endpoint", async () => {
    // The attack a pre-flight-only check cannot see: the first hop is genuinely
    // public and passes validation, then Location points inward.
    stubFetch({
      "https://8.8.8.8/start": {
        status: 302,
        location: "http://169.254.169.254/latest/",
      },
    });
    await expect(safeFetch("https://8.8.8.8/start")).rejects.toThrow(
      /non-public address/,
    );
  });

  it("blocks a redirect chain that turns inward on the second hop", async () => {
    stubFetch({
      "https://8.8.8.8/a": { status: 302, location: "https://1.1.1.1/b" },
      "https://1.1.1.1/b": { status: 302, location: "http://127.0.0.1/admin" },
    });
    await expect(safeFetch("https://8.8.8.8/a")).rejects.toThrow(
      /non-public address/,
    );
  });

  it("resolves a RELATIVE Location against the current hop", async () => {
    stubFetch({
      "https://8.8.8.8/a": { status: 302, location: "/b" },
      "https://8.8.8.8/b": { status: 200 },
    });
    await expect(safeFetch("https://8.8.8.8/a")).resolves.toMatchObject({
      status: 200,
    });
  });

  it("refuses an endless redirect loop rather than following it", async () => {
    stubFetch({
      "https://8.8.8.8/a": { status: 302, location: "https://8.8.8.8/a" },
    });
    await expect(
      safeFetch("https://8.8.8.8/a", { maxRedirects: 2 }),
    ).rejects.toThrow(/Too many redirects/);
  });

  it("returns a normal public response untouched", async () => {
    stubFetch({ "https://8.8.8.8/ok": { status: 200 } });
    await expect(safeFetch("https://8.8.8.8/ok")).resolves.toMatchObject({
      status: 200,
    });
  });
});
