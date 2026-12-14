import { toScreamingSnakeCase } from "../../src/utils/string-utils";

describe("toScreamingSnakeCase", () => {
  it("converts class names to screaming snake case", () => {
    expect(toScreamingSnakeCase("BadRequestError")).toBe("BAD_REQUEST_ERROR");
    expect(toScreamingSnakeCase("DatabaseQueryError")).toBe("DATABASE_QUERY_ERROR");
    expect(toScreamingSnakeCase("TooManyRequestsError")).toBe("TOO_MANY_REQUESTS_ERROR");
    expect(toScreamingSnakeCase("EnvironmentVariableError")).toBe("ENVIRONMENT_VARIABLE_ERROR");
  });

  it("keeps a single word unchanged apart from case", () => {
    expect(toScreamingSnakeCase("Error")).toBe("ERROR");
    expect(toScreamingSnakeCase("ID")).toBe("ID");
  });

  it("splits digits from a following uppercase letter", () => {
    expect(toScreamingSnakeCase("Error2Code")).toBe("ERROR2_CODE");
  });
});
