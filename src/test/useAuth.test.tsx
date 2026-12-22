import { act, renderHook, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { AuthProvider, useAuth } from "@/hooks/useAuth";

const auth = vi.hoisted(() => ({
  onAuthStateChange: vi.fn(),
  getSession: vi.fn(),
  signInWithPassword: vi.fn(),
  signUp: vi.fn(),
  signOut: vi.fn(),
}));
vi.mock("@/integrations/supabase/client", () => ({ supabase: { auth } }));

async function setup() {
  const view = renderHook(() => useAuth(), { wrapper: AuthProvider });
  await waitFor(() => expect(view.result.current.loading).toBe(false));
  return view;
}

describe("useAuth", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    localStorage.clear();
    auth.onAuthStateChange.mockReturnValue({ data: { subscription: { unsubscribe: vi.fn() } } });
    auth.getSession.mockResolvedValue({ data: { session: null } });
  });

  it("does not sign anyone in with a wrong password", async () => {
    auth.signInWithPassword.mockResolvedValue({ error: new Error("Invalid login credentials") });
    const { result } = await setup();
    let reply;
    await act(async () => {
      reply = await result.current.signIn("a@example.com", "wrong");
    });
    expect(reply).toEqual({ error: new Error("Invalid login credentials") });
    expect(result.current.user).toBeNull();
  });

  it("does not sign anyone in or store a password when the server is down", async () => {
    auth.signInWithPassword.mockRejectedValue(new TypeError("Failed to fetch"));
    auth.signUp.mockRejectedValue(new TypeError("Failed to fetch"));
    const { result } = await setup();
    await act(async () => {
      expect((await result.current.signIn("a@example.com", "secret-1")).error).toBeTruthy();
      expect((await result.current.signUp("a@example.com", "secret-1")).error).toBeTruthy();
    });
    expect(result.current.user).toBeNull();
    expect(JSON.stringify({ ...localStorage })).not.toContain("secret-1");
  });

  it("ignores and deletes pretend accounts left by earlier versions", async () => {
    localStorage.setItem("cybereye_mock_user", JSON.stringify({ id: "mock-1" }));
    localStorage.setItem(
      "cybereye_mock_registered_users",
      JSON.stringify({ "a@example.com": "pw" })
    );
    localStorage.setItem("cybereye_local_scans", "[]");
    localStorage.setItem("unrelated", "keep");
    const { result } = await setup();
    expect(result.current.user).toBeNull();
    expect(Object.keys(localStorage)).toEqual(["unrelated"]);
  });
});
