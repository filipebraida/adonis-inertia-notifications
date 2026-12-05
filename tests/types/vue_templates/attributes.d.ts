// `strictTemplates` refuses an attribute Vue's element types do not name;
// `data-*` attributes (`data-inbox-link`) are allowed, as in an app's shims.
import 'vue'

declare module 'vue' {
  interface HTMLAttributes {
    [key: `data-${string}`]: unknown
  }
}
