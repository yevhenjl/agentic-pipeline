import type { ReactNode } from 'react'

// Stub: replaced by the real layout in the next commit.
export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  )
}
