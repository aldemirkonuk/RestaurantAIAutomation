import { describe, it, expect, vi } from "vitest";
import { render } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { ProtectedRoute } from "./ProtectedRoute";
import { useAuth } from "../contexts/AuthContext";

/** r110 mail-r110-7 (ADR 0112): the loading ring does not spin under reduced motion. */
vi.mock("../contexts/AuthContext", () => ({ useAuth: vi.fn() }));

describe("ProtectedRoute loading ring", () => {
  it("spins only when motion is allowed", () => {
    vi.mocked(useAuth).mockReturnValue({ user: null, loading: true, isAuthenticated: false } as any);
    const { container } = render(
      <MemoryRouter>
        <ProtectedRoute>
          <div>the page</div>
        </ProtectedRoute>
      </MemoryRouter>,
    );
    const rings = container.querySelectorAll(".animate-spin");
    expect(rings.length).toBeGreaterThan(0);
    rings.forEach((el) => expect(el.className).toContain("motion-reduce:animate-none"));
  });
});
