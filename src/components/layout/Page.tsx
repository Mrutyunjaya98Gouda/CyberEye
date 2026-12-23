import type { ReactNode } from "react";
import { Header } from "./Header";

/** The frame of every signed-in page, with one main heading. */
export function Page({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className="min-h-screen bg-background">
      <Header />
      <main id="main" className="container px-6 py-8 space-y-6 max-w-3xl">
        <h1 className="text-2xl font-bold font-mono text-foreground">{title}</h1>
        {children}
      </main>
    </div>
  );
}
