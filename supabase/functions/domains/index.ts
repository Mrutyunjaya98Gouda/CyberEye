import { serviceClient } from "../_shared/client.ts";
import { checkProof } from "../_shared/net.ts";
import { createDomains } from "./handler.ts";

Deno.serve(
  createDomains({
    client: serviceClient(),
    checkProof: (domain, token) => checkProof(domain, token),
  })
);
