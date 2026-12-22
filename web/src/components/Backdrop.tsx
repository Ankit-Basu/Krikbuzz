import glass from '@/assets/stadium/glass.webp'
import hero from '@/assets/stadium/hero.webp'

/**
 * The stand under lights, behind every page except the landing page (which has the whole stadium).
 * Where the panels go it is out of focus, so they look like frosted glass without blurring anything while balls
 * arrive. The sides, which only a wide screen has, stay sharp.
 */
export function Backdrop() {
  return (
    <div className="backdrop" aria-hidden>
      <picture>
        <source media="(min-width: 1360px)" srcSet={hero} />
        <img src={glass} alt="" decoding="async" />
      </picture>
      <div className="backdrop-glass">
        <img src={glass} alt="" decoding="async" />
      </div>
    </div>
  )
}
