import { createRoot } from "react-dom/client";
import "./index.css";
import ErrorBoundary from "./components/ErrorBoundary.tsx";
import { isConfigured } from "./lib/config.ts";

const root = createRoot(document.getElementById("root")!);

if (isConfigured) {
  // Loaded only now, because the database client needs the configuration.
  import("./App.tsx").then(({ default: App }) =>
    root.render(
      <ErrorBoundary>
        <App />
      </ErrorBoundary>
    )
  );
} else {
  root.render(
    <main className="mx-auto max-w-xl space-y-4 p-12">
      <h1 className="text-2xl font-bold">CyberEye is not set up yet</h1>
      <p>
        This site does not know its Supabase project. Set <code>SUPABASE_URL</code> and{" "}
        <code>SUPABASE_PUBLISHABLE_KEY</code> for the container, or fill in <code>.env</code> for
        development.
      </p>
    </main>
  );
}
