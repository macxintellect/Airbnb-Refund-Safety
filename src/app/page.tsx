import Link from 'next/link'

export default function Home() {
  return (
    <main style={{ padding: 24 }}>
      <h1>New Portfolio</h1>
      <p><Link href="/login">Guest sign-in</Link> to see your bookings or ask the <Link href="/support">help chat</Link> for a refund.</p>
    </main>
  )
}
