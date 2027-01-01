import type { Metadata } from "next";
import "./globals.css";
import { Toaster } from "@/components/ui/toaster";

export const metadata: Metadata = {
  title: "AEGIS :: Autonomous Security Shell",
  description:
    "Self-hosted security remediation engine: Scan → Triage → Remediate → Verify → Report. Deterministic scanners set ground truth, an LLM drafts patches, and an isolated sandbox verifies every fix.",
  keywords: ["AEGIS", "security", "static analysis", "SAST", "auto-fix", "Semgrep", "Bandit", "Gitleaks", "Groq"],
  authors: [{ name: "AEGIS Working Group" }],
  icons: {
    icon: "/logo.svg",
  },
  openGraph: {
    title: "AEGIS",
    description: "Autonomous Engine for Guarding, Inspecting & Securing",
    siteName: "AEGIS",
    type: "website",
  },
};

// Terminal phosphor schemes: the stored preference selects midnight
// (dark) or phosphor (light slot) — both are dark CRT variants.
// Applied before first paint to avoid a flash of the wrong scheme.
const themeInit = `(function(){try{var t=localStorage.getItem("aegis-theme");var d=t?t==="dark":window.matchMedia("(prefers-color-scheme: dark)").matches;if(d)document.documentElement.classList.add("dark");}catch(e){}})();`;

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en" suppressHydrationWarning>
      <head>
        {/* safe-anything:ignore code.xss-dangerously-set-inner-html — themeInit is a build-time constant, no user input */}
        <script dangerouslySetInnerHTML={{ __html: themeInit }} />
      </head>
      <body className="antialiased bg-background text-foreground">
        {children}
        <Toaster />
      </body>
    </html>
  );
}
