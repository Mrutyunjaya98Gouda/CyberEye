import { publicClient, serviceClient } from "../_shared/client.ts";
import { createAccount } from "./handler.ts";

Deno.serve(
  createAccount({
    client: serviceClient(),
    checkPassword: async (email, password) => {
      // A new client each time, so that no session is kept between requests.
      const { error } = await publicClient().auth.signInWithPassword({ email, password });
      if (error && error.code !== "invalid_credentials") throw error;
      return !error;
    },
  })
);
