import axios from "axios";
import { AuthService } from "./auth.service";

jest.mock("axios", () => ({ __esModule: true, default: { get: jest.fn() } }));

/**
 * P-12: the Google ID token was spliced into the tokeninfo URL
 * (`?id_token=${token}`) with no encoding and no timeout. A token containing
 * `&access_token=...` or `#` rewrote the query Google received, and a slow
 * Google hung the sign-in request indefinitely.
 */
describe("verifyGoogleToken request shape", () => {
  const CLIENT_ID = "client-id.apps.example";
  const svc: any = Object.create(AuthService.prototype);
  svc.configService = { get: (k: string) => (k === "GOOGLE_CLIENT_ID" ? CLIENT_ID : undefined) };
  svc.logger = { error: jest.fn(), warn: jest.fn() };

  beforeEach(() => {
    (axios.get as jest.Mock).mockReset();
    (axios.get as jest.Mock).mockResolvedValue({
      data: { aud: CLIENT_ID, email: "a@b.test", email_verified: "true", sub: "1" },
    });
  });

  it("passes the token as an encoded param, never inside the URL", async () => {
    const hostile = "abc&access_token=zzz#frag";
    await svc.verifyGoogleToken(hostile);
    const [url, cfg] = (axios.get as jest.Mock).mock.calls[0];
    expect(url).toBe("https://oauth2.googleapis.com/tokeninfo");
    expect(url).not.toContain("abc");
    expect(cfg.params).toEqual({ id_token: hostile });
  });

  it("sets a request timeout so a stalled Google cannot hang sign-in", async () => {
    await svc.verifyGoogleToken("t");
    const cfg = (axios.get as jest.Mock).mock.calls[0][1];
    expect(cfg.timeout).toBeGreaterThan(0);
    expect(cfg.timeout).toBeLessThanOrEqual(10_000);
  });
});
