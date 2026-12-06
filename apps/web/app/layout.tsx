import type { Metadata } from "next";
import "./globals.css";
export const metadata: Metadata = { title: "TeamFlow — Project workspace", description: "A collaborative workspace for modern software teams." };
export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return <html lang="en"><body>{children}</body></html>;
}
