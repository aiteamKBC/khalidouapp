import { gsap } from "gsap";
import { ScrollTrigger } from "gsap/ScrollTrigger";

// Register explicitly from client effects: the production build can eliminate
// top-level side effects in this package's re-export modules.
export function registerMotionPlugins() {
  gsap.registerPlugin(ScrollTrigger);
}

export { gsap, ScrollTrigger };
