import type { Metadata } from "next"
import "./globals.css"
import SessionGuard from "@/components/SessionGuard"

export const metadata: Metadata = {
  title: "Bantay-Agapay - AFGBMTS Visitor Monitoring",
  description: "Digital visitor registration and monitoring system for AFGBMTS",
}

export default function RootLayout({
  children,
}: {
  children: React.ReactNode
}) {
  return (
    <html lang="en" suppressHydrationWarning>
      <body className="bg-gray-50">
        <SessionGuard />
        <div className="min-h-screen">{children}</div>
      </body>
    </html>
  )
}
