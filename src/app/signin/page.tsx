'use client'

import { Suspense } from 'react'
import { useSearchParams } from 'next/navigation'
import { signIn } from 'next-auth/react'
import Link from 'next/link'
import { Video } from 'lucide-react'

import { Button } from '@/components/ui/button'

/**
 * Signing in is optional.
 *
 * Joining or starting a meeting works without an account — this page exists
 * for people who want their meeting history and ownership to follow them
 * across devices, and later for creator and paid features.
 */

function SignInContent() {
  const params = useSearchParams()
  const callbackUrl = params.get('callbackUrl') ?? '/'

  return (
    <main className="min-h-screen flex items-center justify-center p-6 bg-zinc-950">
      <div className="w-full max-w-sm space-y-8">
        <div className="text-center space-y-3">
          <div className="w-12 h-12 rounded-xl bg-emerald-600 flex items-center justify-center mx-auto">
            <Video className="w-6 h-6 text-white" />
          </div>
          <h1 className="text-2xl font-semibold text-zinc-100">Sign in to Muse Meet</h1>
          <p className="text-sm text-zinc-400">
            Keep your meeting history and settings across devices.
          </p>
        </div>

        <Button
          onClick={() => signIn('google', { callbackUrl })}
          className="w-full h-11 bg-white text-zinc-900 hover:bg-zinc-200"
        >
          Continue with Google
        </Button>

        <p className="text-center text-sm text-zinc-500">
          You don&rsquo;t need an account to join a meeting.{' '}
          <Link href="/" className="text-emerald-500 hover:text-emerald-400">
            Go back
          </Link>
        </p>
      </div>
    </main>
  )
}

export default function SignInPage() {
  return (
    <Suspense fallback={<div className="min-h-screen bg-zinc-950" />}>
      <SignInContent />
    </Suspense>
  )
}
