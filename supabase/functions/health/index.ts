import { serviceClient } from "../_shared/client.ts";
import { createHealth } from "./handler.ts";

Deno.serve(createHealth(serviceClient()));
