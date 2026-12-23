import { isPublicSuffix, isValidDomain, normaliseDomain } from "../_shared/addresses.ts";
import { json, readJson, RequestError, requireUser, serve } from "../_shared/http.ts";
import { log, reason } from "../_shared/log.ts";
import { proofName } from "../_shared/net.ts";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const CHECKS_PER_HOUR = 60;

export interface DomainDeps {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  client: any;
  checkProof: (domain: string, token: string) => Promise<boolean>;
}

/** { action: "add", name } creates a token. { action: "verify", id } looks for it in DNS. */
export function createDomains({ client, checkProof }: DomainDeps) {
  const add = async (userId: string, input: unknown) => {
    const name = normaliseDomain(typeof input === "string" ? input : "");
    const check = isValidDomain(name);
    if (!check.valid) throw new RequestError(check.error!, 400);
    if (isPublicSuffix(name)) {
      throw new RequestError(
        "Other people register names under this domain, so it cannot be scanned.",
        400
      );
    }
    const { data, error } = await client.rpc("add_domain", { p_user_id: userId, p_name: name });
    if (error?.message === "too_many_domains") {
      throw new RequestError("You can add 50 domains. Remove one first.", 409);
    }
    if (error) throw new Error(`add_domain: ${error.message}`);
    return json({ id: data.id, name: data.name });
  };

  const verify = async (userId: string, id: unknown) => {
    if (typeof id !== "string" || !UUID.test(id)) {
      throw new RequestError("A valid domain ID is required.", 400);
    }
    const { data: domain, error } = await client
      .from("domains")
      .select("id, name, token")
      .eq("id", id)
      .eq("user_id", userId)
      .maybeSingle();
    if (error) throw new Error(`domains: ${error.message}`);
    if (!domain) throw new RequestError("Domain not found.", 404);

    const quota = await client.rpc("consume_quota", {
      p_user_id: userId,
      p_kind: "verify",
      p_limit: CHECKS_PER_HOUR,
      p_window: "1 hour",
    });
    if (quota.error) throw new Error(`consume_quota: ${quota.error.message}`);
    if (!quota.data) throw new RequestError("Too many checks. Please try again later.", 429);

    let proven: boolean;
    try {
      proven = await checkProof(domain.name, domain.token);
    } catch (cause) {
      log("info", "proof.unclear", { domain: id, reason: reason(cause) });
      throw new RequestError(
        "The DNS servers gave no clear answer. New records can take a while. Please try again.",
        503
      );
    }
    const now = new Date().toISOString();
    const update = await client
      .from("domains")
      .update({ last_checked_at: now, verified_at: proven ? now : null })
      .eq("id", id);
    if (update.error) throw new Error(`domains: ${update.error.message}`);
    log("info", "domain.checked", { domain: id, proven });
    if (!proven) {
      throw new RequestError(
        `No matching TXT record was found at ${proofName(domain.name)}. New records can take a while.`,
        409
      );
    }
    return json({ verified: true });
  };

  return serve("POST", async (req) => {
    const userId = await requireUser(req, client);
    const body = await readJson(req);
    if (body.action === "add") return await add(userId, body.name);
    if (body.action === "verify") return await verify(userId, body.id);
    throw new RequestError("Invalid action. Use 'add' or 'verify'.", 400);
  });
}
