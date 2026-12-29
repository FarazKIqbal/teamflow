import type { Metadata } from "next";
import "./globals.css";
export const metadata: Metadata = { title: "TeamFlow — Daily planner", description: "A self-hosted daily planner for personal tasks and shared projects." };
export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return <html lang="en"><body>{children}</body></html>;
}
