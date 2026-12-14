import {
  all,
  api,
  ApiError,
  type Branch,
  type Restaurant,
  type Role,
  type Session,
} from "./api";
type Pair = { accessToken: string; refreshToken: string; expiresIn: number };
function credentials(pair: Pair) {
  return {
    sessionToken: pair.accessToken,
    refreshToken: pair.refreshToken,
    expiresAt: new Date(Date.now() + pair.expiresIn * 1000).toISOString(),
  };
}
export async function passwordLogin(form: FormData) {
  const pair = await api<Pair>("auth/login", {
    method: "POST",
    body: {
      scope: "staff",
      email: String(form.get("email")).trim(),
      password: form.get("password"),
    },
  });
  const token = pair.accessToken;
  try {
    const { role, branchId } = await api<{
      role: Role;
      branchId: string | null;
    }>("auth/me", { token });
    if (!["manager", "reception", "kitchen", "owner"].includes(role))
      throw new ApiError("FORBIDDEN");
    const branches: Branch[] = [];
    if (role === "owner" || role === "manager")
      branches.push(...(await all<Branch>("management/branches", token)));
    else
      for (const r of await all<Restaurant>("restaurants"))
        branches.push(...(await all<Branch>(`restaurants/${r.id}/branches`)));
    const branch =
      branches.find((b) => b.id === branchId) ??
      (role === "owner" && !branchId ? branches[0] : undefined);
    if (!branch) throw new ApiError("FORBIDDEN");
    const session: Session = {
      ...credentials(pair),
      principal: { type: "staff", role, branchId: branchId ?? "" },
    };
    return { session, branch };
  } catch (e) {
    await logout(credentials(pair)).catch(() => {});
    throw e;
  }
}
export async function rotate(session: Session) {
  const pair = await api<Pair>("auth/refresh", {
    method: "POST",
    body: { refreshToken: session.refreshToken },
  });
  return { ...session, ...credentials(pair) };
}
export function logout(
  session: Pick<Session, "refreshToken" | "sessionToken">,
) {
  const token = session.sessionToken;
  return session.refreshToken
    ? api("auth/logout", {
        method: "POST",
        token,
        body: { refreshToken: session.refreshToken },
      })
    : api("sessions/current", { method: "DELETE", token });
}
