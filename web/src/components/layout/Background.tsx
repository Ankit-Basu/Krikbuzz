import { lazy, Suspense, useEffect, useState } from 'react'
import Noise from '@/components/bits/Noise'
import { prefersReducedMotion } from '@/lib/device'

const LightRays = lazy(() => import('@/components/bits/LightRays'))

/** Stadium at night: floodlight rays (WebGL, ReactBits) + broadcast film grain + a faint pitch grid. */
export function Background({ intensity = 1 }: { intensity?: number }) {
  const [rays, setRays] = useState(false)
  useEffect(() => {
    // skip the WebGL layer for reduced-motion users and very small/low-power screens
    const lowPower = (navigator as Navigator & { deviceMemory?: number }).deviceMemory
    setRays(!prefersReducedMotion() && (lowPower == null || lowPower >= 4))
  }, [])

  return (
    <div aria-hidden className="pointer-events-none fixed inset-0 -z-10 overflow-hidden">
      <div className="absolute inset-0 bg-[radial-gradient(120%_80%_at_50%_-10%,oklch(0.32_0.06_140/0.55),transparent_60%),radial-gradient(80%_60%_at_100%_100%,oklch(0.3_0.08_255/0.5),transparent_70%)]" />
      <div className="pitch-grid absolute inset-0" />
      {rays && (
        <Suspense fallback={null}>
          <div className="absolute inset-0" style={{ opacity: 0.75 * intensity }}>
            <LightRays
              raysOrigin="top-center"
              raysColor="#e4ff9a"
              raysSpeed={0.6}
              lightSpread={0.9}
              rayLength={1.4}
              followMouse
              mouseInfluence={0.08}
              noiseAmount={0.06}
              distortion={0.04}
              maxDevicePixelRatio={1.25}
            />
          </div>
        </Suspense>
      )}
      <Noise opacity={0.045} fps={18} blendMode="overlay" fixed zIndex={0} />
      <div className="absolute inset-x-0 bottom-0 h-40 bg-gradient-to-t from-background to-transparent" />
    </div>
  )
}
