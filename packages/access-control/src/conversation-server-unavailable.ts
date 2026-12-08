/** The Host cannot resolve this conversation to a configured execution server. */
export class ConversationServerUnavailable extends Error {
  readonly code = -32602;

  constructor() {
    super("Unsupported conversation execution");
  }
}
