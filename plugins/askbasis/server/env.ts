import { IsOptional } from "class-validator";
import { Environment } from "@server/env";
import environment from "@server/utils/environment";

class AskBasisPluginEnvironment extends Environment {
  /** Claude API key. Ask Basis is switched off when this is not set. */
  @IsOptional()
  public ANTHROPIC_API_KEY = this.toOptionalString(
    environment.ANTHROPIC_API_KEY
  );

  /** Base URL of the Claude API, overridable for tests. */
  @IsOptional()
  public ASK_BASIS_API_URL =
    this.toOptionalString(environment.ASK_BASIS_API_URL) ??
    "https://api.anthropic.com";

  /** Model for everyday answers. */
  @IsOptional()
  public ASK_BASIS_MODEL =
    this.toOptionalString(environment.ASK_BASIS_MODEL) ?? "claude-haiku-5-5";

  /** Model used when the agent presses "Give detailed answer". */
  @IsOptional()
  public ASK_BASIS_DETAILED_MODEL =
    this.toOptionalString(environment.ASK_BASIS_DETAILED_MODEL) ??
    "claude-sonnet-5-5";

  /** Model that names a chat after its first question. */
  @IsOptional()
  public ASK_BASIS_TITLE_MODEL =
    this.toOptionalString(environment.ASK_BASIS_TITLE_MODEL) ??
    "claude-haiku-5-5";

  /** Whether the web search button is offered. */
  @IsOptional()
  public ASK_BASIS_WEB_SEARCH = this.toBoolean(
    environment.ASK_BASIS_WEB_SEARCH ?? "true"
  );

  /** Comma separated emails of the people who may open Insights. */
  @IsOptional()
  public ASK_BASIS_INSIGHTS_EMAILS =
    this.toOptionalString(environment.ASK_BASIS_INSIGHTS_EMAILS) ?? "";

  /**
   * Connection string of the old standalone basis-chat database. While set,
   * its chats and Insights history are copied in at start-up.
   */
  @IsOptional()
  public ASK_BASIS_IMPORT_DATABASE_URL = this.toOptionalString(
    environment.ASK_BASIS_IMPORT_DATABASE_URL
  );
}

export default new AskBasisPluginEnvironment();
