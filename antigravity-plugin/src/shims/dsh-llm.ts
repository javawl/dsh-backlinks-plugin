/**
 * Lightweight standalone shim for `@deepseek-ai/dsh-llm`'s `HarnessError`,
 * allowing `src/host/*` domain providers to compile without `@deepseek-ai/*` runtime deps.
 */
export class HarnessError extends Error {
  readonly code: string

  constructor(message: string, code: string, options?: ErrorOptions) {
    super(message, options)
    this.name = new.target.name
    this.code = code
  }
}
