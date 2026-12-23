import { json, readJson, RequestError, requireUser, serve } from "../_shared/http.ts";
import { log } from "../_shared/log.ts";

export interface AccountDeps {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  client: any;
  /** True if the password belongs to the email address. Throws if that cannot be checked. */
  checkPassword: (email: string, password: string) => Promise<boolean>;
}

/** Deletes the signed-in account and its data. Needs the password, so a stolen session is not enough. */
export function createAccount({ client, checkPassword }: AccountDeps) {
  return serve("POST", async (req) => {
    const userId = await requireUser(req, client);
    const { action, password } = await readJson(req, 4_096);
    if (action !== "delete" || typeof password !== "string" || !password) {
      throw new RequestError("Enter your password to delete the account.", 400);
    }
    const quota = await client.rpc("consume_quota", {
      p_user_id: userId,
      p_kind: "delete",
      p_limit: 5,
      p_window: "1 hour",
    });
    if (quota.error) throw new Error(`consume_quota: ${quota.error.message}`);
    if (!quota.data) throw new RequestError("Too many attempts. Please try again later.", 429);

    const { data, error } = await client.auth.admin.getUserById(userId);
    if (error || !data.user?.email) throw new Error("The account could not be read.");
    if (!(await checkPassword(data.user.email, password))) {
      throw new RequestError("The password is wrong.", 403);
    }
    const removed = await client.auth.admin.deleteUser(userId);
    if (removed.error) throw new Error(`deleteUser: ${removed.error.message}`);
    log("info", "account.deleted");
    return json({ deleted: true });
  });
}
