import { describe, expect, it } from "vitest";
import { MINIMAL_DATA_COLLECTION } from "@/shared/sentry-data-collection";

describe("Sentry data collection", () => {
  it("sends no user data: every collection switch is off", () => {
    expect(MINIMAL_DATA_COLLECTION).toEqual({
      userInfo: false,
      cookies: false,
      httpHeaders: false,
      httpBodies: [],
      urlQueryParams: false,
      graphQL: { document: false, variables: false },
      genAI: { inputs: false, outputs: false },
      mcp: { inputs: false, outputs: false },
      databaseQueryData: false,
      queues: false,
      stackFrameVariables: false,
    });
  });
});
