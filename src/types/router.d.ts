import 'vue-router'
import type { SkeletonVariant } from '@/types/wallecx/skeleton'

declare module 'vue-router' {
  interface RouteMeta {
    /** Redirect unauthenticated visitors to /login with a return path. */
    requiresAuth?: boolean
    /** Suspense fallback shown while the route's async setup resolves. */
    skeleton?: SkeletonVariant
  }
}
