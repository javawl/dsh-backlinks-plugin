declare module 'sidecar_sdk' {
  export class Response {
    readonly body: string | Buffer
    readonly contentType: string
    readonly status: number
    readonly headers?: Record<string, string>
    constructor(
      body: string | Buffer,
      init?: { contentType?: string; status?: number; headers?: Record<string, string> },
    )
  }

  export class SidecarApp {
    readonly config: { projectId?: string; conversationId?: string }
    page(path: string, handler: () => string | Response | Promise<string | Response>): void
    api(path: string, handler: (data: Record<string, unknown>) => unknown | Promise<unknown>, method?: string): void
    sendMessage(
      conversationId: string,
      message: string,
      opts?: { title?: string; projectId?: string },
    ): Record<string, unknown>
    startConversation(
      message: string,
      opts?: { model?: string; projectId?: string },
    ): Record<string, unknown>
    getConversationMetadata(conversationId: string): Record<string, unknown>
    run(): Promise<unknown>
    close(): Promise<void>
  }
}
