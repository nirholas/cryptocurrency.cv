"use client"

import { useEffect, useState, type ComponentProps } from "react"

import PlausibleProvider from "next-plausible"

import { gpcEnabled } from "@/lib/gpc"

/** Plausible, loaded only when the browser does not send Global Privacy Control. */
export function GpcPlausibleProvider(props: ComponentProps<typeof PlausibleProvider>) {
  const [allowed, setAllowed] = useState(false)
  useEffect(() => setAllowed(!gpcEnabled()), [])
  if (!allowed) return null
  return <PlausibleProvider {...props} />
}

/** Shows that an opt-out preference signal was processed (11 CCR §7025(c)(6)). */
export function GpcStatus({ className }: { className?: string }) {
  const [honored, setHonored] = useState(false)
  useEffect(() => setHonored(gpcEnabled()), [])
  if (!honored) return null
  return <p className={className}>Opt-out preference signal honored</p>
}
